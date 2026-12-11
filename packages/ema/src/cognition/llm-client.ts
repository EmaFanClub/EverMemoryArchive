/**
 * @prism-shadow/ema - Penguin Server HTTP/SSE LLM Client & Route Session Reader (RFC-0003 ~ RFC-0007)
 *
 * 1. Talks directly to the PenguinHarness server (`PENGUIN_API_URL` + `PENGUIN_API_TOKEN`)
 *    with zero CLI process-spawn overhead, exact `token_usage` telemetry capture, and
 *    automatic cleanup (`DELETE /api/sessions/:id`) of ephemeral worker sessions.
 * 2. Inspects live Actor Route Sessions (`resolveRouteSession`, `readRouteSessionTurns`)
 *    non-destructively so `compact` (RFC-0006) and `dreaming` (RFC-0007) can execute
 *    in parallel in the background while the Route Session continues serving user inputs.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadEmaGlobalConfig } from "../config.js";
import type { LiveConversationTurn, LlmCallMetrics } from "./types.js";

export interface LlmCallOptions {
  agentId?: string;
  projectId?: string;
  provider?: string;
  modelId?: string;
  thinkingLevel?: "low" | "medium" | "high" | "xhigh" | "max";
  workspace?: string;
  timeoutMs?: number;
  /**
   * Optional multimodal image URLs (`data:image/...;base64,...` or `http(s)://...`)
   * passed alongside the text prompt via Penguin's native `image_url` input parts.
   */
  images?: ReadonlyArray<string>;
}

export interface LlmCallResponse {
  text: string;
  thinking: string;
  metrics: LlmCallMetrics;
  sessionId: string;
}

export interface ForkTracePosition {
  fileIndex: number;
  ordinal: number;
}

export interface ForkCompleteOptions extends LlmCallOptions {
  /** Optional pre-resolved fork position captured from the exact trace snapshot being archived. */
  forkPosition?: ForkTracePosition;
}

export interface ForkCompleteResponse extends LlmCallResponse {
  /** True when the prompt actually executed inside a native Penguin session fork. */
  usedFork: boolean;
  /** Source session ID that was forked (when `usedFork === true`). */
  forkedFromSessionId?: string;
}

export interface RouteSessionMetadata {
  sessionId: string;
  agentId: string;
  projectId: string;
  status: string;
  title?: string;
  tracePath?: string;
  traceShardPaths?: string[];
}

const MODEL_PRICING_PER_M: Record<
  string,
  { cacheRead: number; cacheWrite: number; output: number }
> = {
  "gemini-3.8-flash": { cacheRead: 0.075, cacheWrite: 0.75, output: 3.75 },
  "gemini-3.6-flash": { cacheRead: 0.075, cacheWrite: 0.75, output: 3.75 },
  "gemini-4-argon": { cacheRead: 0.1, cacheWrite: 2.0, output: 10.0 },
  "gemini-3.5-flash": { cacheRead: 0.15, cacheWrite: 1.5, output: 9.0 },
  "gemini-3.5-flash-lite": { cacheRead: 0.03, cacheWrite: 0.3, output: 2.5 },
  "gemini-3.1-flash-lite": { cacheRead: 0.025, cacheWrite: 0.25, output: 1.5 },
  "gemini-3.1-pro-preview": { cacheRead: 0.2, cacheWrite: 2.0, output: 12.0 },
  "deepseek-flash": { cacheRead: 0.005714, cacheWrite: 0.285714, output: 1.142857 },
  "deepseek-v4-pro": { cacheRead: 0.042857, cacheWrite: 1.285714, output: 3.857143 },
};

export function estimateCostUsd(
  modelId: string | undefined,
  cachedTokens: number,
  promptTokens: number,
  outputTokens: number,
): number {
  const pricing =
    MODEL_PRICING_PER_M[modelId || "gemini-3.8-flash"] ||
    MODEL_PRICING_PER_M["gemini-3.8-flash"];
  const cost =
    (cachedTokens / 1_000_000) * pricing.cacheRead +
    (promptTokens / 1_000_000) * pricing.cacheWrite +
    (outputTokens / 1_000_000) * pricing.output;
  return Number(cost.toFixed(6));
}

interface SseFrame {
  id?: string;
  event?: string;
  data: string;
}

function createAbortError(signal?: AbortSignal): Error {
  const reason = signal?.reason;
  if (reason instanceof Error) {
    return reason;
  }
  const msg =
    typeof reason === "string" && reason.trim() ? reason : "The operation was aborted";
  const err = new Error(msg);
  err.name = "AbortError";
  return err;
}

function combineAbortSignals(
  signals: ReadonlyArray<AbortSignal | undefined>,
): AbortSignal | undefined {
  const valid = signals.filter((s): s is AbortSignal => Boolean(s));
  if (valid.length === 0) return undefined;
  if (valid.length === 1) return valid[0];
  return AbortSignal.any(valid);
}

async function sleepWithSignal(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    throw createAbortError(signal);
  }
  await new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(createAbortError(signal));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

async function* parseSseStream(
  body: ReadableStream<Uint8Array>,
  signal?: AbortSignal,
): AsyncGenerator<SseFrame, void, unknown> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let id: string | undefined;
  let event: string | undefined;
  let data: string[] = [];

  const flush = (): SseFrame | null => {
    if (data.length === 0 && event === undefined) {
      id = undefined;
      event = undefined;
      return null;
    }
    const frame: SseFrame = {
      ...(id !== undefined ? { id } : {}),
      ...(event !== undefined ? { event } : {}),
      data: data.join("\n"),
    };
    event = undefined;
    data = [];
    return frame;
  };

  try {
    for (;;) {
      if (signal?.aborted) {
        throw createAbortError(signal);
      }
      const { done, value } = await reader.read();
      if (signal?.aborted) {
        throw createAbortError(signal);
      }
      if (done) return;
      buffer += decoder.decode(value, { stream: true });
      for (;;) {
        const nl = buffer.indexOf("\n");
        if (nl === -1) break;
        let line = buffer.slice(0, nl);
        buffer = buffer.slice(nl + 1);
        if (line.endsWith("\r")) line = line.slice(0, -1);
        if (line === "") {
          const frame = flush();
          if (frame) yield frame;
          continue;
        }
        if (line.startsWith(":")) continue;
        const colon = line.indexOf(":");
        const field = colon === -1 ? line : line.slice(0, colon);
        let val = colon === -1 ? "" : line.slice(colon + 1);
        if (val.startsWith(" ")) val = val.slice(1);
        if (field === "data") data.push(val);
        else if (field === "event") event = val;
        else if (field === "id") id = val;
      }
    }
  } finally {
    try {
      await reader.cancel();
    } catch {
      // ignore
    }
  }
}

export interface ApprovalToolCallInfo {
  toolCallId: string;
  toolName: string;
  command?: string;
  arguments: Record<string, unknown>;
  raw: unknown;
}

export interface ApprovalDecisionResult {
  decision: "allow" | "deny";
  reason?: string;
}

export interface ObservedToolCall {
  toolCallId?: string;
  toolName: string;
  command?: string;
  arguments: Record<string, unknown>;
  decision?: "allow" | "deny";
  deniedReason?: string;
}

export interface ForkSessionOptions extends LlmCallOptions {
  /** Optional explicit trace position to fork from; defaults to latest completed assistant reply. */
  forkPosition?: ForkTracePosition;
  /** Approval mode enforced via PATCH immediately after fork creation (default: "always-ask"). */
  approvalMode?: "allow-all" | "deny-all" | "read-only" | "always-ask";
}

export interface ForkSessionResult {
  sessionId: string;
  forkedFromSessionId: string;
  position: ForkTracePosition;
}

