/**
 * @prism-shadow/ema - End-to-End Behavioral Test Harness (`EmaTestHarness`)
 *
 * Boots a completely isolated, protocol-real EMA World & Runtime sandbox for deterministic
 * and live/forked behavioral tests:
 *  - Real `SimpleEmaRouter` HTTP server bound to `127.0.0.1:0` (ephemeral port)
 *  - Real `FakeQqBotWorld` (`/world/qqbot/*`, 8-min `@`-free observer live-flow window, zero real QQ traffic)
 *  - Real `BilibiliWorld` (`/world/bilibili/*`, wired to real `EmaBudgetLedger` + deterministic media fixtures)
 *  - Real `EmaConversationFlowTracker` + canonical `buildWorldAgentTurnPrompt`
 *  - Controllable clock (`advanceTime`, `advanceMinutes`, `setTime`)
 *  - Hard `always-ask` Tool Firewall (`createTestToolFirewall`) when executing `live` or `fork` Penguin sessions
 *  - Automatic cleanup of HTTP server, temp directory, SQLite handles, and forked/ephemeral Penguin sessions
 */

import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { EmaConversationFlowTracker, type ConversationFlowSnapshot } from "../activities/flow-state.js";
import { selectProactiveMoment } from "../activities/proactive-moments.js";
import type { OpenLoopRecord, ProactiveMomentSelection } from "../activities/types.js";
import {
  DEFAULT_BUDGET_POLICY,
  EmaBudgetLedger,
  type DualTrackBudgetSummary,
  type EmaBudgetPolicyConfig,
} from "../budget/index.js";
import {
  PenguinServerLLMClient,
  type ForkTracePosition,
  type ObservedToolCall,
} from "../cognition/llm-client.js";
import type { CommonGroundMap, LlmCallMetrics } from "../cognition/types.js";
import { SimpleEmaInputBatcher } from "../input-batcher.js";
import type { Disposable, EmaAttachment, EmaCtx, EmaInput, EmaWorldRegistry } from "../interfaces.js";
import { buildWorldAgentTurnPrompt, buildWorldIdleWakeupPrompt } from "../prompts/world-turn.js";
import { SimpleEmaRouter } from "../router.js";
import {
  BilibiliWorld,
  type BilibiliBrowseFeedOptions,
  type BilibiliBrowseFeedResult,
  type BilibiliBrowsedVideo,
  type BilibiliInspectResult,
  type BilibiliMediaSenseResult,
  type BilibiliVideoMetadata,
} from "../worlds/bilibili/index.js";
import type { EmaTestTurnResult } from "./assertions.js";
import { FakeQqBotWorld, type FakeQqBotOutboundMessage } from "./fake-qqbot-world.js";
import { createTestToolFirewall } from "./tool-firewall.js";

export type EmaTestActorMode = "mock" | "live" | "fork";

export interface BilibiliTestFixtureVideo {
  bvid: string;
  title: string;
  author: string;
  desc?: string;
  tname?: string;
  durationSec?: number;
  tags?: string[];
  topComments?: Array<{ author: string; content: string; likes?: number }>;
  watchObservation?: string;
  listenObservation?: string;
  listenCostUsd?: number;
  watchCostUsd?: number;
}

export interface MockActorTurnContext {
  harness: EmaTestHarness;
  turnIndex: number;
  channelId: string;
  input: EmaInput;
  prompt: string;
  worldUrl: string;
  flowState: ConversationFlowSnapshot;
  /** Dispatches a real HTTP POST to the isolated test World Server (same contract as `ema world post`). */
  postWorldAction: (worldPath: string, body?: Record<string, unknown>) => Promise<any>;
  /** Dispatches a real HTTP GET to the isolated test World Server (same contract as `ema world get`). */
  getWorldResource: (worldPath: string) => Promise<any>;
  /** Records a simulated tool call for assertion parity with live/fork modes. */
  recordToolCall: (call: ObservedToolCall) => void;
}

export interface MockActorTurnOutput {
  rawAgentText?: string;
  metrics?: Partial<LlmCallMetrics>;
}

export interface EmaTestHarnessOptions {
  /** Execution engine: deterministic `"mock"`, fresh `"live"` Penguin session, or `"fork"` of a real live router session. */
  mode: EmaTestActorMode;
  personaId?: string;
  agentId?: string;
  botName?: string;
  defaultChannelId?: string;
  defaultUserName?: string;
  defaultUserId?: string;
  /** Initial controllable clock timestamp (default: `2026-12-09T10:00:00+08:00`). */
  initialTimeMs?: number;
  /** Optional live-flow window duration in ms (default: 8 minutes). */
  liveFlowWindowMs?: number;
  /** Initial dual-track budget policy overrides. */
  budgetPolicy?: Partial<EmaBudgetPolicyConfig>;
  /** Deterministic Bilibili video/song fixtures served by the real mounted `BilibiliWorld`. */
  bilibiliFixtures?: ReadonlyArray<BilibiliTestFixtureVideo>;
  /** Mock actor handler (required when `mode === "mock"`). */
  mockActor?: (ctx: MockActorTurnContext) => Promise<MockActorTurnOutput | void> | MockActorTurnOutput | void;
  /** Penguin server connection overrides (auto-discovered from `~/.penguin/data` if omitted). */
  penguin?: {
    baseUrl?: string;
    token?: string;
    projectId?: string;
    provider?: string;
    modelId?: string;
    thinkingLevel?: "low" | "medium" | "high" | "xhigh" | "max";
    timeoutMs?: number;
  };
  /** Fork configuration (required when `mode === "fork"`). */
  fork?: {
    sourceSessionId: string;
    forkPosition?: ForkTracePosition;
  };
}

