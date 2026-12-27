/**
 * @prism-shadow/ema - Penguin Server HTTP/SSE Session Client & Route Session Reader (RFC-0003 ~ RFC-0007)
 *
 * 1. Talks directly to the PenguinHarness server (`PENGUIN_API_URL` + `PENGUIN_API_TOKEN`)
 *    over `/api/sessions` (supporting `fork`, `compact`, `approvalMode`, `provider`/`modelId`,
 *    and exact `token_usage` telemetry capture with guaranteed ephemeral session cleanup).
 * 2. Inspects live Actor Route Sessions (`resolveRouteSession`, `readRouteSessionTurns`)
 *    non-destructively so `compact` (RFC-0006) and `dreaming` (RFC-0007) run in parallel.
 * 3. Delegates trace parsing & token estimation (`@prismshadow/penguin-core/context-limits`)
 *    to `./trace-parser.js` and project-config pricing to `./pricing.js`.
 */

import fs from "node:fs";
import path from "node:path";
import { aborted } from "node:util";
import { loadEmaGlobalConfig } from "../config.js";
import type { LiveConversationTurn } from "./types.js";
import { estimateCostUsd } from "./pricing.js";
import { collectReply } from "./turn-evidence.js";
import { parseSessionTraceTurns, scanTraceShardForForkPosition } from "./trace-parser.js";
import {
  parseSseStream,
  watchTurn,
  parseToolArgs,
  type ForkSessionOptions,
  type ForkSessionResult,
  type ForkTracePosition,
  type LlmCallOptions,
  type LlmCallResponse,
  type ObservedToolCall,
  type PersistentSessionOptions,
  type PersistentSessionResponse,
  type RouteSessionMetadata,
} from "./sse-stream.js";

export {
  emptyMetrics,
  estimateCostUsd,
  resolveModelPricing,
  sumMetrics,
  type ModelPricingRates,
} from "./pricing.js";
export {
  estimateActiveContextTokensFromTrace,
  findLatestAssistantForkPositionInTrace,
  parseSessionTraceTurns,
  scanTraceShardForForkPosition,
} from "./trace-parser.js";
export type {
  ApprovalDecisionResult,
  ApprovalToolCallInfo,
  ForkSessionOptions,
  ForkSessionResult,
  ForkTracePosition,
  LlmCallOptions,
  LlmCallResponse,
  ObservedToolCall,
  PersistentSessionOptions,
  PersistentSessionResponse,
  RouteSessionMetadata,
} from "./sse-stream.js";

type SessionPrompt = string | ((sessionId: string) => Promise<string>);