export interface PersistentSessionOptions extends LlmCallOptions {
  /** Reuse an existing Penguin session ID if available; creates a new one if omitted or 404. */
  sessionId?: string;
  /** Approval mode for the persistent companion session (default: "allow-all"). */
  approvalMode?: "allow-all" | "deny-all" | "read-only" | "always-ask";
  /** Optional title shown when creating a new persistent session. */
  title?: string;
  /**
   * Optional programmatic approval hook (used when `approvalMode === "always-ask"`).
   * Inspects every tool call BEFORE execution so test/sandbox harnesses can enforce a hard firewall.
   */
  onApprovalRequest?: (
    info: ApprovalToolCallInfo,
  ) => "allow" | "deny" | ApprovalDecisionResult | Promise<"allow" | "deny" | ApprovalDecisionResult>;
  /** Optional observer called for every root-level tool_call emitted during the turn. */
  onToolCall?: (toolCall: ObservedToolCall) => void;
}

export interface SwitchSessionModelRef {
  provider: string;
  modelId: string;
  whenIdle?: boolean;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface SwitchSessionModelResult {
  sessionId: string;
  provider: string;
  modelId: string;
  switched: boolean;
  status?: string;
}

export class PenguinServerHttpError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly bodyText: string;

  constructor(
    status: number,
    message: string,
    options?: { code?: string; bodyText?: string },
  ) {
    super(message);
    this.name = "PenguinServerHttpError";
    this.status = status;
    this.code = options?.code;
    this.bodyText = options?.bodyText ?? "";
  }
}

export interface PersistentSessionResponse extends LlmCallResponse {
  /** Number of tool_call events executed during this turn. */
  toolCallsCount: number;
  /** True if a brand-new Penguin session had to be created. */
  createdNewSession: boolean;
  /** Actual provider resolved/used for this persistent session turn. */
  provider?: string;
  /** Actual modelId resolved/used for this persistent session turn. */
  modelId?: string;
  /** Structured list of observed root-level tool calls during this turn. */
  toolCalls?: ObservedToolCall[];
  /** Subset of tool calls explicitly denied by `onApprovalRequest` / approval policy. */
  blockedToolCalls?: ObservedToolCall[];
}

export class PenguinServerLLMClient {
  private readonly baseUrl: string;
  private readonly token: string;
  private readonly defaultProjectId: string;
  private readonly defaultWorkspace: string;