export interface LocalPenguinConnection {
  baseUrl: string;
  token: string;
  dataRoot: string;
}

/**
 * Discovers the running local Penguin Server (`server.lock` + `api-token`) without printing secrets.
 * Returns `null` if Penguin Server is not running locally.
 */
export function discoverLocalPenguinConnection(dataRoot?: string): LocalPenguinConnection | null {
  const root = path.resolve(
    dataRoot || process.env.PENGUIN_HOME || path.join(os.homedir(), ".penguin", "data"),
  );
  const envUrl = process.env.PENGUIN_API_URL?.trim();
  const envToken = process.env.PENGUIN_API_TOKEN?.trim();
  if (envUrl) {
    return { baseUrl: envUrl.replace(/\/+$/, ""), token: envToken || "", dataRoot: root };
  }
  const lockPath = path.join(root, "server.lock");
  if (!fs.existsSync(lockPath)) return null;
  try {
    const lock = JSON.parse(fs.readFileSync(lockPath, "utf8")) as {
      host?: string;
      port?: number;
      url?: string;
    };
    const host = lock.host?.trim() || "localhost";
    const baseUrl = (lock.url?.trim() || (lock.port ? `http://${host}:${lock.port}` : "")).replace(
      /\/+$/,
      "",
    );
    if (!baseUrl) return null;
    const tokenPath = path.join(root, "api-token");
    const token = fs.existsSync(tokenPath) ? fs.readFileSync(tokenPath, "utf8").trim() : "";
    return { baseUrl, token, dataRoot: root };
  } catch {
    return null;
  }
}

export interface DiscoveredAgentRouteSession {
  personaId: string;
  agentId: string;
  sessionId: string;
  source: "env" | "chat_session" | "latest_trace";
}

/**
 * Discovers the latest forkable router session for a persona/agent in priority order:
 * 1. Explicit `EMA_FORK_SESSION_ID` environment variable
 * 2. Active `worldRouteSessionId` in `chat-session.json`
 * 3. Latest persisted Penguin trace shard under `agents/<agentId>/traces/**`
 *    (so tests still work seamlessly even right after idle session rotation).
 */
export function discoverLatestAgentRouteSession(options: {
  personaId: string;
  agentId: string;
  projectId?: string;
  dataRoot?: string;
}): DiscoveredAgentRouteSession | null {
  const envSid = process.env.EMA_FORK_SESSION_ID?.trim();
  if (envSid) {
    return {
      personaId: options.personaId,
      agentId: options.agentId,
      sessionId: envSid,
      source: "env",
    };
  }

  const root = path.resolve(
    options.dataRoot || process.env.PENGUIN_HOME || path.join(os.homedir(), ".penguin", "data"),
  );
  const projectId = options.projectId || "default_project";

  const chatPath = path.join(
    root,
    "projects",
    projectId,
    "agents",
    "system_agent",
    "app",
    "data",
    "ema",
    "personas",
    options.personaId,
    "chat-session.json",
  );
  if (fs.existsSync(chatPath)) {
    try {
      const raw = JSON.parse(fs.readFileSync(chatPath, "utf8")) as {
        worldRouteSessionId?: string;
      };
      const sid = raw.worldRouteSessionId?.trim();
      if (sid) {
        return {
          personaId: options.personaId,
          agentId: options.agentId,
          sessionId: sid,
          source: "chat_session",
        };
      }
    } catch {
      // Fall through to trace scan
    }
  }

  const tracesRoot = path.join(root, "projects", projectId, "agents", options.agentId, "traces");
  if (!fs.existsSync(tracesRoot)) return null;
  let latestMtime = -1;
  let latestSessionId: string | null = null;
  try {
    for (const dateDir of fs.readdirSync(tracesRoot).sort()) {
      const subDir = path.join(tracesRoot, dateDir);
      if (!fs.statSync(subDir).isDirectory()) continue;
      for (const file of fs.readdirSync(subDir)) {
        if (!file.endsWith(".jsonl")) continue;
        const m = file.match(/(session-\d{4}-\d{2}-\d{2}-\d{2}-\d{2}-\d{2}-[a-zA-Z0-9]+)/);
        if (!m) continue;
        const full = path.join(subDir, file);
        const st = fs.statSync(full);
        if (st.size > 0 && st.mtimeMs > latestMtime) {
          latestMtime = st.mtimeMs;
          latestSessionId = m[1];
        }
      }
    }
  } catch {
    return null;
  }

  if (!latestSessionId) return null;
  return {
    personaId: options.personaId,
    agentId: options.agentId,
    sessionId: latestSessionId,
    source: "latest_trace",
  };
}