interface StreamTurnOptions extends PersistentSessionOptions {
  patchBeforeStream?: Record<string, unknown>;
  swallowPatchError?: boolean;
  startedAt?: number;
  deleteAfter?: boolean;
  createdNewSession?: boolean;
  requireRunningOrOutputBeforeIdle?: boolean;
  defaultApprovalDecision?: "allow" | "deny";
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
    timeoutMs = 30_000,
  ): Promise<T> {
    const reqSignal = signal
      ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)])
      : AbortSignal.timeout(timeoutMs);
    const res = await fetch(`${this.baseUrl}${apiPath}`, {
      method,
      headers: this.headers(body !== undefined ? { "content-type": "application/json" } : {}),
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      signal: reqSignal,
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(`HTTP ${res.status} on ${method} ${apiPath}: ${errText}`);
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
            const m = f.match(/(session-\d{4}-\d{2}-\d{2}-\d{2}-\d{2}-\d{2}-[a-zA-Z0-9]+)/);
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
   * on an idle Route Session so `openNextContext` re-reads the updated `AGENTS.md`.
   */
  async triggerRouteSessionContextRefresh(
    sessionIdOrSuffix: string,
    agentId: string,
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
        if (st === "idle") return true;
      } catch {
        break;
      }
    }
    return false;
  }

  /** Share session resolution and shard order, not two full scans of each trace. */
  private async routeShards(
    agentId: string,
    sessionIdOrSuffix: string,
    options?: { projectId?: string; tracePathOverride?: string },
  ) {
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

    const shards = tracePaths.filter((p) => p && fs.existsSync(p))
      .map((p) => {
        const m = path.basename(p).match(/_(\d+)\.jsonl$/i);
        const fileIndex = m ? Number.parseInt(m[1], 10) : null;
        return { path: p, fileIndex };
      })
      .sort((a, b) => {
        if (a.fileIndex !== null && b.fileIndex !== null) return a.fileIndex - b.fileIndex;
        return a.path.localeCompare(b.path);
      });

    return { sessionId: resolvedSessionId, shards };
  }

  /** Read committed turns without resolving a replay position. */
  async readRouteSessionTurns(
    agentId: string,
    sessionIdOrSuffix: string,
    options?: {
      projectId?: string;
      defaultSender?: string;
      defaultChannel?: string;
      tracePathOverride?: string;
    },
  ): Promise<{ sessionId: string; turns: LiveConversationTurn[]; tracePaths: string[] }> {
    const { sessionId, shards } = await this.routeShards(agentId, sessionIdOrSuffix, options);
    const tracePaths = shards.map((s) => s.path);
    const turns = parseSessionTraceTurns(tracePaths.map((p) => fs.readFileSync(p, "utf8")).join("\n"), {
      sessionId,
      defaultSender: options?.defaultSender,
      defaultChannel: options?.defaultChannel,
    });
    return { sessionId, turns, tracePaths };
  }

  /** Locate a multi-turn replay anchor, carrying compaction state across shards. */
  async findLatestForkPosition(
    agentId: string,
    sessionIdOrSuffix: string,
    projectId = this.defaultProjectId,
  ): Promise<{ sessionId: string; position: ForkTracePosition } | null> {
    const { sessionId, shards } = await this.routeShards(agentId, sessionIdOrSuffix, { projectId });
    let inCompaction = false;
    let forkPosition: ForkTracePosition | null = null;
    for (const shard of shards) {
      const scanned = scanTraceShardForForkPosition(fs.readFileSync(shard.path, "utf8"), inCompaction);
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

    return forkPosition ? { sessionId, position: forkPosition } : null;
  }

  /**
   * Creates a multi-turn native Penguin session fork (`POST /api/sessions/:id/fork`) without
   * auto-deleting it, locking its `approvalMode` (default `"always-ask"`) before returning.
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
    if (options.thinkingLevel) patchBody.thinkingLevel = options.thinkingLevel;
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
   * Executes a single prompt in an isolated ephemeral worker session with automatic retry
   * and guaranteed `DELETE /api/sessions/:id` cleanup.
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
    const res = await this.streamSessionTurn(created.session.sessionId, prompt, {
      ...options,
      patchBeforeStream: options.thinkingLevel
        ? { thinkingLevel: options.thinkingLevel }
        : undefined,
      startedAt,
      deleteAfter: true,
      defaultApprovalDecision: "deny",
    });
    return {
      text: res.text,
      thinking: res.thinking,
      sessionId: res.sessionId,
      metrics: res.metrics,
    };
  }

  /**
   * Sends a turn into a persistent Penguin Agent Session (reusing `options.sessionId` across turns,
   * creating a new one if missing or 404, and NEVER deleting it on completion).
   * A deferred prompt joins pending evidence after choosing the actual session.
   */
  async runInPersistentSession(
    prompt: SessionPrompt,
    options: PersistentSessionOptions & { resumedPrompt?: string } = {},
  ): Promise<PersistentSessionResponse> {
    const startedAt = Date.now();
    const projectId = options.projectId || this.defaultProjectId;
    const agentId = options.agentId || "ema_minimal";
    const workspace = options.workspace || this.defaultWorkspace;
    const approvalMode = options.onApprovalRequest ? "always-ask" : options.approvalMode;

    let sessionId = options.sessionId?.trim() || "";
    let createdNewSession = false;

    if (sessionId) {
      try {
        const { session } = await this.requestJson("GET", `/api/sessions/${encodeURIComponent(sessionId)}`,
          undefined, options.signal);
        if ((session?.agentId && options.agentId && session.agentId !== agentId) ||
            (session?.projectId && session.projectId !== projectId)) throw Error("invalid_binding");
        if (session?.status && session.status !== "idle") throw Error("Actor session busy");
        if ((options.modelId && session?.modelId && session.modelId !== options.modelId) ||
            (options.provider && session?.provider && session.provider !== options.provider)) throw Error("model_missing");
      } catch (err) {
        // A transient lookup failure is not evidence the actor has disappeared.
        if (!(err instanceof Error && err.message.startsWith("HTTP 404 on GET "))) throw err;
        sessionId = "";
      }
    }

    if (!sessionId) {
      const createBody: Record<string, unknown> = {
        workspace,
        ...(approvalMode && { approvalMode }),
        source: "cli",
        client: "cli",
      };
      if (options.title) createBody.title = options.title;
      if (options.provider && options.modelId) {
        createBody.provider = options.provider;
        createBody.modelId = options.modelId;
      }
      const created = await this.requestJson<{ session: { sessionId: string } }>(
        "POST",
        `/api/projects/${encodeURIComponent(projectId)}/agents/${encodeURIComponent(agentId)}/sessions`,
        createBody,
        options.signal,
      );
      sessionId = created.session.sessionId;
      createdNewSession = true;
    }

    const patchBody: Record<string, unknown> = {};
    if (createdNewSession && options.thinkingLevel) {
      patchBody.thinkingLevel = options.thinkingLevel;
    }
    if (approvalMode && !createdNewSession) patchBody.approvalMode = approvalMode;

    const body = typeof prompt === "string" && !createdNewSession && options.resumedPrompt ? options.resumedPrompt : prompt;
    const res = await this.streamSessionTurn(sessionId, body, {
      ...options,
      createdNewSession,
      patchBeforeStream: patchBody,
      swallowPatchError: !("approvalMode" in patchBody),
      startedAt,
      deleteAfter: false,
      requireRunningOrOutputBeforeIdle: true,
      // An ordinary task is an observer of approvals, not their approver.
      defaultApprovalDecision: approvalMode && (approvalMode === "allow-all" ? "allow" : "deny"),
    });
    return { ...res, createdNewSession };
  }

  /**
   * Unified SSE turn runner shared by ephemeral (`complete`) and
   * persistent (`runInPersistentSession`) Penguin sessions.
   */
  private async streamSessionTurn(
    sessionId: string,
    prompt: SessionPrompt,
    options: StreamTurnOptions,
  ): Promise<Omit<PersistentSessionResponse, "createdNewSession">> {
    const startedAt = options.startedAt ?? Date.now();
    const timeoutMs = options.timeoutMs ?? 180_000;

    const abortController = new AbortController();
    const abort = () => abortController.abort();
    options.signal?.addEventListener("abort", abort, { once: true });
    const actorWatch = options.deleteAfter === false && options.timeoutMs === undefined;
    const watchdog = watchTurn(abortController, timeoutMs, actorWatch ? async () => {
      const result = await this.requestJson("GET",
        `/api/sessions/${encodeURIComponent(sessionId)}`, undefined, abortController.signal);
      return result?.session ?? result;
    } : undefined);

    let reply = "";
    let compacting = false;
    let task: "running" | "tools" | "answered" | undefined;
    let failure: Error | undefined;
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

    let iterator: AsyncGenerator<{ id?: string; event?: string; data: string }> | null = null;
    let completedIdle = false;
    let unused = options.createdNewSession && typeof prompt === "function";
    try {
      options.signal?.throwIfAborted();
      if (options.patchBeforeStream && Object.keys(options.patchBeforeStream).length > 0) {
        const patchPromise = this.requestJson(
          "PATCH",
          `/api/sessions/${encodeURIComponent(sessionId)}`,
          options.patchBeforeStream,
          abortController.signal,
        );
        if (options.swallowPatchError) {
          await patchPromise.catch(() => {});
        } else {
          await patchPromise;
        }
      }

      // Establish fresh idle permission only after the prompt is ready.
      if (typeof prompt === "function") {
        const signal = abortController.signal;
        signal.throwIfAborted();
        const pending = prompt(sessionId);
        prompt = await Promise.race([pending, aborted(signal, pending).then(() => { throw signal.reason; })]);
        signal.throwIfAborted();
        // From here on the stream may report another task, or lose its state.
        unused = false;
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

      iterator = parseSseStream(sseRes.body, abortController.signal);
      for (;;) {
        const { done, value } = await iterator.next();
        if (done || !value) throw new Error("SSE stream closed before ready");
        if (value.event === "server_event") {
          const ev = JSON.parse(value.data);
          if (ev.type === "task_state") {
            if (ev.state !== "idle") throw Error("Actor session busy");
            break;
          }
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

      abortController.signal.throwIfAborted();
      options.beforeSubmit?.(sessionId);
      await this.requestJson(
        "POST",
        `/api/sessions/${encodeURIComponent(sessionId)}/tasks`,
        { input: taskInput },
        abortController.signal,
      );
      options.onSubmitted?.();

      watchdog.progress();
      let sawRunningAfterSubmit = false;
      for (;;) {
        const { done, value: frame } = await iterator.next();
        if (done || !frame) break;

        if (frame.event === "server_event") {
          const ev = JSON.parse(frame.data);
          if (ev.type === "task_state") {
            if (ev.state === "running") {
              if (!sawRunningAfterSubmit) watchdog.progress();
              sawRunningAfterSubmit = true;
            } else if (
              ev.state === "idle" &&
              (!options.requireRunningOrOutputBeforeIdle ||
                sawRunningAfterSubmit ||
                reply.length > 0 ||
                toolCallsCount > 0)
            ) {
              completedIdle = true;
              break;
            }
          }
          if (ev.type === "approval_request" && options.defaultApprovalDecision && ev.toolCall?.payload?.tool_call_id) {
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

            let decision: "allow" | "deny" = options.defaultApprovalDecision;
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
            if (
              p.type === "request_begin" || p.type === "request_end" ||
              p.type === "tool_call" || p.type === "tool_call_output" ||
              (p.type === "text" && p.role === "assistant" && p.text) ||
              (p.type === "thinking" && p.thinking)
            ) watchdog.progress();
            // Penguin also streams the context summary as a request. It costs
            // tokens but cannot replace a reply or finish an actor's tool round.
            if (p.type === "compaction_begin") compacting = true;
            if (p.type === "compaction_end") compacting = false;
            if (compacting && p.type !== "token_usage") continue;

            // A native Task ends after a completed, tool-free request, even
            // when it has no words. Older streams lack the Task brackets.
            if (p.type === "task_begin" || (task && p.type === "request_begin")) task = "running";
            if (task && p.type === "tool_call") task = "tools";
            if (task === "running" && p.type === "request_end" && p.status === "completed") task = "answered";
            if (task === "answered" && p.type === "task_end") task = undefined;
            // A tool can still be running after the model request failed.
            // Drain to idle; retry_in_ms (including zero) means a retry follows.
            if (p.type === "abort" ||
                (p.type === "request_end" && p.status !== "completed" && p.retry_in_ms === undefined)) {
              failure ??= new Error(`Model request failed (${p.status ?? "aborted"}): ${p.error_message || p.error_code || "unknown error"}`);
            }
            reply = collectReply(reply, p);
            if (p.type === "thinking" && typeof p.thinking === "string") {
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
            }
          }
        } catch (err) {
          if (!(err instanceof SyntaxError)) throw err;
        }
      }
      if (failure) throw failure;
      if (!completedIdle || task || compacting) {
        throw new Error(`SSE stream closed prematurely before task completed for session ${sessionId}`);
      }
    } catch (err) {
      options.signal?.throwIfAborted();
      if (abortController.signal.aborted) {
        const kind = actorWatch ? "no confirmed progress" : "deadline";
        throw new Error(`SSE stream timed out (${kind}, ${timeoutMs}ms); outcome unconfirmed for session ${sessionId}`);
      }
      throw err;
    } finally {
      options.signal?.removeEventListener("abort", abort);
      watchdog.stop();
      abortController.abort();
      if (iterator) {
        await iterator.return(undefined).catch(() => {});
      }
      if (options.deleteAfter || unused) {
        const deleted = await this.deleteSession(sessionId);
        if (!deleted) {
          console.warn(
            `[PenguinServerLLMClient] Failed to delete ${unused ? "unused" : "ephemeral"} session ${sessionId}`,
          );
        }
      }
    }

    const latencyMs = Date.now() - startedAt;
    if (totalTokens === 0 && (promptTokens > 0 || cachedTokens > 0 || responseTokens > 0)) {
      totalTokens = promptTokens + cachedTokens + thoughtsTokens + responseTokens;
    }
    const costUsd = estimateCostUsd(options.modelId, cachedTokens, promptTokens, responseTokens, {
      provider: options.provider,
    });

    return {
      text: reply.trim(),
      thinking: thinkings.join("\n").trim(),
      sessionId,
      toolCallsCount,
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