  constructor(options?: {
    baseUrl?: string;
    token?: string;
    projectId?: string;
    workspace?: string;
  }) {
    const baseUrl = options?.baseUrl || process.env.PENGUIN_API_URL || "http://127.0.0.1:25750";
    const token = options?.token || process.env.PENGUIN_API_TOKEN || "";
    this.baseUrl = baseUrl.replace(/\/+$/, "");
    this.token = token.trim();
    this.defaultProjectId =
      options?.projectId || process.env.PENGUIN_PROJECT_ID || "default_project";
    this.defaultWorkspace = options?.workspace || process.cwd();
  }

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    return {
      ...(this.token ? { authorization: `Bearer ${this.token}` } : {}),
      ...extra,
    };
  }

  private async requestJson<T = any>(
    method: string,
    apiPath: string,
    body?: unknown,
    signal?: AbortSignal,
  ): Promise<T> {
    const res = await fetch(`${this.baseUrl}${apiPath}`, {
      method,
      headers: this.headers(body !== undefined ? { "content-type": "application/json" } : {}),
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      ...(signal ? { signal } : {}),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      let code: string | undefined;
      try {
        const parsedErr = errText ? JSON.parse(errText) : null;
        const rawCode = parsedErr?.code ?? parsedErr?.errorCode ?? parsedErr?.error_code;
        if (typeof rawCode === "string" && rawCode.trim()) code = rawCode.trim();
      } catch {
        // ignore non-JSON error payload
      }
      throw new PenguinServerHttpError(
        res.status,
        `HTTP ${res.status} on ${method} ${apiPath}: ${errText}`,
        { code, bodyText: errText },
      );
    }
    if (res.status === 204 || res.headers.get("content-length") === "0") {
      return undefined as unknown as T;
    }
    const text = await res.text();
    return (text ? JSON.parse(text) : undefined) as T;
  }

  /**
   * Resolves a full or short session ID (e.g. "619e98db") to its Penguin session metadata & tracePath(s).
   */
  async resolveRouteSession(
    agentId: string,
    sessionIdOrSuffix: string,
    projectId = this.defaultProjectId,
  ): Promise<RouteSessionMetadata> {
    let resolvedMeta: RouteSessionMetadata | null = null;
    try {
      const direct = await this.requestJson<{ session: RouteSessionMetadata }>(
        "GET",
        `/api/sessions/${encodeURIComponent(sessionIdOrSuffix)}`,
      );
      if (direct?.session?.sessionId) {
        resolvedMeta = direct.session;
      }
    } catch {
      // Fallback: list agent sessions and match suffix
    }

    if (!resolvedMeta) {
      try {
        const listed = await this.requestJson<{ sessions: Array<{ sessionId: string }> }>(
          "GET",
          `/api/projects/${encodeURIComponent(projectId)}/agents/${encodeURIComponent(agentId)}/sessions`,
        );
        const match = (listed?.sessions || []).find(
          (s) =>
            s.sessionId === sessionIdOrSuffix ||
            s.sessionId.endsWith(`-${sessionIdOrSuffix}`) ||
            s.sessionId.endsWith(sessionIdOrSuffix),
        );
        if (match) {
          const full = await this.requestJson<{ session: RouteSessionMetadata }>(
            "GET",
            `/api/sessions/${encodeURIComponent(match.sessionId)}`,
          );
          if (full?.session) resolvedMeta = full.session;
        }
      } catch {
        // Fallback to local filesystem trace discovery
      }
    }

    let fullId = resolvedMeta?.sessionId || sessionIdOrSuffix;
    const appDataDir = loadEmaGlobalConfig().appDataDir;
    const tracesRoot = path.join(appDataDir, "agents", agentId, "traces");
    const shardPaths: string[] = [];
    if (fs.existsSync(tracesRoot)) {
      for (const dateDir of fs.readdirSync(tracesRoot).sort()) {
        const subDir = path.join(tracesRoot, dateDir);
        if (!fs.statSync(subDir).isDirectory()) continue;
        const files = fs
          .readdirSync(subDir)
          .filter((f) => f.includes(fullId) && f.endsWith(".jsonl"))
          .sort();
        for (const f of files) {
          if (!fullId.startsWith("session-")) {
            const m = f.match(
              /(session-\d{4}-\d{2}-\d{2}-\d{2}-\d{2}-\d{2}-[a-zA-Z0-9]+)/,
            );
            if (m) fullId = m[1];
          }
          shardPaths.push(path.join(subDir, f));
        }
      }
    }

    return {
      sessionId: fullId,
      agentId,
      projectId,
      status: resolvedMeta?.status || "idle",
      title: resolvedMeta?.title,
      tracePath:
        resolvedMeta?.tracePath ||
        (shardPaths.length > 0 ? shardPaths[shardPaths.length - 1] : undefined),
      traceShardPaths: shardPaths.length > 0 ? shardPaths : undefined,
    };
  }

  /**
   * Triggers PenguinHarness's native context rotation (`POST /api/sessions/:sessionId/compact`)
   * on an idle Route Session so `openNextContext` re-reads the updated `AGENTS.md` (with the new
   * `Personality` and `MemoryIndex`) into the Route Session's live system prompt in-place.
   */
  async triggerRouteSessionContextRefresh(
    sessionIdOrSuffix: string,
    agentId = "aoi_rei",
    timeoutMs = 90_000,
  ): Promise<boolean> {
    const meta = await this.resolveRouteSession(agentId, sessionIdOrSuffix);
    const fullSessionId = meta.sessionId;
    try {
      await this.requestJson(
        "POST",
        `/api/sessions/${encodeURIComponent(fullSessionId)}/compact`,
        {},
      );
    } catch {
      return false;
    }

    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 1000));
      try {
        const check = await this.requestJson<any>(
          "GET",
          `/api/sessions/${encodeURIComponent(fullSessionId)}`,
        );
        const st = check?.session?.status || check?.status;
        if (st === "idle") {
          return true;
        }
      } catch {
        break;
      }
    }
    return false;
  }

  /**
   * Reads committed `<Input_t, latentOS_t, Action_t>` turns from a live Penguin Route Session's
   * trace shard(s) non-destructively (ignoring any in-flight incomplete user turn) AND captures
   * the latest forkable root-assistant position from the exact same shard snapshot.
   */
  async readRouteSessionTurns(
    agentId: string,
    sessionIdOrSuffix: string,
    options?: {
      projectId?: string;
      defaultSender?: string;
      defaultChannel?: string;
      tracePathOverride?: string;
    },
  ): Promise<{
    sessionId: string;
    turns: LiveConversationTurn[];
    tracePaths: string[];
    forkPosition: ForkTracePosition | null;
  }> {
    let resolvedSessionId = sessionIdOrSuffix;
    let tracePaths: string[] = [];

    if (options?.tracePathOverride) {
      tracePaths = [options.tracePathOverride];
    } else {
      const meta = await this.resolveRouteSession(
        agentId,
        sessionIdOrSuffix,
        options?.projectId ?? this.defaultProjectId,
      );
      resolvedSessionId = meta.sessionId || sessionIdOrSuffix;
      if (meta.traceShardPaths && meta.traceShardPaths.length > 0) {
        tracePaths = meta.traceShardPaths;
      } else if (meta.tracePath) {
        tracePaths = [meta.tracePath];
      }
    }

    const existingPaths = tracePaths.filter((p) => p && fs.existsSync(p));
    if (existingPaths.length === 0) {
      return { sessionId: resolvedSessionId, turns: [], tracePaths: [], forkPosition: null };
    }

    // Sort shards strictly by parsed numeric shard suffix `_NNN.jsonl` when present so turn indices
    // and cross-shard compaction spans are always deterministic.
    const indexedShards = existingPaths
      .map((p) => {
        const m = path.basename(p).match(/_(\d+)\.jsonl$/i);
        const fileIndex = m ? Number.parseInt(m[1], 10) : null;
        return { path: p, fileIndex };
      })
      .sort((a, b) => {
        if (a.fileIndex !== null && b.fileIndex !== null) return a.fileIndex - b.fileIndex;
        return a.path.localeCompare(b.path);
      });

    const contents: Array<{ fileIndex: number | null; content: string }> = indexedShards.map((s) => ({
      fileIndex: s.fileIndex,
      content: fs.readFileSync(s.path, "utf8"),
    }));

    const combined = contents.map((c) => c.content).join("\n");
    const turns = parseSessionTraceTurns(combined, {
      sessionId: resolvedSessionId,
      defaultSender: options?.defaultSender,
      defaultChannel: options?.defaultChannel,
    });

    // Compute latest forkable root-assistant position while tracking compaction spans across shards.
    let inCompaction = false;
    let forkPosition: ForkTracePosition | null = null;
    for (const shard of contents) {
      const scanned = scanTraceShardForForkPosition(shard.content, inCompaction);
      inCompaction = scanned.inCompactionAtEnd;
      if (
        scanned.lastAssistantOrdinal !== null &&
        shard.fileIndex !== null &&
        Number.isSafeInteger(shard.fileIndex) &&
        shard.fileIndex >= 1
      ) {
        forkPosition = {
          fileIndex: shard.fileIndex,
          ordinal: scanned.lastAssistantOrdinal,
        };
      }
    }

    return {
      sessionId: resolvedSessionId,
      turns,
      tracePaths: indexedShards.map((s) => s.path),
      forkPosition,
    };
  }

  /**
   * Finds the latest completed root-assistant text reply `{ fileIndex, ordinal }` in a live
   * Penguin Route Session so `POST /api/sessions/:id/fork` can clone its exact trace prefix.
   */
  async findLatestForkPosition(
    agentId: string,
    sessionIdOrSuffix: string,
    projectId = this.defaultProjectId,
  ): Promise<{ sessionId: string; position: ForkTracePosition } | null> {
    const snapshot = await this.readRouteSessionTurns(agentId, sessionIdOrSuffix, { projectId });
    if (!snapshot.forkPosition) return null;
    return {
      sessionId: snapshot.sessionId,
      position: snapshot.forkPosition,
    };
  }

  /**
   * Creates a multi-turn native Penguin session fork (`POST /api/sessions/:id/fork`) without
   * auto-deleting it, locking its `approvalMode` (default `"always-ask"`) before returning so
   * behavioral test harnesses can run multi-turn scenarios with zero live side effects and
   * explicitly clean up via `deleteSession(sessionId)`.
   */
  async forkSession(
    sourceSessionId: string,
    options: ForkSessionOptions = {},
  ): Promise<ForkSessionResult> {
    const agentId = options.agentId || "ema_minimal";
    const projectId = options.projectId || this.defaultProjectId;
    let resolvedSourceId = sourceSessionId;
    let position: ForkTracePosition | null = options.forkPosition ?? null;

    if (!position) {
      const forkTarget = await this.findLatestForkPosition(agentId, sourceSessionId, projectId);
      if (forkTarget) {
        resolvedSourceId = forkTarget.sessionId;
        position = forkTarget.position;
      }
    }

    if (!position) {
      throw new Error(
        `No forkable root-assistant trace position found for session '${sourceSessionId}' (agentId=${agentId}).`,
      );
    }

    const forked = await this.requestJson<{ session: { sessionId: string } }>(
      "POST",
      `/api/sessions/${encodeURIComponent(resolvedSourceId)}/fork`,
      { position },
    );
    const forkSessionId = forked?.session?.sessionId;
    if (!forkSessionId) {
      throw new Error(
        `Ambiguous fork creation response for ${resolvedSourceId}: missing session.sessionId`,
      );
    }

    const patchBody: Record<string, unknown> = {
      approvalMode: options.approvalMode ?? "always-ask",
    };
    if (options.thinkingLevel) {
      patchBody.thinkingLevel = options.thinkingLevel;
    }
    if (options.provider && options.modelId) {
      patchBody.provider = options.provider;
      patchBody.modelId = options.modelId;
    }
    try {
      await this.requestJson(
        "PATCH",
        `/api/sessions/${encodeURIComponent(forkSessionId)}`,
        patchBody,
      );
    } catch (err) {
      await this.deleteSession(forkSessionId).catch(() => {});
      throw err;
    }

    return {
      sessionId: forkSessionId,
      forkedFromSessionId: resolvedSourceId,
      position,
    };
  }

  /**
   * Best-effort deletes a Penguin session (`DELETE /api/sessions/:id`).
   * Returns true if deleted or already gone (404).
   */
  async deleteSession(sessionId: string): Promise<boolean> {
    if (!sessionId?.trim()) return true;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 10_000);
    try {
      const res = await fetch(`${this.baseUrl}/api/sessions/${encodeURIComponent(sessionId)}`, {
        method: "DELETE",
        headers: this.headers(),
        signal: ctrl.signal,
      });
      return res.ok || res.status === 404;
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Executes a single prompt inside a native Penguin session fork (`POST /api/sessions/:id/fork`)
   * of `sourceSessionId` so the worker shares the live KV cache prefix and sees the latest turns
   * without mutating or blocking the foreground Route Session.
   *
   * Safety guarantees:
   * - Forces `approvalMode: "deny-all"` on the fork before dispatching the task so the background
   *   worker can never invoke `ema world post` or any external side-effecting tool.
   * - Best-effort deletes the temporary fork with an independent deadline in `finally` and logs
   *   cleanup failures so they remain observable.
   * - Only falls back to standalone `complete()` when there is definitively no forkable position
   *   or the server explicitly rejected the fork request with HTTP 400/404 (never on ambiguous 5xx
   *   or network timeout that may have left an orphan fork).
   */
  async completeInFork(
    sourceSessionId: string,
    prompt: string,
    options: ForkCompleteOptions = {},
  ): Promise<ForkCompleteResponse> {
    const agentId = options.agentId || "ema_minimal";
    const projectId = options.projectId || this.defaultProjectId;

    let resolvedSourceId = sourceSessionId;
    let position: ForkTracePosition | null = options.forkPosition ?? null;

    if (!position) {
      const forkTarget = await this.findLatestForkPosition(
        agentId,
        sourceSessionId,
        projectId,
      );
      if (forkTarget) {
        resolvedSourceId = forkTarget.sessionId;
        position = forkTarget.position;
      }
    }

    if (!position) {
      const fallback = await this.complete(prompt, options);
      return { ...fallback, usedFork: false };
    }

    const startedAt = Date.now();
    let forkSessionId: string | null = null;
    try {
      const forked = await this.requestJson<{ session: { sessionId: string } }>(
        "POST",
        `/api/sessions/${encodeURIComponent(resolvedSourceId)}/fork`,
        { position },
      );
      forkSessionId = forked?.session?.sessionId || null;
      if (!forkSessionId) {
        throw new Error(
          `Ambiguous fork creation response for ${resolvedSourceId}: missing session.sessionId`,
        );
      }
    } catch (err: any) {
      const msg = String(err?.message || "");
      // Only fall back when the server definitively rejected the fork before creation (400/404).
      if (msg.includes("HTTP 400 ") || msg.includes("HTTP 404 ")) {
        const fallback = await this.complete(prompt, options);
        return { ...fallback, usedFork: false };
      }
      throw err;
    }

    // Lock down the forked session before sending the prompt: never allow tool execution.
    const patchBody: Record<string, unknown> = {
      approvalMode: "deny-all",
    };
    if (options.thinkingLevel) {
      patchBody.thinkingLevel = options.thinkingLevel;
    }
    if (options.provider && options.modelId) {
      patchBody.provider = options.provider;
      patchBody.modelId = options.modelId;
    }

    const res = await this.runSingleTurnAndDelete(forkSessionId, prompt, {
      ...options,
      patchBeforeStream: patchBody,
      startedAt,
    });
    return {
      ...res,
      usedFork: true,
      forkedFromSessionId: resolvedSourceId,
    };
  }

  /**
   * Executes a single prompt in an isolated ephemeral worker session with automatic retry
   * and guaranteed `DELETE /api/sessions/:id` cleanup so it never blocks or clutters
   * the Actor's primary Route Session.
   */
  async complete(prompt: string, options: LlmCallOptions = {}): Promise<LlmCallResponse> {
    const maxAttempts = 3;
    let lastError: unknown;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        return await this.completeOnce(prompt, options);
      } catch (err: any) {
        lastError = err;
        if (attempt < maxAttempts) {
          await new Promise((r) => setTimeout(r, 2000 * attempt));
        }
      }
    }
    throw lastError;
  }

  private async completeOnce(
    prompt: string,
    options: LlmCallOptions = {},
  ): Promise<LlmCallResponse> {
    const startedAt = Date.now();
    const projectId = options.projectId || this.defaultProjectId;
    const agentId = options.agentId || "ema_minimal";
    const workspace = options.workspace || this.defaultWorkspace;

    const createBody: Record<string, unknown> = {
      workspace,
      approvalMode: "deny-all",
      source: "cli",
      client: "cli",
    };
    if (options.provider && options.modelId) {
      createBody.provider = options.provider;
      createBody.modelId = options.modelId;
    }

    const created = await this.requestJson<{ session: { sessionId: string } }>(
      "POST",
      `/api/projects/${encodeURIComponent(projectId)}/agents/${encodeURIComponent(agentId)}/sessions`,
      createBody,
    );
    const sessionId = created.session.sessionId;
    return this.runSingleTurnAndDelete(sessionId, prompt, {
      ...options,
      patchBeforeStream: options.thinkingLevel ? { thinkingLevel: options.thinkingLevel } : undefined,
      startedAt,
    });
  }

  private async runSingleTurnAndDelete(
    sessionId: string,
    prompt: string,
    options: LlmCallOptions & {
      patchBeforeStream?: Record<string, unknown>;
      startedAt?: number;
    } = {},
  ): Promise<LlmCallResponse> {
    const startedAt = options.startedAt ?? Date.now();
    const timeoutMs = options.timeoutMs ?? 180_000;

    const abortController = new AbortController();
    const timer = setTimeout(() => abortController.abort(), timeoutMs);

    const texts: string[] = [];
    const thinkings: string[] = [];
    let promptTokens = 0;
    let cachedTokens = 0;
    let thoughtsTokens = 0;
    let responseTokens = 0;
    let totalTokens = 0;
    let costUsd = 0;

    try {
      if (options.patchBeforeStream && Object.keys(options.patchBeforeStream).length > 0) {
        await this.requestJson(
          "PATCH",
          `/api/sessions/${encodeURIComponent(sessionId)}`,
          options.patchBeforeStream,
        );
      }

      const sseRes = await fetch(
        `${this.baseUrl}/api/sessions/${encodeURIComponent(sessionId)}/stream`,
        {
          headers: this.headers({ accept: "text/event-stream" }),
          signal: abortController.signal,
        },
      );
      if (!sseRes.ok || !sseRes.body) {
        throw new Error(`Failed to open SSE stream for ${sessionId}: HTTP ${sseRes.status}`);
      }

      const iterator = parseSseStream(sseRes.body, abortController.signal);

      for (;;) {
        const { done, value } = await iterator.next();
        if (done || !value) throw new Error("SSE stream closed before ready");
        if (value.event === "server_event") {
          const ev = JSON.parse(value.data);
          if (ev.type === "task_state") break;
        }
      }

      const taskInput: Array<
        { type: "text"; text: string } | { type: "image_url"; imageUrl: string }
      > = [{ type: "text", text: prompt }];
      if (options.images && options.images.length > 0) {
        for (const imageUrl of options.images) {
          if (typeof imageUrl === "string" && imageUrl.trim()) {
            taskInput.push({ type: "image_url", imageUrl: imageUrl.trim() });
          }
        }
      }

      await this.requestJson(
        "POST",
        `/api/sessions/${encodeURIComponent(sessionId)}/tasks`,
        {
          input: taskInput,
        },
      );

      for (;;) {
        const { done, value: frame } = await iterator.next();
        if (done || !frame) break;

        if (frame.event === "server_event") {
          const ev = JSON.parse(frame.data);
          if (ev.type === "task_state" && ev.state === "idle") {
            break;
          }
          if (ev.type === "approval_request" && ev.toolCall?.payload?.tool_call_id) {
            await this.requestJson(
              "POST",
              `/api/sessions/${encodeURIComponent(sessionId)}/approvals/${encodeURIComponent(ev.toolCall.payload.tool_call_id)}`,
              { decision: "deny" },
            ).catch(() => {});
          }
          continue;
        }

        if (frame.event !== undefined) continue;

        try {
          const msg = JSON.parse(frame.data);
          const p = msg?.payload;
          if (!p) continue;

          if ((msg.origin?.length ?? 0) === 0) {
            if (p.type === "text" && p.role !== "user" && typeof p.text === "string") {
              texts.push(p.text);
            } else if (p.type === "thinking" && typeof p.thinking === "string") {
              thinkings.push(p.thinking);
            } else if (p.type === "token_usage") {
              const req = p.request || p.last_request || p.usage || p;
              promptTokens += Number(
                req.cache_write ?? req.prompt_tokens ?? req.input_tokens ?? req.input ?? 0,
              );
              cachedTokens += Number(
                req.cache_read ?? req.cached_tokens ?? req.cache_read_tokens ?? req.cached ?? 0,
              );
              thoughtsTokens += Number(
                req.thoughts_tokens ?? req.reasoning_tokens ?? req.thinking ?? 0,
              );
              responseTokens += Number(
                req.output ?? req.response_tokens ?? req.output_tokens ?? 0,
              );
              totalTokens += Number(req.total ?? req.total_tokens ?? 0);
            } else if (p.type === "request_end" && p.status && p.status === "fatal") {
              throw new Error(
                `Model request failed (${p.status}): ${p.error_message || p.error_code || "unknown error"}`,
              );
            }
          }
        } catch (err) {
          if (err instanceof Error && err.message.startsWith("Model request failed")) {
            throw err;
          }
        }
      }
    } finally {
      clearTimeout(timer);
      abortController.abort();
      const deleteCtrl = new AbortController();
      const deleteTimer = setTimeout(() => deleteCtrl.abort(), 10_000);
      try {
        const delRes = await fetch(
          `${this.baseUrl}/api/sessions/${encodeURIComponent(sessionId)}`,
          {
            method: "DELETE",
            headers: this.headers(),
            signal: deleteCtrl.signal,
          },
        );
        if (!delRes.ok && delRes.status !== 404) {
          console.warn(
            `[PenguinServerLLMClient] Failed to delete ephemeral session ${sessionId}: HTTP ${delRes.status}`,
          );
        }
      } catch (err) {
        console.warn(
          `[PenguinServerLLMClient] Cleanup DELETE error for ephemeral session ${sessionId}:`,
          err instanceof Error ? err.message : String(err),
        );
      } finally {
        clearTimeout(deleteTimer);
      }
    }

    const latencyMs = Date.now() - startedAt;
    if (totalTokens === 0 && (promptTokens > 0 || cachedTokens > 0 || responseTokens > 0)) {
      totalTokens = promptTokens + cachedTokens + thoughtsTokens + responseTokens;
    }
    costUsd = estimateCostUsd(options.modelId, cachedTokens, promptTokens, responseTokens);

    return {
      text: texts.join("\n").trim(),
      thinking: thinkings.join("\n").trim(),
      sessionId,
      metrics: {
        latencyMs,
        promptTokens,
        cachedTokens,
        thoughtsTokens,
        responseTokens,
        totalTokens,
        costUsd,
      },
    };
  }

  /**
   * Switches the active model of an existing Penguin session via
   * `POST /api/sessions/:sessionId/switch-model`.
   *
   * Handles:
   * - `200 { session }` immediate switch (including updated `session.sessionId`);
   * - `202 { sessionId }` async switch while compacting, polling `GET /api/sessions/:id` until ready;
   * - `409 code === "same_model"` idempotent readiness;
   * - Other `409` / error rejections thrown explicitly (fail-closed, never falling back silently).
   */
  async switchSessionModel(
    sessionId: string,
    ref: SwitchSessionModelRef,
  ): Promise<SwitchSessionModelResult> {
    const targetSessionId = sessionId.trim();
    const targetProvider = ref.provider.trim();
    const targetModelId = ref.modelId.trim();
    if (!targetSessionId || !targetProvider || !targetModelId) {
      throw new Error("switchSessionModel requires non-empty sessionId, provider, and modelId.");
    }

    if (ref.signal?.aborted) {
      throw createAbortError(ref.signal);
    }

    const timeoutMs = Math.max(1, ref.timeoutMs ?? 30_000);
    const deadline = Date.now() + timeoutMs;
    const postRemaining = Math.max(1, deadline - Date.now());
    const postSignal = combineAbortSignals([ref.signal, AbortSignal.timeout(postRemaining)]);

    const res = await fetch(
      `${this.baseUrl}/api/sessions/${encodeURIComponent(targetSessionId)}/switch-model`,
      {
        method: "POST",
        headers: this.headers({ "content-type": "application/json" }),
        body: JSON.stringify({
          provider: targetProvider,
          modelId: targetModelId,
          whenIdle: ref.whenIdle ?? true,
        }),
        ...(postSignal ? { signal: postSignal } : {}),
      },
    );

    const rawText = await res.text().catch(() => "");
    let parsed: any = null;
    if (rawText) {
      try {
        parsed = JSON.parse(rawText);
      } catch {
        parsed = null;
      }
    }

    if (res.status === 200) {
      const sess = parsed?.session ?? parsed;
      const nextSessionId =
        typeof sess?.sessionId === "string" && sess.sessionId.trim()
          ? sess.sessionId.trim()
          : targetSessionId;
      const nextProvider =
        typeof sess?.provider === "string" && sess.provider.trim()
          ? sess.provider.trim()
          : targetProvider;
      const nextModelId =
        typeof sess?.modelId === "string" && sess.modelId.trim()
          ? sess.modelId.trim()
          : targetModelId;
      return {
        sessionId: nextSessionId,
        provider: nextProvider,
        modelId: nextModelId,
        switched: true,
        ...(typeof sess?.status === "string" ? { status: sess.status } : {}),
      };
    }

    if (res.status === 202) {
      const pollSessionId =
        typeof parsed?.sessionId === "string" && parsed.sessionId.trim()
          ? parsed.sessionId.trim()
          : targetSessionId;
      while (Date.now() < deadline) {
        const sleepMs = Math.min(100, Math.max(1, deadline - Date.now()));
        await sleepWithSignal(sleepMs, ref.signal);
        const remainingMs = deadline - Date.now();
        if (remainingMs <= 0) break;
        const pollSignal = combineAbortSignals([ref.signal, AbortSignal.timeout(remainingMs)]);
        const check = await this.requestJson<{
          session?: { sessionId?: string; provider?: string; modelId?: string; status?: string };
          sessionId?: string;
          provider?: string;
          modelId?: string;
          status?: string;
        }>("GET", `/api/sessions/${encodeURIComponent(pollSessionId)}`, undefined, pollSignal);
        const sess = check?.session ?? check;
        if (
          sess?.provider === targetProvider &&
          sess?.modelId === targetModelId &&
          sess?.status !== "compacting"
        ) {
          const nextSessionId =
            typeof sess?.sessionId === "string" && sess.sessionId.trim()
              ? sess.sessionId.trim()
              : pollSessionId;
          return {
            sessionId: nextSessionId,
            provider: targetProvider,
            modelId: targetModelId,
            switched: true,
            ...(typeof sess?.status === "string" ? { status: sess.status } : {}),
          };
        }
      }
      if (ref.signal?.aborted) {
        throw createAbortError(ref.signal);
      }
      throw new Error(
        `Timed out waiting for session ${pollSessionId} to switch model to ${targetProvider}/${targetModelId}`,
      );
    }

    const rawCode = parsed?.code ?? parsed?.errorCode ?? parsed?.error_code;
    const code = typeof rawCode === "string" && rawCode.trim() ? rawCode.trim() : undefined;

    if (res.status === 409) {
      if (code === "same_model") {
        const nextSessionId =
          typeof parsed?.session?.sessionId === "string" && parsed.session.sessionId.trim()
            ? parsed.session.sessionId.trim()
            : targetSessionId;
        return {
          sessionId: nextSessionId,
          provider: targetProvider,
          modelId: targetModelId,
          switched: false,
          ...(typeof parsed?.session?.status === "string" ? { status: parsed.session.status } : {}),
        };
      }
      throw new PenguinServerHttpError(
        409,
        `Model switch rejected (${code || "conflict"}): ${parsed?.error || parsed?.message || rawText || "conflict"}`,
        { code, bodyText: rawText },
      );
    }

    throw new PenguinServerHttpError(
      res.status,
      `HTTP ${res.status} on POST /api/sessions/${encodeURIComponent(targetSessionId)}/switch-model: ${rawText}`,
      { code, bodyText: rawText },
    );
  }

  /**
   * Sends a turn into a persistent Penguin Agent Session (reusing `options.sessionId` across turns,
   * creating a new one if missing or 404, and NEVER deleting it on completion).
   *
   * Enables real Agent tool execution (such as `ema world post` CLI and background timers)
   * with KV cache continuity and Penguin native Traces.
   */
  async runInPersistentSession(
    prompt: string,
    options: PersistentSessionOptions = {},
  ): Promise<PersistentSessionResponse> {
    const startedAt = Date.now();
    const projectId = options.projectId || this.defaultProjectId;
    const agentId = options.agentId || "ema_minimal";
    const workspace = options.workspace || this.defaultWorkspace;
    const timeoutMs = options.timeoutMs ?? 180_000;
    const approvalMode = options.approvalMode ?? "allow-all";

    const abortController = new AbortController();
    const timer = setTimeout(
      () =>
        abortController.abort(
          Object.assign(new Error(`Persistent session timed out after ${timeoutMs}ms`), {
            name: "AbortError",
          }),
        ),
      timeoutMs,
    );

    let sessionId = options.sessionId?.trim() || "";
    let createdNewSession = false;
    let effectiveProvider = options.provider?.trim() || undefined;
    let effectiveModelId = options.modelId?.trim() || undefined;

    const texts: string[] = [];
    const thinkings: string[] = [];
    const toolCalls: ObservedToolCall[] = [];
    const blockedToolCalls: ObservedToolCall[] = [];
    const toolCallsById = new Map<string, ObservedToolCall>();
    let toolCallsCount = 0;
    let promptTokens = 0;
    let cachedTokens = 0;
    let thoughtsTokens = 0;
    let responseTokens = 0;
    let totalTokens = 0;
    let costUsd = 0;

    const parseToolArgs = (rawArgs: unknown): Record<string, unknown> => {
      if (rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs)) {
        return rawArgs as Record<string, unknown>;
      }
      if (typeof rawArgs === "string" && rawArgs.trim()) {
        try {
          const parsed = JSON.parse(rawArgs);
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            return parsed as Record<string, unknown>;
          }
        } catch {
          // ignore malformed JSON
        }
      }
      return {};
    };

    try {
      if (sessionId) {
        let existing: {
          session?: { sessionId?: string; provider?: string; modelId?: string; status?: string };
        } | null = null;
        try {
          existing = await this.requestJson<{
            session?: { sessionId?: string; provider?: string; modelId?: string; status?: string };
          }>(
            "GET",
            `/api/sessions/${encodeURIComponent(sessionId)}`,
            undefined,
            abortController.signal,
          );
        } catch (err) {
          if (err instanceof PenguinServerHttpError && err.status === 404) {
            sessionId = "";
          } else {
            throw err;
          }
        }

        if (sessionId && existing?.session) {
          if (typeof existing.session.sessionId === "string" && existing.session.sessionId.trim()) {
            sessionId = existing.session.sessionId.trim();
          }
          const existingProvider =
            typeof existing.session.provider === "string" ? existing.session.provider.trim() : "";
          const existingModelId =
            typeof existing.session.modelId === "string" ? existing.session.modelId.trim() : "";

          if (effectiveProvider && effectiveModelId) {
            if (
              (existingProvider || existingModelId) &&
              (existingProvider !== effectiveProvider || existingModelId !== effectiveModelId)
            ) {
              try {
                const switched = await this.switchSessionModel(sessionId, {
                  provider: effectiveProvider,
                  modelId: effectiveModelId,
                  whenIdle: true,
                  timeoutMs: Math.max(1, timeoutMs - (Date.now() - startedAt)),
                  signal: abortController.signal,
                });
                sessionId = switched.sessionId || sessionId;
                effectiveProvider = switched.provider;
                effectiveModelId = switched.modelId;
              } catch (err) {
                if (err instanceof PenguinServerHttpError && err.status === 404) {
                  sessionId = "";
                } else {
                  throw err;
                }
              }
            }
          } else {
            if (existingProvider) effectiveProvider = existingProvider;
            if (existingModelId) effectiveModelId = existingModelId;
          }
        }
      }

      if (!sessionId) {
        const createBody: Record<string, unknown> = {
          workspace,
          approvalMode,
          source: "cli",
          client: "cli",
        };
        if (options.title) {
          createBody.title = options.title;
        }
        if (options.provider && options.modelId) {
          createBody.provider = options.provider;
          createBody.modelId = options.modelId;
        }
        const created = await this.requestJson<{
          session: { sessionId: string; provider?: string; modelId?: string };
        }>(
          "POST",
          `/api/projects/${encodeURIComponent(projectId)}/agents/${encodeURIComponent(agentId)}/sessions`,
          createBody,
          abortController.signal,
        );
        sessionId = created.session.sessionId;
        if (typeof created.session.provider === "string" && created.session.provider.trim()) {
          effectiveProvider = created.session.provider.trim();
        }
        if (typeof created.session.modelId === "string" && created.session.modelId.trim()) {
          effectiveModelId = created.session.modelId.trim();
        }
        createdNewSession = true;
      }

      const patchBody: Record<string, unknown> = {};
      if (createdNewSession && options.thinkingLevel) {
        patchBody.thinkingLevel = options.thinkingLevel;
      }
      if (options.onApprovalRequest || approvalMode !== "allow-all") {
        patchBody.approvalMode = approvalMode;
      }
      if (Object.keys(patchBody).length > 0) {
        await this.requestJson(
          "PATCH",
          `/api/sessions/${encodeURIComponent(sessionId)}`,
          patchBody,
          abortController.signal,
        ).catch(() => {});
      }

      const sseRes = await fetch(
        `${this.baseUrl}/api/sessions/${encodeURIComponent(sessionId)}/stream`,
        {
          headers: this.headers({ accept: "text/event-stream" }),
          signal: abortController.signal,
        },
      );
      if (!sseRes.ok || !sseRes.body) {
        throw new Error(`Failed to open SSE stream for ${sessionId}: HTTP ${sseRes.status}`);
      }

      const iterator = parseSseStream(sseRes.body, abortController.signal);

      for (;;) {
        const { done, value } = await iterator.next();
        if (done || !value) throw new Error("SSE stream closed before ready");
        if (value.event === "server_event") {
          const ev = JSON.parse(value.data);
          if (ev.type === "task_state") break;
        }
      }

      const taskInput: Array<
        { type: "text"; text: string } | { type: "image_url"; imageUrl: string }
      > = [{ type: "text", text: prompt }];
      if (options.images && options.images.length > 0) {
        for (const imageUrl of options.images) {
          if (typeof imageUrl === "string" && imageUrl.trim()) {
            taskInput.push({ type: "image_url", imageUrl: imageUrl.trim() });
          }
        }
      }

      await this.requestJson(
        "POST",
        `/api/sessions/${encodeURIComponent(sessionId)}/tasks`,
        {
          input: taskInput,
        },
        abortController.signal,
      );

      let sawRunningAfterSubmit = false;
      for (;;) {
        if (abortController.signal.aborted) {
          throw createAbortError(abortController.signal);
        }
        const { done, value: frame } = await iterator.next();
        if (abortController.signal.aborted) {
          throw createAbortError(abortController.signal);
        }
        if (done || !frame) break;

        if (frame.event === "server_event") {
          const ev = JSON.parse(frame.data);
          if (ev.type === "task_state") {
            if (ev.state === "running") {
              sawRunningAfterSubmit = true;
            } else if (ev.state === "idle" && (sawRunningAfterSubmit || texts.length > 0 || toolCallsCount > 0)) {
              break;
            }
          }
          if (ev.type === "approval_request" && ev.toolCall?.payload?.tool_call_id) {
            const payload = ev.toolCall.payload;
            const toolCallId = String(payload.tool_call_id);
            const toolName = String(payload.name || payload.tool_name || "");
            const argsObj = parseToolArgs(payload.arguments);
            const command =
              typeof argsObj.command === "string"
                ? argsObj.command
                : typeof argsObj.cmd === "string"
                  ? argsObj.cmd
                  : undefined;

            let decision: "allow" | "deny" = approvalMode === "allow-all" ? "allow" : "deny";
            let deniedReason: string | undefined;
            if (options.onApprovalRequest) {
              const hookRes = await options.onApprovalRequest({
                toolCallId,
                toolName,
                command,
                arguments: argsObj,
                raw: ev.toolCall,
              });
              if (typeof hookRes === "string") {
                decision = hookRes;
              } else {
                decision = hookRes.decision;
                deniedReason = hookRes.reason;
              }
            }

            const existing = toolCallsById.get(toolCallId);
            if (existing) {
              existing.decision = decision;
              if (deniedReason) existing.deniedReason = deniedReason;
              if (decision === "deny") blockedToolCalls.push(existing);
            } else {
              const rec: ObservedToolCall = {
                toolCallId,
                toolName,
                command,
                arguments: argsObj,
                decision,
                ...(deniedReason ? { deniedReason } : {}),
              };
              toolCallsById.set(toolCallId, rec);
              if (decision === "deny") blockedToolCalls.push(rec);
            }

            await this.requestJson(
              "POST",
              `/api/sessions/${encodeURIComponent(sessionId)}/approvals/${encodeURIComponent(toolCallId)}`,
              { decision },
              abortController.signal,
            ).catch(() => {});
          }
          continue;
        }

        if (frame.event !== undefined) continue;

        try {
          const msg = JSON.parse(frame.data);
          const p = msg?.payload;
          if (!p) continue;

          if ((msg.origin?.length ?? 0) === 0) {
            if (p.type === "text" && p.role !== "user" && typeof p.text === "string") {
              texts.push(p.text);
            } else if (p.type === "thinking" && typeof p.thinking === "string") {
              thinkings.push(p.thinking);
            } else if (p.type === "tool_call") {
              toolCallsCount += 1;
              const toolCallId =
                typeof p.tool_call_id === "string" ? p.tool_call_id : undefined;
              const toolName = String(p.name || p.tool_name || "");
              const argsObj = parseToolArgs(p.arguments);
              const command =
                typeof argsObj.command === "string"
                  ? argsObj.command
                  : typeof argsObj.cmd === "string"
                    ? argsObj.cmd
                    : undefined;
              const existing = toolCallId ? toolCallsById.get(toolCallId) : undefined;
              const record: ObservedToolCall = existing
                ? {
                    ...existing,
                    toolName: existing.toolName || toolName,
                    command: existing.command ?? command,
                    arguments:
                      Object.keys(existing.arguments).length > 0 ? existing.arguments : argsObj,
                  }
                : {
                    ...(toolCallId ? { toolCallId } : {}),
                    toolName,
                    ...(command !== undefined ? { command } : {}),
                    arguments: argsObj,
                  };
              if (toolCallId) toolCallsById.set(toolCallId, record);
              toolCalls.push(record);
              options.onToolCall?.(record);
            } else if (p.type === "token_usage") {
              const req = p.request || p.last_request || p.usage || p;
              promptTokens += Number(
                req.cache_write ?? req.prompt_tokens ?? req.input_tokens ?? req.input ?? 0,
              );
              cachedTokens += Number(
                req.cache_read ?? req.cached_tokens ?? req.cache_read_tokens ?? req.cached ?? 0,
              );
              thoughtsTokens += Number(
                req.thoughts_tokens ?? req.reasoning_tokens ?? req.thinking ?? 0,
              );
              responseTokens += Number(
                req.output ?? req.response_tokens ?? req.output_tokens ?? 0,
              );
              totalTokens += Number(req.total ?? req.total_tokens ?? 0);
            } else if (p.type === "request_end" && p.status && p.status === "fatal") {
              throw new Error(
                `Model request failed (${p.status}): ${p.error_message || p.error_code || "unknown error"}`,
              );
            }
          }
        } catch (err) {
          if (err instanceof Error && err.message.startsWith("Model request failed")) {
            throw err;
          }
        }
      }
      if (abortController.signal.aborted) {
        throw createAbortError(abortController.signal);
      }
    } finally {
      clearTimeout(timer);
      abortController.abort();
    }

    const latencyMs = Date.now() - startedAt;
    if (totalTokens === 0 && (promptTokens > 0 || cachedTokens > 0 || responseTokens > 0)) {
      totalTokens = promptTokens + cachedTokens + thoughtsTokens + responseTokens;
    }
    costUsd = estimateCostUsd(
      effectiveModelId || options.modelId,
      cachedTokens,
      promptTokens,
      responseTokens,
    );

    return {
      text: texts.join("\n").trim(),
      thinking: thinkings.join("\n").trim(),
      sessionId,
      ...(effectiveProvider ? { provider: effectiveProvider } : {}),
      ...(effectiveModelId ? { modelId: effectiveModelId } : {}),
      toolCallsCount,
      createdNewSession,
      toolCalls,
      blockedToolCalls,
      metrics: {
        latencyMs,
        promptTokens,
        cachedTokens,
        thoughtsTokens,
        responseTokens,
        totalTokens,
        costUsd,
      },
    };
  }
}