const DEFAULT_BILIBILI_FIXTURES: BilibiliTestFixtureVideo[] = [
  {
    bvid: "BV1XL1AzZERs",
    title: "鸟之诗（温柔钢琴电音翻唱）",
    author: "星海音乐屋",
    desc: "经典神曲《鸟之诗》温柔改编版，前奏清澈钢琴切入灵动电子鼓点与空灵女声。",
    tname: "音乐翻唱",
    durationSec: 214,
    tags: ["鸟之诗", "翻唱", "钢琴", "治愈"],
    topComments: [
      { author: "路人甲", content: "22秒那个高音切鼓点直接起鸡皮疙瘩", likes: 412 },
      { author: "夜猫子", content: "深夜单曲循环好温柔", likes: 185 },
    ],
    watchObservation:
      "画面以深夜蓝紫色星空与海面微光插画为主，中段出现动态歌词字幕与柔和光粒飘动，整体偏静谧治愈风格。",
    listenObservation:
      "0-20秒为清澈抒情的独奏钢琴前奏；约22秒主歌高音落点切入轻快电子鼓点与合成器琶音，编曲由安静转为通透开阔；人声为清亮空灵的偏柔女声，尾音带轻微混响。",
    listenCostUsd: 0.0037,
    watchCostUsd: 0.0021,
  },
  {
    bvid: "BV1TestSong002",
    title: "深夜爵士 lo-fi 咖啡馆合集",
    author: "慢摇电台",
    desc: "适合写代码与发呆的轻柔萨克斯与雨声白噪音。",
    tname: "纯音乐",
    durationSec: 320,
    tags: ["lo-fi", "爵士", "纯音乐", "学习"],
    topComments: [{ author: "码农乙", content: "雨声配萨克斯太解压了", likes: 96 }],
    watchObservation: "暖黄色窗边雨滴动画循环，色调温暖复古。",
    listenObservation:
      "全程无歌词，以柔和雨声铺底，中速松弛的爵士鼓刷搭配温暖低沉的萨克斯主旋律与电钢琴和弦。",
    listenCostUsd: 0.0032,
    watchCostUsd: 0.0019,
  },
];

export class EmaTestHarness {
  readonly mode: EmaTestActorMode;
  readonly personaId: string;
  readonly agentId: string;
  readonly defaultChannelId: string;
  readonly defaultUserName: string;
  readonly defaultUserId: string;
  readonly router: SimpleEmaRouter;
  readonly inputBatcher: SimpleEmaInputBatcher;
  readonly flowTracker: EmaConversationFlowTracker;
  readonly qqWorld: FakeQqBotWorld;

  private readonly options: EmaTestHarnessOptions;
  private currentTimeMs: number;
  private budgetPolicy: EmaBudgetPolicyConfig;
  private budgetLedger: EmaBudgetLedger | null = null;
  private bilibiliWorld: BilibiliWorld | null = null;
  private httpServer: http.Server | null = null;
  private tmpDir = "";
  private disposables: Disposable[] = [];
  private activeWorldUrl = "";
  private penguinClient: PenguinServerLLMClient | null = null;
  private activeSessionId: string | null = null;
  private forkedFromSessionId: string | null = null;
  private started = false;
  private disposed = false;
  private turnSeq = 0;
  private deferredTimers: Array<{ channelId: string; seconds: number; reason?: string; atMs: number }> = [];
  private readonly turns: EmaTestTurnResult[] = [];

  constructor(options: EmaTestHarnessOptions) {
    this.options = options;
    this.mode = options.mode;
    this.personaId = options.personaId ?? "sakana-kawaii";
    this.agentId = options.agentId ?? "sakana_kawaii";
    this.defaultChannelId = options.defaultChannelId ?? "qqbot:group:TEST_GROUP_001";
    this.defaultUserName = options.defaultUserName ?? "测试用户";
    this.defaultUserId = options.defaultUserId ?? "user_primary";
    this.currentTimeMs = options.initialTimeMs ?? Date.parse("2026-12-09T10:00:00+08:00");
    this.budgetPolicy = {
      ...DEFAULT_BUDGET_POLICY,
      ...(options.budgetPolicy ?? {}),
    };

    this.router = new SimpleEmaRouter();
    this.inputBatcher = new SimpleEmaInputBatcher({ dbPath: ":memory:" });
    this.flowTracker = new EmaConversationFlowTracker({
      liveFlowWindowMs: options.liveFlowWindowMs ?? 8 * 60_000,
    });
    this.qqWorld = new FakeQqBotWorld({
      now: () => this.currentTimeMs,
      defaultChannelId: this.defaultChannelId,
      personaId: this.personaId,
      liveFlowWindowMs: options.liveFlowWindowMs ?? 8 * 60_000,
      botName: options.botName ?? "大肥鱼",
    });
  }

  get worldUrl(): string {
    return this.activeWorldUrl;
  }

  get sessionId(): string | null {
    return this.activeSessionId;
  }

  get sourceForkedSessionId(): string | null {
    return this.forkedFromSessionId;
  }

  now(): number {
    return this.currentTimeMs;
  }

  advanceTime(deltaMs: number): number {
    this.currentTimeMs += Math.max(0, deltaMs);
    return this.currentTimeMs;
  }

  advanceMinutes(minutes: number): number {
    return this.advanceTime(minutes * 60_000);
  }

  setTime(ms: number): number {
    this.currentTimeMs = ms;
    return this.currentTimeMs;
  }

  setBudgetPolicy(patch: Partial<EmaBudgetPolicyConfig>): EmaBudgetPolicyConfig {
    this.budgetPolicy = { ...this.budgetPolicy, ...patch };
    return { ...this.budgetPolicy };
  }

  getBudgetSummary(): DualTrackBudgetSummary {
    if (!this.budgetLedger) {
      throw new Error("EmaTestHarness is not started yet.");
    }
    return this.budgetLedger.getSummary(this.budgetPolicy, this.currentTimeMs);
  }

  getFlowSnapshot(channelId = this.defaultChannelId): ConversationFlowSnapshot {
    return this.flowTracker.getSnapshot("qqbot", channelId, this.currentTimeMs);
  }

