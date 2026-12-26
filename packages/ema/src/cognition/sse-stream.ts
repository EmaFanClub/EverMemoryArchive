/**
 * @prism-shadow/ema - SSE Frame Parser & Penguin Session Client Types
 */

import type { LlmCallMetrics } from "./types.js";

export interface LlmCallOptions {
  agentId?: string;
  projectId?: string;
  provider?: string;
  modelId?: string;
  thinkingLevel?: "low" | "medium" | "high" | "xhigh" | "max";
  workspace?: string;
  /** Explicit absolute deadline. Persistent sessions otherwise use an inactivity watchdog. */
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

export interface RouteSessionMetadata {
  sessionId: string;
  agentId: string;
  projectId: string;
  status: string;
  title?: string;
  tracePath?: string;
  traceShardPaths?: string[];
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
  /** An inactive actor must not submit a queued turn. */
  signal?: AbortSignal;
  /** Reserve only when a session is ready and about to receive this task. */
  beforeSubmit?: (sessionId: string) => void;
  /** The host has accepted this task, not necessarily completed it. */
  onSubmitted?: () => void;
  /** Cumulative confirmed root posts, also delivered if the stream later fails. */
  onWorldPosts?: (posts: NonNullable<PersistentSessionResponse["worldPosts"]>) => void;
  /** Reuse an existing Penguin session ID if available; creates a new one if omitted or 404. */
  sessionId?: string;
  /** Only explicit owners (e.g. the test firewall) set policy. Otherwise Penguin owns it. */
  approvalMode?: "allow-all" | "deny-all" | "read-only" | "always-ask";
  /** Optional title shown when creating a new persistent session. */
  title?: string;
  /**
   * Optional programmatic approval hook (used when `approvalMode === "always-ask"`).
   * Inspects every tool call BEFORE execution so test/sandbox harnesses can enforce a hard firewall.
   */
  onApprovalRequest?: (
    info: ApprovalToolCallInfo,
  ) =>
    | "allow"
    | "deny"
    | ApprovalDecisionResult
    | Promise<"allow" | "deny" | ApprovalDecisionResult>;
  /** Optional observer called for every root-level tool_call emitted during the turn. */
  onToolCall?: (toolCall: ObservedToolCall) => void;
}

export interface PersistentSessionResponse extends LlmCallResponse {
  /** Number of tool_call events executed during this turn. */
  toolCallsCount: number;
  /** True if a brand-new Penguin session had to be created. */
  createdNewSession: boolean;
  /** Structured list of observed root-level tool calls during this turn. */
  toolCalls?: ObservedToolCall[];
  /** A post was attempted, even when the transport lost its receipt. */
  postAttempted?: boolean;
  /** Projected external speech, separate from commands and internal final text. */
  worldPosts?: import("./world-posts.js").WorldPost[];
  /** Subset of tool calls explicitly denied by `onApprovalRequest` / approval policy. */
  blockedToolCalls?: ObservedToolCall[];
}

export interface SseFrame {
  id?: string;
  event?: string;
  data: string;
}

/**
 * Explicit caller deadlines and ephemeral worker timeouts are absolute.
 * For an actor, 180s is an idle interval, not the entire multi-tool turn.
 * Only application progress renews it. A silent live host gets another interval
 * if its activity stamp advances; a frozen "running" flag cannot renew forever.
 */
export function watchTurn(
  controller: AbortController,
  timeoutMs: number,
  inspect?: () => Promise<{ status: string; lastActiveAt?: string }>,
) {
  let revision = 0;
  let lastStamp: string | undefined;
  let timer = setTimeout(expire, timeoutMs);
  function arm() {
    clearTimeout(timer);
    timer = setTimeout(expire, timeoutMs);
  }
  async function expire() {
    const observed = revision;
    if (inspect && observed > 0) {
      const state = await inspect().catch(() => null);
      if (controller.signal.aborted || revision !== observed) return;
      if (state && (state.status === "running" || state.status === "compacting")) {
        const stamp = state.lastActiveAt ?? "no-timestamp";
        if (stamp !== lastStamp) {
          lastStamp = stamp;
          arm();
          return;
        }
      }
    }
    controller.abort();
  }
  return {
    progress() {
      if (!inspect || controller.signal.aborted) return;
      revision++;
      lastStamp = undefined;
      arm();
    },
    stop() {
      revision++;
      clearTimeout(timer);
    },
  };
}

export async function* parseSseStream(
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
      if (signal?.aborted) return;
      const { done, value } = await reader.read();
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

export function parseToolArgs(rawArgs: unknown): Record<string, unknown> {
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
}