/**
 * Extracts spoken outbound messages from an `exec_command` tool call invoking `ema world post`.
 */
function extractEmaWorldPostMessageFromToolCall(payload: any): string | null {
  if (!payload || payload.type !== "tool_call") return null;
  const toolName = String(payload.name || payload.tool_name || "");
  if (toolName && toolName !== "exec_command") return null;
  let argsObj: Record<string, unknown> | null = null;
  if (typeof payload.arguments === "string") {
    try {
      argsObj = JSON.parse(payload.arguments) as Record<string, unknown>;
    } catch {
      argsObj = null;
    }
  } else if (payload.arguments && typeof payload.arguments === "object") {
    argsObj = payload.arguments as Record<string, unknown>;
  }
  const cmd = String(argsObj?.command || argsObj?.cmd || "");
  if (!cmd.includes("ema world post")) return null;

  // Match --message "..." / --message '...' / -m "..." / -m '...'
  const flagDouble = cmd.match(/(?:--message|--text|-m)\s+"((?:\\.|[^"\\])*)"/);
  if (flagDouble) {
    return flagDouble[1].replace(/\\"/g, '"').replace(/\\\\/g, "\\").trim() || null;
  }
  const flagSingle = cmd.match(/(?:--message|--text|-m)\s+'([^']*)'/);
  if (flagSingle) {
    return flagSingle[1].trim() || null;
  }
  // Match inline JSON body containing "message" or "content"
  const jsonMatch = cmd.match(/\{[\s\S]*"(?:message|content)"\s*:\s*"((?:\\.|[^"\\])*)"[\s\S]*\}/);
  if (jsonMatch) {
    return jsonMatch[1].replace(/\\"/g, '"').replace(/\\\\/g, "\\").trim() || null;
  }
  return null;
}