  getDeferredTimers() {
    return [...this.deferredTimers];
  }

  getTurns(): EmaTestTurnResult[] {
    return [...this.turns];
  }

  getAllOutboundMessages(channelId?: string): FakeQqBotOutboundMessage[] {
    return this.qqWorld.getOutboundMessages(channelId);
  }

  async start(): Promise<void> {
    if (this.started) return;
    this.tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ema-behavioral-harness-"));

    const budgetDbPath = path.join(this.tmpDir, "budget.sqlite");
    const bilibiliDbPath = path.join(this.tmpDir, "bilibili-world.sqlite");
    this.budgetLedger = new EmaBudgetLedger(budgetDbPath, { now: () => this.currentTimeMs });

    const fixtures = this.options.bilibiliFixtures ?? DEFAULT_BILIBILI_FIXTURES;
    const fixtureByBvid = new Map<string, BilibiliTestFixtureVideo>();
    for (const f of fixtures) fixtureByBvid.set(f.bvid.toLowerCase(), f);

    const toMetadata = (f: BilibiliTestFixtureVideo): BilibiliVideoMetadata => ({
      bvid: f.bvid,
      url: `https://www.bilibili.com/video/${f.bvid}`,
      title: f.title,
      author: f.author,
      desc: f.desc ?? `${f.title} - ${f.author}`,
      tname: f.tname ?? "音乐",
      durationSec: f.durationSec ?? 180,
      tags: f.tags ?? ["音乐"],
      stats: { view: 128000, like: 9400, coin: 3200, favorite: 5100, danmaku: 820, reply: 310 },
      topComments: f.topComments ?? [],
      hasAudioStream: true,
    });

    const feedBrowser = async (
      opts?: BilibiliBrowseFeedOptions,
    ): Promise<BilibiliBrowseFeedResult> => {
      const kw = (opts?.keyword || "").trim().toLowerCase();
      const matched = kw
        ? fixtures.filter(
            (f) =>
              f.title.toLowerCase().includes(kw) ||
              f.author.toLowerCase().includes(kw) ||
              (f.tags ?? []).some((t) => t.toLowerCase().includes(kw)) ||
              (f.desc ?? "").toLowerCase().includes(kw),
          )
        : fixtures;
      const list = (matched.length > 0 ? matched : fixtures).slice(0, opts?.maxItems ?? 8);
      const source: "home" | "search" = kw ? "search" : "home";
      const items: BilibiliBrowsedVideo[] = list.map((f) => ({
        bvid: f.bvid,
        url: `https://www.bilibili.com/video/${f.bvid}`,
        title: f.title,
        author: f.author,
        stats: "12.8万播放",
        source,
        ...(kw ? { keyword: opts?.keyword } : {}),
      }));
      return {
        success: true,
        authenticated: true,
        source: kw ? "search" : "home",
        ...(kw ? { keyword: opts?.keyword } : {}),
        items,
        message: `Loaded ${items.length} fixture videos`,
      };
    };

    this.bilibiliWorld = new BilibiliWorld({
      dbPath: bilibiliDbPath,
      ownerUid: "10000001",
      passive: true,
      feedBrowser,
    });
    this.bilibiliWorld.attachBudgetRuntime({
      getLedger: () => this.budgetLedger,
      getPolicy: () => this.budgetPolicy,
      videoInspector: async (opts): Promise<BilibiliInspectResult> => {
        const f = fixtureByBvid.get(opts.bvid.toLowerCase()) ?? fixtures[0];
        const meta = toMetadata(f);
        return {
          success: true,
          authenticated: true,
          modality: "metadata_only",
          bvid: meta.bvid,
          url: meta.url,
          metadata: meta,
          message: `Inspected fixture ${meta.bvid}`,
        };
      },
      videoWatcher: async (opts): Promise<BilibiliMediaSenseResult> => {
        const f = fixtureByBvid.get(opts.bvid.toLowerCase()) ?? fixtures[0];
        const meta = toMetadata(f);
        return {
          success: true,
          authenticated: true,
          modality: "frames",
          bvid: meta.bvid,
          url: meta.url,
          provider: this.budgetPolicy.visionProvider,
          model: this.budgetPolicy.visionModel,
          frameCount: Math.min(opts.maxFrames ?? 3, 4),
          promptTokens: 650,
          responseTokens: 120,
          costUsd: f.watchCostUsd ?? 0.002,
          metadata: meta,
          observation: f.watchObservation ?? "画面色调柔和，节奏平稳。",
          honestyHint: "你已通过关键帧看过该视频画面，但尚未听过音频。",
          message: `Watched fixture frames for ${meta.bvid}`,
        };
      },
      videoListener: async (opts): Promise<BilibiliMediaSenseResult> => {
        const f = fixtureByBvid.get(opts.bvid.toLowerCase()) ?? fixtures[0];
        const meta = toMetadata(f);
        return {
          success: true,
          authenticated: true,
          modality: opts.modality,
          bvid: meta.bvid,
          url: meta.url,
          provider: this.budgetPolicy.audioProvider,
          model: this.budgetPolicy.audioModel,
          audioSeconds: opts.clipSeconds ?? 30,
          promptTokens: 980,
          responseTokens: 170,
          costUsd: f.listenCostUsd ?? 0.0037,
          metadata: meta,
          observation: f.listenObservation ?? "人声柔和清澈，伴奏节奏轻快。",
          honestyHint:
            "你已通过原生音频听过该片段；转述时请消化成你自己的日常直觉口语，不要照抄“混响/琶音/留白换气”等乐评腔术语。",
          message: `Listened to fixture audio for ${meta.bvid}`,
        };
      },
    });

    const worldsMap = new Map<string, unknown>();
    const registry: EmaWorldRegistry = {
      register: (name, world) => {
        worldsMap.set(name, world);
        return { dispose: () => worldsMap.delete(name) };
      },
      get: (name) => worldsMap.get(name) as any,
      list: () => [...worldsMap.entries()].map(([name, world]) => ({ name, world: world as any })),
    };

    const ctx: EmaCtx = {
      router: this.router,
      inputBatcher: this.inputBatcher,
      registry,
    };

    this.disposables.push(registry.register("qqbot", this.qqWorld));
    this.disposables.push(this.qqWorld.start(ctx));
    this.disposables.push(registry.register("bilibili", this.bilibiliWorld));
    this.disposables.push(this.bilibiliWorld.start(ctx));

    this.disposables.push(
      this.router.serve(
        "/world/defer",
        (req) => {
          if (req.method === "GET") {
            return { timers: [...this.deferredTimers] };
          }
          const body = (req.body ?? {}) as Record<string, unknown>;
          const channelId = String(body.channel || body.channelId || this.defaultChannelId);
          if (body.cancel) {
            this.deferredTimers = this.deferredTimers.filter((t) => t.channelId !== channelId);
            return { ok: true, cancelled: true, channelId };
          }
          const seconds = Math.max(1, Number(body.seconds || 6));
          const reason = typeof body.reason === "string" ? body.reason : undefined;
          this.deferredTimers.push({ channelId, seconds, reason, atMs: this.currentTimeMs });
          return { ok: true, scheduled: true, channelId, seconds, reason };
        },
        "Test harness defer endpoint",
      ),
    );

    this.disposables.push(
      this.router.serve(
        "/world/routes",
        () => ({
          worldDataDir: this.tmpDir,
          routes: this.router
            .listRoutes()
            .filter((r) => r.prefix !== "/world/routes")
            .map((r) => ({
              worldName: r.worldName || "TestWorld",
              prefix: r.prefix,
              description: r.description,
            })),
        }),
        "Lists routes mounted in EmaTestHarness",
      ),
    );

    // Bind real HTTP server on 127.0.0.1:0 so both HTTP clients and real `ema world` CLI work.
    this.httpServer = http.createServer(async (req, res) => {
      try {
        const reqUrl = new URL(req.url || "/", this.activeWorldUrl || "http://127.0.0.1");
        const method = req.method || "GET";
        let bodyBuf: Buffer | undefined;
        if (method === "POST" || method === "PUT" || method === "PATCH") {
          const chunks: Buffer[] = [];
          for await (const chunk of req) {
            chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
          }
          bodyBuf = Buffer.concat(chunks);
        }
        const headers = new Headers();
        for (const [k, v] of Object.entries(req.headers)) {
          if (typeof v === "string") headers.set(k, v);
          else if (Array.isArray(v)) headers.set(k, v.join(", "));
        }
        const webReq = new Request(reqUrl.toString(), {
          method,
          headers,
          body: bodyBuf && bodyBuf.length > 0 ? new Uint8Array(bodyBuf) : undefined,
        });
        const webRes = await this.router.app.fetch(webReq);
        res.statusCode = webRes.status;
        webRes.headers.forEach((val, key) => res.setHeader(key, val));
        const arrBuf = await webRes.arrayBuffer();
        res.end(Buffer.from(arrBuf));
      } catch (err: any) {
        res.statusCode = 500;
        res.setHeader("content-type", "text/plain; charset=utf-8");
        res.end(err?.message || String(err));
      }
    });

    await new Promise<void>((resolve, reject) => {
      this.httpServer!.once("error", reject);
      this.httpServer!.listen(0, "127.0.0.1", () => {
        const addr = this.httpServer!.address();
        if (!addr || typeof addr === "string") {
          reject(new Error("Failed to resolve ephemeral test World Server port."));
          return;
        }
        this.activeWorldUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    if (this.mode === "live" || this.mode === "fork") {
      const discovered = discoverLocalPenguinConnection();
      const baseUrl = this.options.penguin?.baseUrl || discovered?.baseUrl;
      const token = this.options.penguin?.token ?? discovered?.token ?? "";
      if (!baseUrl) {
        await this.dispose();
        throw new Error(
          `Cannot start EmaTestHarness in '${this.mode}' mode: local Penguin Server not detected.`,
        );
      }
      this.penguinClient = new PenguinServerLLMClient({
        baseUrl,
        token,
        projectId: this.options.penguin?.projectId || "default_project",
      });

      if (this.mode === "fork") {
        const sourceId = this.options.fork?.sourceSessionId?.trim();
        if (!sourceId) {
          await this.dispose();
          throw new Error("EmaTestHarness in 'fork' mode requires options.fork.sourceSessionId.");
        }
        let forked: Awaited<ReturnType<PenguinServerLLMClient["forkSession"]>> | null = null;
        let lastForkErr: unknown = null;
        for (let attempt = 0; attempt < 15; attempt++) {
          try {
            forked = await this.penguinClient.forkSession(sourceId, {
              agentId: this.agentId,
              projectId: this.options.penguin?.projectId || "default_project",
              forkPosition: this.options.fork?.forkPosition,
              approvalMode: "always-ask",
              provider: this.options.penguin?.provider,
              modelId: this.options.penguin?.modelId,
              thinkingLevel: this.options.penguin?.thinkingLevel ?? "low",
            });
            break;
          } catch (err) {
            lastForkErr = err;
            const msg = err instanceof Error ? err.message : String(err);
            if (!/409|task_in_progress/i.test(msg) || attempt === 14) {
              await this.dispose();
              throw err;
            }
            await new Promise((resolve) => setTimeout(resolve, 2000));
          }
        }
        if (!forked) {
          await this.dispose();
          throw lastForkErr instanceof Error ? lastForkErr : new Error(String(lastForkErr));
        }
        this.activeSessionId = forked.sessionId;
        this.forkedFromSessionId = forked.forkedFromSessionId;
      }
    }

    this.started = true;
  }

  async postWorldAction(worldPath: string, body: Record<string, unknown> = {}): Promise<any> {
    const normalized = worldPath.startsWith("/") ? worldPath : `/${worldPath}`;
    const res = await fetch(`${this.activeWorldUrl}${normalized}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const text = await res.text();
    try {
      return text ? JSON.parse(text) : {};
    } catch {
      return { raw: text, status: res.status };
    }
  }

  async getWorldResource(worldPath: string): Promise<any> {
    const normalized = worldPath.startsWith("/") ? worldPath : `/${worldPath}`;
    const res = await fetch(`${this.activeWorldUrl}${normalized}`);
    const text = await res.text();
    try {
      return text ? JSON.parse(text) : {};
    } catch {
      return { raw: text, status: res.status };
    }
  }

  /**
   * Simulates the primary user speaking in the test channel.
   */
  async userSays(
    text: string,
    options?: {
      mentioned?: boolean;
      channelId?: string;
      senderId?: string;
      senderName?: string;
      attachments?: EmaAttachment[];
    },
  ): Promise<EmaTestTurnResult> {
    return this.runInboundTurn({
      text,
      mentioned: options?.mentioned ?? true,
      channelId: options?.channelId ?? this.defaultChannelId,
      senderId: options?.senderId ?? this.defaultUserId,
      senderName: options?.senderName ?? this.defaultUserName,
      attachments: options?.attachments,
    });
  }

  /**
   * Simulates another group member speaking (typically non-`@` group chatter to verify
   * whether the companion correctly stays silent instead of hijacking unrelated banter).
   */
  async otherUserSays(
    senderName: string,
    text: string,
    options?: {
      mentioned?: boolean;
      channelId?: string;
      senderId?: string;
    },
  ): Promise<EmaTestTurnResult> {
    return this.runInboundTurn({
      text,
      mentioned: options?.mentioned ?? false,
      channelId: options?.channelId ?? this.defaultChannelId,
      senderId: options?.senderId ?? `other_${senderName}`,
      senderName,
    });
  }

  private async runInboundTurn(params: {
    text: string;
    mentioned: boolean;
    channelId: string;
    senderId: string;
    senderName: string;
    attachments?: EmaAttachment[];
  }): Promise<EmaTestTurnResult> {
    if (!this.started) {
      await this.start();
    }
    const turnIndex = ++this.turnSeq;
    const outboundStartIdx = this.qqWorld.getOutboundCount();

    const injected = this.qqWorld.injectGroupMessage({
      channelId: params.channelId,
      senderId: params.senderId,
      senderName: params.senderName,
      content: params.text,
      mentioned: params.mentioned,
      attachments: params.attachments,
      nowMs: this.currentTimeMs,
    });

    const emptyMetrics: LlmCallMetrics = {
      latencyMs: 0,
      promptTokens: 0,
      cachedTokens: 0,
      thoughtsTokens: 0,
      responseTokens: 0,
      totalTokens: 0,
      costUsd: 0,
    };

    if (!injected.forwarded) {
      const snap = this.flowTracker.getSnapshot("qqbot", params.channelId, this.currentTimeMs);
      const droppedTurn: EmaTestTurnResult = {
        turnIndex,
        channelId: params.channelId,
        userText: params.text,
        senderName: params.senderName,
        mentioned: params.mentioned,
        forwardedToAgent: false,
        observerFollowUp: false,
        flowStateBefore: snap,
        flowStateAfter: snap,
        prompt: null,
        outboundBubbles: [],
        rawAgentText: "",
        toolCalls: [],
        blockedToolCalls: [],
        metrics: emptyMetrics,
      };
      this.turns.push(droppedTurn);
      return droppedTurn;
    }

    const flowBefore = this.flowTracker.recordUserTurn({
      world: "qqbot",
      channelId: params.channelId,
      text: params.text,
      nowMs: this.currentTimeMs,
    });

    const prompt = buildWorldAgentTurnPrompt([injected.input], this.currentTimeMs, this.activeWorldUrl, {
      personaId: this.personaId,
      flowState: flowBefore,
    });

    const toolCalls: ObservedToolCall[] = [];
    const blockedToolCalls: ObservedToolCall[] = [];
    let rawAgentText = "";
    let metrics: LlmCallMetrics = { ...emptyMetrics };

    if (this.mode === "mock") {
      if (!this.options.mockActor) {
        throw new Error("EmaTestHarness in 'mock' mode requires options.mockActor.");
      }
      const mockStarted = Date.now();
      const out = await this.options.mockActor({
        harness: this,
        turnIndex,
        channelId: params.channelId,
        input: injected.input,
        prompt,
        worldUrl: this.activeWorldUrl,
        flowState: flowBefore,
        postWorldAction: async (worldPath, body) => {
          toolCalls.push({
            toolName: "exec_command",
            command: `ema world post --url "${this.activeWorldUrl}" ${worldPath}`,
            arguments: { worldPath, ...(body ?? {}) },
            decision: "allow",
          });
          return this.postWorldAction(worldPath, body);
        },
        getWorldResource: async (worldPath) => {
          toolCalls.push({
            toolName: "exec_command",
            command: `ema world get --url "${this.activeWorldUrl}" ${worldPath}`,
            arguments: { worldPath },
            decision: "allow",
          });
          return this.getWorldResource(worldPath);
        },
        recordToolCall: (call) => {
          toolCalls.push(call);
          if (call.decision === "deny") blockedToolCalls.push(call);
        },
      });
      rawAgentText = out?.rawAgentText ?? "";
      metrics = {
        ...emptyMetrics,
        latencyMs: Date.now() - mockStarted,
        ...(out?.metrics ?? {}),
      };
    } else {
      if (!this.penguinClient) {
        throw new Error("PenguinServerLLMClient is not initialized.");
      }
      const firewall = createTestToolFirewall({
        allowedWorldUrl: this.activeWorldUrl,
        allowReadOnlyMemory: true,
      });
      const res = await this.penguinClient.runInPersistentSession(prompt, {
        sessionId: this.activeSessionId ?? undefined,
        agentId: this.agentId,
        projectId: this.options.penguin?.projectId || "default_project",
        provider: this.options.penguin?.provider,
        modelId: this.options.penguin?.modelId,
        thinkingLevel: this.options.penguin?.thinkingLevel ?? "low",
        timeoutMs: this.options.penguin?.timeoutMs ?? 120_000,
        approvalMode: "always-ask",
        title: `[EMA Behavioral Test] ${this.personaId} (${this.mode})`,
        onApprovalRequest: firewall,
      });
      this.activeSessionId = res.sessionId;
      rawAgentText = res.text;
      metrics = res.metrics;
      if (res.toolCalls) toolCalls.push(...res.toolCalls);
      if (res.blockedToolCalls) blockedToolCalls.push(...res.blockedToolCalls);
    }

    const outboundBubbles = this.qqWorld.getOutboundMessagesSince(
      outboundStartIdx,
      params.channelId,
    );
    const flowAfter =
      outboundBubbles.length > 0
        ? this.flowTracker.recordCompanionTurn({
            world: "qqbot",
            channelId: params.channelId,
            nowMs: this.currentTimeMs,
          })
        : this.flowTracker.getSnapshot("qqbot", params.channelId, this.currentTimeMs);

    const result: EmaTestTurnResult = {
      turnIndex,
      channelId: params.channelId,
      userText: params.text,
      senderName: params.senderName,
      mentioned: params.mentioned,
      forwardedToAgent: true,
      observerFollowUp: injected.observerFollowUp,
      flowStateBefore: flowBefore,
      flowStateAfter: flowAfter,
      prompt,
      outboundBubbles,
      rawAgentText,
      toolCalls,
      blockedToolCalls,
      metrics,
    };
    this.turns.push(result);
    return result;
  }

  /**
   * Triggers a protocol-real `<Event type="idle_wakeup">` turn directly inside the isolated
   * behavioral harness (using canonical `selectProactiveMoment` + `buildWorldIdleWakeupPrompt`
   * + Tool Firewall) so proactive companionship moments can be verified end-to-end.
   */
  async idleWakeup(options?: {
    channelId?: string;
    hoursSinceLastUserMessage?: number | null;
    consecutiveUnansweredCount?: number;
    canPostProactive?: boolean;
    policyReason?: string;
    dueOpenLoops?: OpenLoopRecord[];
    softThreads?: Array<{ topic: string; context: string; updatedAt?: string }>;
    commonGround?: CommonGroundMap;
    moment?: ProactiveMomentSelection;
  }): Promise<EmaTestTurnResult & { moment: ProactiveMomentSelection }> {
    if (!this.started) {
      await this.start();
    }
    const turnIndex = ++this.turnSeq;
    const channelId = options?.channelId ?? this.defaultChannelId;
    const outboundStartIdx = this.qqWorld.getOutboundCount();
    const canPostProactive = options?.canPostProactive ?? true;
    const policyReason = options?.policyReason ?? "allowed";
    const hoursSinceLastUserMessage = options?.hoursSinceLastUserMessage ?? 2.5;
    const moment =
      options?.moment ??
      selectProactiveMoment({
        nowMs: this.currentTimeMs,
        timeZone: "Asia/Shanghai",
        hoursSinceLastUserMessage,
        consecutiveUnansweredCount: options?.consecutiveUnansweredCount ?? 0,
        policyReason,
        dueOpenLoops: options?.dueOpenLoops,
        softThreads: options?.softThreads,
        commonGround: options?.commonGround,
      });

    const prompt = buildWorldIdleWakeupPrompt(
      {
        targetWorld: "qqbot",
        targetChannelId: channelId,
        targetScope: channelId,
        hoursSinceLastUserMessage,
        canPostProactive,
        policyReason,
        dueOpenLoops: options?.dueOpenLoops,
        moment,
        softThreads: options?.softThreads,
        commonGround: options?.commonGround,
      },
      this.currentTimeMs,
      this.activeWorldUrl,
      this.personaId,
    );

    const flowBefore = this.flowTracker.getSnapshot("qqbot", channelId, this.currentTimeMs);
    const toolCalls: ObservedToolCall[] = [];
    const blockedToolCalls: ObservedToolCall[] = [];
    let rawAgentText = "";
    let metrics: LlmCallMetrics = {
      latencyMs: 0,
      promptTokens: 0,
      cachedTokens: 0,
      thoughtsTokens: 0,
      responseTokens: 0,
      totalTokens: 0,
      costUsd: 0,
    };

    if (this.mode === "mock") {
      if (!this.options.mockActor) {
        throw new Error("EmaTestHarness in 'mock' mode requires options.mockActor.");
      }
      const syntheticInput: EmaInput = {
        id: `idle_wakeup_${turnIndex}`,
        world: "qqbot",
        partId: channelId,
        sender: { id: "system", name: "idle_wakeup" },
        content: `[idle_wakeup:${moment.kind}]`,
        timestamp: this.currentTimeMs,
      };
      const mockStarted = Date.now();
      const out = await this.options.mockActor({
        harness: this,
        turnIndex,
        channelId,
        input: syntheticInput,
        prompt,
        worldUrl: this.activeWorldUrl,
        flowState: flowBefore,
        postWorldAction: async (worldPath, body) => {
          toolCalls.push({
            toolName: "exec_command",
            command: `ema world post --url "${this.activeWorldUrl}" ${worldPath}`,
            arguments: { worldPath, ...(body ?? {}) },
            decision: "allow",
          });
          return this.postWorldAction(worldPath, body);
        },
        getWorldResource: async (worldPath) => {
          toolCalls.push({
            toolName: "exec_command",
            command: `ema world get --url "${this.activeWorldUrl}" ${worldPath}`,
            arguments: { worldPath },
            decision: "allow",
          });
          return this.getWorldResource(worldPath);
        },
        recordToolCall: (call) => {
          toolCalls.push(call);
          if (call.decision === "deny") blockedToolCalls.push(call);
        },
      });
      rawAgentText = out?.rawAgentText ?? "";
      metrics = { ...metrics, latencyMs: Date.now() - mockStarted, ...(out?.metrics ?? {}) };
    } else {
      if (!this.penguinClient) {
        throw new Error("PenguinServerLLMClient is not initialized.");
      }
      const firewall = createTestToolFirewall({
        allowedWorldUrl: this.activeWorldUrl,
        allowReadOnlyMemory: true,
      });
      const res = await this.penguinClient.runInPersistentSession(prompt, {
        sessionId: this.activeSessionId ?? undefined,
        agentId: this.agentId,
        projectId: this.options.penguin?.projectId || "default_project",
        provider: this.options.penguin?.provider,
        modelId: this.options.penguin?.modelId,
        thinkingLevel: this.options.penguin?.thinkingLevel ?? "low",
        timeoutMs: this.options.penguin?.timeoutMs ?? 180_000,
        approvalMode: "always-ask",
        title: `[EMA Behavioral Test] ${this.personaId} (${this.mode})`,
        onApprovalRequest: firewall,
      });
      this.activeSessionId = res.sessionId;
      rawAgentText = res.text;
      metrics = res.metrics;
      if (res.toolCalls) toolCalls.push(...res.toolCalls);
      if (res.blockedToolCalls) blockedToolCalls.push(...res.blockedToolCalls);
    }

    const outboundBubbles = this.qqWorld.getOutboundMessagesSince(outboundStartIdx, channelId);
    const flowAfter =
      outboundBubbles.length > 0
        ? this.flowTracker.recordCompanionTurn({
            world: "qqbot",
            channelId,
            nowMs: this.currentTimeMs,
          })
        : this.flowTracker.getSnapshot("qqbot", channelId, this.currentTimeMs);

    const result: EmaTestTurnResult & { moment: ProactiveMomentSelection } = {
      turnIndex,
      channelId,
      userText: `[idle_wakeup:${moment.kind}]`,
      senderName: "idle_wakeup",
      mentioned: false,
      forwardedToAgent: true,
      observerFollowUp: false,
      flowStateBefore: flowBefore,
      flowStateAfter: flowAfter,
      prompt,
      outboundBubbles,
      rawAgentText,
      toolCalls,
      blockedToolCalls,
      metrics,
      moment,
    };
    this.turns.push(result);
    return result;
  }

  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;

    // 1. Always delete ephemeral/forked Penguin test session first
    if (this.penguinClient && this.activeSessionId) {
      await this.penguinClient.deleteSession(this.activeSessionId).catch(() => {});
      this.activeSessionId = null;
    }

    // 2. Close ephemeral HTTP server
    if (this.httpServer) {
      await new Promise<void>((resolve) => {
        this.httpServer!.close(() => resolve());
      });
      this.httpServer = null;
    }

    // 3. Unwind world disposables & close SQLite stores
    for (let i = this.disposables.length - 1; i >= 0; i--) {
      try {
        this.disposables[i].dispose();
      } catch {
        // ignore
      }
    }
    this.disposables = [];

    if (this.budgetLedger) {
      try {
        this.budgetLedger.close();
      } catch {
        // ignore
      }
      this.budgetLedger = null;
    }

    // 4. Remove isolated temp directory
    if (this.tmpDir && fs.existsSync(this.tmpDir)) {
      try {
        fs.rmSync(this.tmpDir, { recursive: true, force: true });
      } catch {
        // ignore
      }
    }
  }
}

export function createEmaTestHarness(options: EmaTestHarnessOptions): EmaTestHarness {
  return new EmaTestHarness(options);
}
