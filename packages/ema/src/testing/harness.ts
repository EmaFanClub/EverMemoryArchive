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
import { EmaActivityStore } from "../activities/store.js";
import type {
  OpenLoopRecord,
  ProactiveMomentSelection,
  SelfScheduleRecord,
} from "../activities/types.js";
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
import type { EmaTestTurnResult } from "./assertions.js";
import { FakeBilibiliWorld } from "./fake-bilibili-world.js";
import { FakeQqBotWorld, type FakeQqBotOutboundMessage } from "./fake-qqbot-world.js";
import {
  DEFAULT_BILIBILI_FIXTURES,
  discoverLocalPenguinConnection,
  type BilibiliTestFixtureVideo,
} from "./session-discovery.js";
import { createTestToolFirewall } from "./tool-firewall.js";
import { mountHarnessScheduleRoutes } from "./harness-schedule-routes.js";

export {
  discoverLatestAgentRouteSession,
  discoverLocalPenguinConnection,
  type BilibiliTestFixtureVideo,
  type DiscoveredAgentRouteSession,
  type LocalPenguinConnection,
} from "./session-discovery.js";

export type EmaTestActorMode = "mock" | "live" | "fork";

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
  readonly activityStore: EmaActivityStore;

  private readonly options: EmaTestHarnessOptions;
  private currentTimeMs: number;
  private budgetPolicy: EmaBudgetPolicyConfig;
  private budgetLedger: EmaBudgetLedger | null = null;
  private bilibiliWorld: FakeBilibiliWorld | null = null;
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
    this.activityStore = new EmaActivityStore(":memory:");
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

  listSelfSchedules(includeAll = false): SelfScheduleRecord[] {
    return this.activityStore.listSelfSchedules({
      ...(!includeAll ? { statuses: ["pending"] } : {}),
      limit: 20,
    });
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
    this.budgetLedger = new EmaBudgetLedger(budgetDbPath, { now: () => this.currentTimeMs });

    const fixtures = this.options.bilibiliFixtures ?? DEFAULT_BILIBILI_FIXTURES;
    this.bilibiliWorld = new FakeBilibiliWorld({
      fixtures,
      getLedger: () => this.budgetLedger,
      getPolicy: () => this.budgetPolicy,
      now: () => this.currentTimeMs,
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
      ...mountHarnessScheduleRoutes({
        router: this.router,
        activityStore: this.activityStore,
        personaId: this.personaId,
        defaultChannelId: this.defaultChannelId,
        now: () => this.currentTimeMs,
        timeZone: "Asia/Shanghai",
      }),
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

    this.activityStore.recordUserInbound({
      world: "qqbot",
      channelId: params.channelId,
      scope: params.channelId,
      nowMs: this.currentTimeMs,
    });

    const flowBefore = this.flowTracker.recordUserTurn({
      world: "qqbot",
      channelId: params.channelId,
      text: params.text,
      nowMs: this.currentTimeMs,
    });

    const pendingSelfSchedules = this.activityStore.listSelfSchedules({
      world: "qqbot",
      channelId: params.channelId,
      scope: params.channelId,
      statuses: ["pending"],
      limit: 3,
    });

    const prompt = buildWorldAgentTurnPrompt([injected.input], this.currentTimeMs, this.activeWorldUrl, {
      personaId: this.personaId,
      flowState: flowBefore,
      pendingSelfSchedules,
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
    dueSelfSchedule?: SelfScheduleRecord | null;
    isNightlightCheckin?: boolean;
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

    const dueSelfSchedule = options?.dueSelfSchedule ?? null;
    const upcomingSelfSchedules = this.activityStore
      .listSelfSchedules({
        world: "qqbot",
        channelId,
        scope: channelId,
        statuses: ["pending"],
        limit: 5,
      })
      .filter((s) => s.id !== dueSelfSchedule?.id);

    const prompt = buildWorldIdleWakeupPrompt(
      {
        targetWorld: "qqbot",
        targetChannelId: channelId,
        targetScope: channelId,
        hoursSinceLastUserMessage,
        canPostProactive,
        policyReason,
        dueSelfSchedule,
        upcomingSelfSchedules,
        isNightlightCheckin: options?.isNightlightCheckin,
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

    if (dueSelfSchedule) {
      this.activityStore.markSelfScheduleFired(dueSelfSchedule.id, this.currentTimeMs);
    }

    const result: EmaTestTurnResult & { moment: ProactiveMomentSelection } = {
      turnIndex,
      channelId,
      userText: dueSelfSchedule ? `[self_schedule:${dueSelfSchedule.kind}]` : `[ambient_check]`,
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

  /**
   * Advances virtual clock to the next pending self-schedule (when `advanceToNext` is true)
   * and fires it through the canonical `<Event type="self_schedule">` path.
   */
  async runDueSelfSchedule(options?: {
    channelId?: string;
    advanceToNext?: boolean;
    canPostProactive?: boolean;
    policyReason?: string;
  }): Promise<(EmaTestTurnResult & { firedSchedule: SelfScheduleRecord }) | null> {
    if (!this.started) {
      await this.start();
    }
    const channelId = options?.channelId ?? this.defaultChannelId;
    const route = { world: "qqbot", channelId, scope: channelId };
    let due = this.activityStore.listDueSelfSchedules(route, this.currentTimeMs, 1)[0] ?? null;
    if (!due && options?.advanceToNext) {
      const next = this.activityStore.getNextPendingSelfSchedule(route);
      if (next) {
        if (next.fireAtMs > this.currentTimeMs) {
          this.setTime(next.fireAtMs);
        }
        due = next;
      }
    }
    if (!due) return null;
    const stats = this.activityStore.getDeliveryStats(
      this.currentTimeMs - 86_400_000,
      this.currentTimeMs + 86_400_000,
      route,
    );
    const hoursSinceLastUserMessage =
      stats.targetLastInboundAtMs !== null
        ? Math.max(0, (this.currentTimeMs - stats.targetLastInboundAtMs) / 3600_000)
        : 2.0;
    const turn = await this.idleWakeup({
      channelId,
      dueSelfSchedule: due,
      hoursSinceLastUserMessage,
      canPostProactive: options?.canPostProactive ?? true,
      policyReason: options?.policyReason ?? "allowed",
    });
    return { ...turn, firedSchedule: due };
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

    try {
      this.activityStore.dispose();
    } catch {
      // ignore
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