function scanTraceShardForForkPosition(
  traceJsonlContent: string,
  initialInCompaction = false,
): { lastAssistantOrdinal: number | null; inCompactionAtEnd: boolean } {
  const lines = traceJsonlContent
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  let inCompaction = initialInCompaction;
  let validOrdinal = 0;
  let lastValidAssistantOrdinal: number | null = null;

  for (const line of lines) {
    let parsed: any;
    try {
      parsed = JSON.parse(line);
    } catch {
      continue;
    }
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      continue;
    }
    const currentOrdinal = validOrdinal;
    validOrdinal += 1;

    if (parsed.type === "event_msg") {
      if (parsed.payload?.type === "compaction_begin") {
        inCompaction = true;
      } else if (parsed.payload?.type === "compaction_end") {
        inCompaction = false;
      }
      continue;
    }
    if (inCompaction) continue;
    if ((parsed.origin?.length ?? 0) > 0) continue;

    const p = parsed.payload;
    if (
      parsed.type === "model_msg" &&
      p?.type === "text" &&
      p?.role === "assistant" &&
      typeof p?.text === "string" &&
      p.text.trim() !== ""
    ) {
      lastValidAssistantOrdinal = currentOrdinal;
    }
  }

  return { lastAssistantOrdinal: lastValidAssistantOrdinal, inCompactionAtEnd: inCompaction };
}

