import type { ConversationMessage } from "@/types/chat/v1beta1";
import type {
  ActorQQBlockedBy,
  ActorQQTransportStatus,
  ActorRuntimeStatus,
  ActorRuntimeTransition,
  ActorSummary,
  TokenUsageSource,
} from "@/types/dashboard/v1beta1";

export type EmaEventTopic =
  | "actor.created"
  | "actor.updated"
  | "actor.deleted"
  | "actor.runtime.changed"
  | "actor.latest_preview"
  | "actor.unread.changed"
  | "actor.token_usage.changed"
  | "conversation.message.created"
  | "conversation.typing.changed"
  | "channel.qq.connection.changed"
  | "channel.wechat.connection.changed";

export type EmaEvent<T extends EmaEventTopic = EmaEventTopic, D = unknown> = {
  type: T;
  ts: number;
  correlationId?: string;
  actorId?: string;
  conversationId?: string;
  data: D;
};

export interface ActorCreatedEventData {
  actor: ActorSummary;
}

export interface ActorUpdatedEventData {
  actor: ActorSummary;
}

export interface ActorRuntimeChangedEventData {
  status: ActorRuntimeStatus;
  transition: ActorRuntimeTransition;
}

export interface ActorLatestPreviewEventData {
  text: string;
  time: number;
}

export interface ActorUnreadChangedEventData {
  count: number;
}

export interface ActorTokenUsageChangedEventData {
  source: TokenUsageSource;
  conversationId?: string;
}

export interface ConversationMessageCreatedEventData {
  message: ConversationMessage;
}

export interface ConversationTypingChangedEventData {
  typing: boolean;
}

export interface ChannelQqConnectionChangedEventData {
  transportStatus: ActorQQTransportStatus;
  blockedBy: ActorQQBlockedBy;
  endpoint: string;
  enabled: boolean;
  checkedAt: string;
  retryable: boolean;
}

export interface ChannelWechatConnectionChangedEventData {
  transportStatus: "connected" | "disconnected";
  blockedBy: "actor_offline" | "wechat_disabled" | null;
  endpoint: string;
  enabled: boolean;
  checkedAt: string;
  retryable: boolean;
}

export type EmaKnownEvent =
  | EmaEvent<"actor.created", ActorCreatedEventData>
  | EmaEvent<"actor.updated", ActorUpdatedEventData>
  | EmaEvent<"actor.deleted", { actorId: string }>
  | EmaEvent<"actor.runtime.changed", ActorRuntimeChangedEventData>
  | EmaEvent<"actor.latest_preview", ActorLatestPreviewEventData>
  | EmaEvent<"actor.unread.changed", ActorUnreadChangedEventData>
  | EmaEvent<"actor.token_usage.changed", ActorTokenUsageChangedEventData>
  | EmaEvent<
      "conversation.message.created",
      ConversationMessageCreatedEventData
    >
  | EmaEvent<"conversation.typing.changed", ConversationTypingChangedEventData>
  | EmaEvent<
      "channel.qq.connection.changed",
      ChannelQqConnectionChangedEventData
    >
  | EmaEvent<
      "channel.wechat.connection.changed",
      ChannelWechatConnectionChangedEventData
    >;
