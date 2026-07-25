import { EventEmitter } from "node:events";

import type { Message, UsageMetadata } from "../llm/schema";
import type { TokenUsageContext } from "../token_usage/base";
import type { Tool, ToolContext } from "../tools/base";
import type { EmaReply } from "../tools/ema_reply_tool";
import type { LifeActivityAttemptResult } from "../tools/life_activity_result_tool";

/** Event emitted when the agent finishes a run. */
export interface RunFinishedEvent {
  ok: boolean;
  msg: string;
  error?: Error;
  /** Evidence-bound draft returned by a structured life activity. Domain state is not committed here. */
  lifeActivityAttemptResult?: LifeActivityAttemptResult;
}

/* Emitted when the ema_reply tool is called successfully. */
export interface EmaReplyReceivedEvent {
  reply: EmaReply;
}

/* Emitted when the keep_silence tool is called successfully. */
export interface KeepSilenceReceivedEvent {
  think: string;
  stopFollowingGroup?: boolean;
}

export interface LlmUsageReceivedEvent {
  createdAt: number;
  model: string;
  usageContext: TokenUsageContext;
  usageMetadata: UsageMetadata;
}

/** Map of agent event names to their corresponding event data types. */
export interface AgentEventMap {
  runFinished: [RunFinishedEvent];
  emaReplyReceived: [EmaReplyReceivedEvent];
  keepSilenceReceived: [KeepSilenceReceivedEvent];
  llmUsageReceived: [LlmUsageReceivedEvent];
}

/** Union type of all agent event names. */
export type AgentEventName = keyof AgentEventMap;

/** Type mapping of agent event names to their corresponding event data types. */
export type AgentEvent<K extends AgentEventName> = AgentEventMap[K][0];

/** Union type of all agent event contents. */
export type AgentEventUnion = AgentEvent<AgentEventName>;

/** Constant mapping of agent event names for iteration */
export const AgentEventNames: Record<AgentEventName, AgentEventName> = {
  runFinished: "runFinished",
  emaReplyReceived: "emaReplyReceived",
  keepSilenceReceived: "keepSilenceReceived",
  llmUsageReceived: "llmUsageReceived",
};

/** Event source interface for the agent. */
export interface AgentEventSource {
  on<K extends AgentEventName>(
    event: K,
    handler: (content: AgentEvent<K>) => void,
  ): this;
  off<K extends AgentEventName>(
    event: K,
    handler: (content: AgentEvent<K>) => void,
  ): this;
  once<K extends AgentEventName>(
    event: K,
    handler: (content: AgentEvent<K>) => void,
  ): this;
  emit<K extends AgentEventName>(event: K, content: AgentEvent<K>): boolean;
}

export type AgentEventsEmitter = EventEmitter<AgentEventMap> & AgentEventSource;

/** The state of the agent. */
export interface AgentRunLimits {
  /** Maximum provider turns for this run (retries are configured separately). */
  maxSteps?: number;
  /** End immediately after a failed/invalid tool call. */
  stopOnToolFailure?: boolean;
}

export type AgentState = {
  /** Trace identifier used by the LLM tracer for this agent run. */
  traceId?: string;
  runLimits?: AgentRunLimits;
  /** Actor-scoped attribution used for token usage records. */
  usageContext?: TokenUsageContext;
  systemPrompt: string;
  messages: Message[];
  tools: Tool[];
  toolContext?: ToolContext;
};

/** Callback type for running the agent with a given state. */
export type AgentStateCallback = (
  next: (state: AgentState) => Promise<void>,
) => Promise<void>;