/**
 * Finds the 0-based JSONL record ordinal of the latest completed root-assistant text reply
 * outside any compaction span, matching Penguin Server's `forkSessionTrace` validation.
 */
export function findLatestAssistantForkPositionInTrace(traceJsonlContent: string): number | null {
  return scanTraceShardForForkPosition(traceJsonlContent, false).lastAssistantOrdinal;
}

/**
 * Estimates the uncompacted active context token count in a Penguin session trace `.jsonl`
 * since the most recent `compaction_end` event (heuristic ~3 chars/token for mixed CJK/ASCII).
 */
export function estimateActiveContextTokensFromTrace(traceJsonlContent: string): number {
  const lines = traceJsonlContent
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  let lastCompactionEndIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].includes('"compaction_end"')) {
      lastCompactionEndIdx = i;
    }
  }
  let chars = 0;
  for (let i = lastCompactionEndIdx + 1; i < lines.length; i++) {
    chars += lines[i].length;
  }
  return Math.ceil(chars / 3);
}

/**
 * Parses a Penguin session trace `.jsonl` file (or array of trace records) into committed
 * `LiveConversationTurn[]` tuples `<Input_t, latentOS_t, Action_t>`.
 *
 * Concurrency-safe for parallel Route Sessions: any trailing in-flight user turn that does not
 * yet have a committed assistant text reply or `ema world post` tool call is ignored until it lands.
 */
