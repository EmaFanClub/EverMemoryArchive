import { EventEmitter } from "node:events";
import type { InputContent } from "../llm/schema";
import type { MessageReplyRef, SpeakerInformation } from "../channel";
import type { EmaReply } from "../tools/ema_reply_tool";

export interface ActorInputBase<K extends string = string> {
  kind: K;
  /** Durable responsibility identity; absent only for legacy/system paths. */
  inboxId?: string;
  inputs: InputContent[];
  time?: number;
}

export interface ActorChatInput extends ActorInputBase<"chat"> {
  conversationId: number;
  msgId: number;
  speaker: SpeakerInformation;
  channelMessageId: string;
  replyTo?: MessageReplyRef;
}

export interface ActorSystemInput extends ActorInputBase<"system"> {
  conversationId?: number;
}

export type ActorInput = ActorChatInput | ActorSystemInput;

export interface ActorResponseBase<K extends string = string> {
  kind: K;
  /** Durable Inbox identity for naturally idempotent business commit. */
  inboxId?: string;
  actorId: number;
  conversationId: number;
  msgId: number;
  time?: number;
}

export interface ActorChatResponse extends ActorResponseBase<"chat"> {
  session: string;
  ema_reply: EmaReply;
}

export interface ActorKeepSilenceResponse extends ActorResponseBase<"keep_silence"> {
  session: string;
  think: string;
}

export type ActorResponse = ActorChatResponse | ActorKeepSilenceResponse;

export interface ActorResponsedEvent {
  response: ActorChatResponse;
}

export interface ActorKeepSilenceReceivedEvent {
  response: ActorKeepSilenceResponse;
  stopFollowingGroup?: boolean;
}

export interface WorkFinishedEvent {
  ok: boolean;
  inboxIds: string[];
  outcome?: "responded" | "intentionally_silent";
  msg: string;
  error?: Error;
}

export interface ActorWorkerEventMap {
  actorResponsed: [ActorResponsedEvent];
  keepSilenceReceived: [ActorKeepSilenceReceivedEvent];
  workFinished: [WorkFinishedEvent];
}

export type ActorWorkerEventName = keyof ActorWorkerEventMap;

export type ActorWorkerEvent<K extends ActorWorkerEventName> =
  ActorWorkerEventMap[K][0];

export const ActorWorkerEventNames: Record<
  ActorWorkerEventName,
  ActorWorkerEventName
> = {
  actorResponsed: "actorResponsed",
  keepSilenceReceived: "keepSilenceReceived",
  workFinished: "workFinished",
};

export interface ActorWorkerEventSource {
  on<K extends ActorWorkerEventName>(
    event: K,
    handler: (content: ActorWorkerEvent<K>) => void,
  ): this;
  off<K extends ActorWorkerEventName>(
    event: K,
    handler: (content: ActorWorkerEvent<K>) => void,
  ): this;
  once<K extends ActorWorkerEventName>(
    event: K,
    handler: (content: ActorWorkerEvent<K>) => void,
  ): this;
  emit<K extends ActorWorkerEventName>(
    event: K,
    content: ActorWorkerEvent<K>,
  ): boolean;
}

export type ActorWorkerEventsEmitter = EventEmitter<ActorWorkerEventMap> &
  ActorWorkerEventSource;

export type ActorWorkerStatus = "preparing" | "running" | "idle";

export type ActorStatus = "sleep" | "switching" | "awake";
export type ActorTransition = "waking" | "sleeping" | null;