export function parseSessionTraceTurns(
  traceJsonlContent: string,
  options?: {
    sessionId?: string;
    defaultSender?: string;
    defaultChannel?: string;
  },
): LiveConversationTurn[] {
  const sessionTag = (options?.sessionId || "session").slice(-8);
  const defaultSender = options?.defaultSender || "Owner";
  const defaultChannel = options?.defaultChannel || "direct";

  const lines = traceJsonlContent
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const turns: LiveConversationTurn[] = [];
  let pendingUser: {
    timestamp: string;
    rawText: string;
    toolOutputs: string[];
    worldPostMessages: string[];
    thinkingChunks: string[];
    textChunks: string[];
  } | null = null;

  const flushPending = () => {
    if (
      !pendingUser ||
      (pendingUser.textChunks.length === 0 && pendingUser.worldPostMessages.length === 0)
    ) {
      return;
    }

    const rawUserText = pendingUser.rawText.trim();
    const rawAssistantPreview = pendingUser.textChunks.join("\n").trim();
    // Skip Penguin internal compaction summary prompts & context_summary headers
    if (
      rawUserText.startsWith("[context_summary]") ||
      rawUserText.startsWith("Summarize the task transcript above") ||
      rawAssistantPreview.startsWith("[summary]")
    ) {
      pendingUser = null;
      return;
    }

    let sender = defaultSender;
    let channel = defaultChannel;
    let inputText = rawUserText;

    // Detect QQ Runner wrapper format: [来自 QQ 群 "..." (2000000001) 中 @你的消息]:
    const qqMatch = rawUserText.match(
      /^\[来自\s*QQ\s*群\s*"([^"]*)"\s*\((\d+)\)[^\]]*\]:\s*\n发送人:\s*([^\n]+)\n消息内容:\s*([\s\S]*?)(?:\n\n请以伴侣身份[\s\S]*)?$/,
    );
    if (qqMatch) {
      channel = `qq:group:${qqMatch[2]}`;
      sender = qqMatch[3].trim();
      inputText = `[QQ群「${qqMatch[1]}」- ${sender}]: ${qqMatch[4].trim()}`;
    } else {
      // Detect Web / Channel XML wrapper if present
      const chMatch = rawUserText.match(/<Channel>([^<]+)<\/Channel>/i);
      if (chMatch) {
        channel = chMatch[1].trim();
      }
      const nameMatch = rawUserText.match(/<Name>([^<]+)<\/Name>/i);
      if (nameMatch) {
        sender = nameMatch[1].trim();
      }
      const msgMatches = [...rawUserText.matchAll(/<Message[^>]*>([\s\S]*?)<\/Message>/gi)];
      if (msgMatches.length > 0) {
        inputText = msgMatches
          .map((m) =>
            m[1]
              .replace(/<Attachment[^>]*kind=["'](image|sticker)["'][^>]*\/?>/gi, "[图片]")
              .replace(/<Attachment[^>]*\/?>/gi, "[附件]")
              .replace(/\s+/g, " ")
              .trim(),
          )
          .filter(Boolean)
          .join(" / ");
      } else if (rawUserText.includes("[RFC-0002 Channel Event]") && pendingUser.toolOutputs.length > 0) {
        inputText = `[频道消息事件 (${channel})]: ${pendingUser.toolOutputs.join(" ").slice(0, 360)}`;
      }
    }

    const rawAssistantText = pendingUser.textChunks.join("\n").trim();
    const osTagMatch = rawAssistantText.match(/<OS>([\s\S]*?)<\/OS>/i);
    const actionTagMatch = rawAssistantText.match(/<Action>([\s\S]*?)<\/Action>/i);

    let latentOS = "";
    let actionText = rawAssistantText;

    if (pendingUser.worldPostMessages.length > 0) {
      actionText = pendingUser.worldPostMessages.join("\n");
      if (osTagMatch) {
        latentOS = osTagMatch[1].trim();
      } else if (pendingUser.thinkingChunks.length > 0) {
        latentOS = pendingUser.thinkingChunks
          .join(" ")
          .replace(/\*\*[^*]+\*\*/g, "")
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 260);
      } else {
        latentOS = "（在心里掂量好语气，直接通过外部世界发了消息过去）";
      }
    } else if (osTagMatch && actionTagMatch) {
      latentOS = osTagMatch[1].trim();
      actionText = actionTagMatch[1].trim();
    } else {
      actionText = rawAssistantText
        .replace(/<OS>[\s\S]*?<\/OS>/gi, "")
        .replace(/<\/?Action>/gi, "")
        .trim();
      if (osTagMatch) {
        latentOS = osTagMatch[1].trim();
      } else if (pendingUser.thinkingChunks.length > 0) {
        latentOS = pendingUser.thinkingChunks
          .join(" ")
          .replace(/\*\*[^*]+\*\*/g, "")
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 260);
      } else {
        latentOS = "（静静倾听着对方的话语，在心里温和地整理回应的思绪）";
      }
    }

    const turnIndex = turns.length + 1;
    turns.push({
      turnIndex,
      turnId: `${sessionTag}#turn-${String(turnIndex).padStart(3, "0")}`,
      timestamp: pendingUser.timestamp || new Date().toISOString(),
      sender,
      channel,
      inputText,
      latentOS,
      actionText,
    });

    pendingUser = null;
  };

  let inCompactionSpan = false;

  for (const line of lines) {
    let parsed: any;
    try {
      parsed = JSON.parse(line);
    } catch {
      continue;
    }
    if (parsed?.type === "event_msg") {
      if (parsed.payload?.type === "compaction_begin") {
        flushPending();
        inCompactionSpan = true;
      } else if (parsed.payload?.type === "compaction_end") {
        pendingUser = null;
        inCompactionSpan = false;
      }
      continue;
    }
    if (inCompactionSpan) continue;
    if (parsed?.type !== "model_msg" || !parsed?.payload) continue;
    const p = parsed.payload;

    if (p.type === "text" && p.role === "user" && typeof p.text === "string") {
      flushPending();
      pendingUser = {
        timestamp: parsed.timestamp || new Date().toISOString(),
        rawText: p.text,
        toolOutputs: [],
        worldPostMessages: [],
        thinkingChunks: [],
        textChunks: [],
      };
    } else if (pendingUser && p.type === "tool_call") {
      const posted = extractEmaWorldPostMessageFromToolCall(p);
      if (posted) {
        pendingUser.worldPostMessages.push(posted);
      }
    } else if (pendingUser && p.type === "tool_call_output" && typeof p.output === "string") {
      pendingUser.toolOutputs.push(p.output.replace(/\s+/g, " ").trim());
    } else if (pendingUser && p.role === "assistant") {
      if (p.type === "thinking" && typeof p.thinking === "string") {
        pendingUser.thinkingChunks.push(p.thinking);
      } else if (p.type === "text" && typeof p.text === "string") {
        pendingUser.textChunks.push(p.text);
      }
    }
  }

  flushPending();
  return turns;
}

export function emptyMetrics(): LlmCallMetrics {
  return {
    latencyMs: 0,
    promptTokens: 0,
    cachedTokens: 0,
    thoughtsTokens: 0,
    responseTokens: 0,
    totalTokens: 0,
    costUsd: 0,
  };
}

export function sumMetrics(list: LlmCallMetrics[]): LlmCallMetrics {
  return list.reduce(
    (acc, m) => ({
      latencyMs: acc.latencyMs + m.latencyMs,
      promptTokens: acc.promptTokens + m.promptTokens,
      cachedTokens: acc.cachedTokens + m.cachedTokens,
      thoughtsTokens: acc.thoughtsTokens + m.thoughtsTokens,
      responseTokens: acc.responseTokens + m.responseTokens,
      totalTokens: acc.totalTokens + m.totalTokens,
      costUsd: Number((acc.costUsd + m.costUsd).toFixed(6)),
    }),
    emptyMetrics(),
  );
}
