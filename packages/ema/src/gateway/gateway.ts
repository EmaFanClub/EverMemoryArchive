import type { ActorChatResponse } from "../actor";
import {
  ChannelRegistry,
  type ChannelEvent,
  type GatewayResult,
  type MessageReplyRef,
  resolveSession,
} from "../channel";
import { Logger } from "../shared/logger";
import type { Server } from "../server";
import type { DispatchActorResponseResult } from "./base";
import {
  stableIngressKey,
  validateIngressRoute,
  type IngressAcceptedDTO,
} from "./ingress";
import type { OutboxEntity } from "../db";

/**
 * Routes inbound channel events and outbound actor responses.
 */
export class Gateway {
  readonly channelRegistry: ChannelRegistry;

  private readonly channelMessageToMsg = new Map<string, number>();
  private readonly msgToChannelMessage = new Map<string, string>();
  private readonly logger: Logger;

  constructor(private readonly server: Server) {
    this.channelRegistry = new ChannelRegistry(server);
    this.logger = Logger.create({
      name: "gateway",
      outputs: [
        { type: "console", level: "warn" },
        { type: "file", level: "debug" },
      ],
    });
  }

  /**
   * Reserves one actor-scoped message id.
   * @param actorId - Actor identifier.
   * @returns Reserved message id.
   */
  async reserveMessageId(actorId: number): Promise<number> {
    return this.server.dbService.conversationMessageDB.reserveMessageId(
      actorId,
    );
  }

  /**
   * Dispatches one inbound channel event into the actor runtime.
   * @param actorId - Actor identifier.
   * @param event - Normalized channel event.
   * @returns Dispatch result.
   */
  async dispatchChannel(
    actorId: number,
    event: ChannelEvent,
  ): Promise<GatewayResult & { receipt?: IngressAcceptedDTO }> {
    if (!event.channel) return { ok: false, msg: "Missing channel." };
    if (!event.session) return { ok: false, msg: "Missing session." };
    const channel = this.channelRegistry.getChannel(actorId, event.channel);
    if (!channel)
      return {
        ok: false,
        msg: `Channel '${event.channel}' is not registered.`,
      };
    const conversation = await this.server.dbService.getConversationBySession(
      actorId,
      event.session,
    );
    if (!conversation || typeof conversation.id !== "number")
      return { ok: false, msg: "Conversation not found." };
    const conversationId = conversation.id;
    if (event.kind === "system")
      return {
        ok: false,
        msg: "System callback requires a stable external event ID.",
      };
    try {
      const scope = await validateIngressRoute(
        this.server,
        actorId,
        event,
        conversationId,
      );
      const ingressKey = stableIngressKey({
        realm: scope.realm,
        connector: event.channel,
        conversationId: conversationId,
        externalMessageId: event.channelMessageId,
      });
      const correlationId = event.channelMessageId.trim();
      const actor = await this.server.actorRegistry.ensure(actorId);
      const ingested = await this.server.inboxService.ingest({
        actorId,
        conversationId: conversationId,
        ingressKey,
        correlationId,
        payload: event,
        deferUntilWake: actor.getStatus() !== "awake",
      });
      // Persistence acknowledgement never claims or settles the row. The durable
      // consumer owns it until ActorWorker reports a committed reply/silence/failure.
      if (!ingested.duplicate && actor.getStatus() === "awake") {
        this.runInboxConsumer(actorId);
      }
      const receipt: IngressAcceptedDTO = {
        schemaVersion: 1,
        requestId: correlationId,
        correlationId,
        idempotencyKey: ingressKey,
        accepted: true,
        persisted: true,
        duplicate: ingested.duplicate,
        processing:
          actor.getStatus() === "awake" ? "pending" : "deferred_until_wake",
        httpSemantics: "2xx=persisted_not_processed_or_delivered",
        inboxId: ingested.entity.inboxId,
      };
      return {
        ok: true,
        msg: "persisted",
        conversationId: conversationId,
        receipt,
      };
    } catch (error) {
      return {
        ok: false,
        msg: error instanceof Error ? error.message : String(error),
      };
    }
  }

  /** Starts a detached bounded durable-consumer tick. */
  runInboxConsumer(actorId: number, limit = 20): void {
    void this.consumeInbox(actorId, limit).catch((error) => {
      this.logger.error("Inbox consumer tick failed", {
        actorId,
        error: error instanceof Error ? error.message : String(error),
      });
    });
  }

  /** Bounded persistent consumer. A claimed row is settled only by ActorWorker completion. */
  async consumeInbox(actorId: number, limit = 20): Promise<number> {
    const actor = await this.server.actorRegistry.ensure(actorId);
    if (actor.getStatus() !== "awake") return 0;
    let consumed = 0;
    for (; consumed < Math.min(Math.max(limit, 0), 20); consumed += 1) {
      const row = await this.server.inboxService.processOne(
        actorId,
        async (entity, claim) => {
          const payload = entity.payload as ChannelEvent;
          const conversation =
            await this.server.dbService.conversationDB.getConversation(
              entity.conversationId,
            );
          if (
            !conversation ||
            conversation.actorId !== actorId ||
            conversation.session !== payload.session
          )
            throw new Error("INBOX_CONVERSATION_SCOPE_MISMATCH");
          if (payload.kind !== "chat")
            return { outcome: "intentionally_silent" };
          await claim.assertLive();
          const msgId = await this.reserveMessageId(actorId);
          const normalizedReplyTo = await this.normalizeReplyTo(
            entity.conversationId,
            payload.replyTo,
          );
          this.rememberMessageMapping(
            entity.conversationId,
            msgId,
            payload.channelMessageId,
          );
          // Worker result, not SessionQueue admission, resolves this promise. If the
          // queue drops/crashes, lease recovery retains the durable responsibility.
          return await actor.processInboxInput(
            {
              ...payload,
              ...(normalizedReplyTo ? { replyTo: normalizedReplyTo } : {}),
            },
            entity.conversationId,
            msgId,
            entity.inboxId,
            claim,
          );
        },
        { awake: true },
      );
      if (!row) break;
    }
    return consumed;
  }

  /**
   * Dispatches one outbound actor response to its target channel.
   * @param response - Actor response payload.
   * @returns Dispatch result.
   */
  async dispatchActorResponse(
    response: ActorChatResponse,
    options: { kind?: "reply" | "proactive"; correlationId?: string } = {},
  ): Promise<DispatchActorResponseResult> {
    const sessionInfo = resolveSession(response.session);
    if (!sessionInfo) return { ok: false, msg: "Invalid session." };
    const conversation =
      await this.server.dbService.conversationDB.getConversation(
        response.conversationId,
      );
    if (
      !conversation ||
      conversation.actorId !== response.actorId ||
      conversation.session !== response.session
    )
      return { ok: false, msg: "Outbound conversation scope mismatch." };
    const kind = options.kind ?? "reply";
    if (
      this.server.runtimeIsolation.realm === "sandbox" &&
      (sessionInfo.channel !== "web" || kind === "proactive")
    )
      return { ok: false, msg: "SANDBOX_OUTBOUND_BLOCKED" };
    const channel = this.channelRegistry.getChannel(
      response.actorId,
      sessionInfo.channel,
    );
    if (!channel)
      return {
        ok: false,
        msg: `Channel '${sessionInfo.channel}' is not registered.`,
      };
    try {
      const queued = await this.server.outboxService.enqueueResponse(response, {
        realm: this.server.runtimeIsolation.realm,
        connector: sessionInfo.channel,
        kind,
        correlationId: options.correlationId,
      });
      this.server.outboxWorker?.kick();
      return {
        ok: true,
        msg: "persisted",
        outboxId: queued.entity.outboxId,
        state: queued.entity.status,
      };
    } catch (error) {
      return {
        ok: false,
        msg: error instanceof Error ? error.message : String(error),
      };
    }
  }

  async sendOutboxEntity(entity: OutboxEntity, signal: AbortSignal) {
    const channel = this.channelRegistry.getChannel(
      entity.actorId,
      entity.connector,
    );
    if (!channel)
      return {
        disposition: "retryable",
        code: "CONNECTOR_OFFLINE",
        error: `Channel '${entity.connector}' is not registered.`,
      } as const;
    if (signal.aborted)
      return {
        disposition: "unknown",
        code: "LEASE_LOST_DELIVERY_UNKNOWN",
      } as const;
    return await this.sendOutbox(channel, entity);
  }

  private async sendOutbox(
    channel: { name: string; send(response: ActorChatResponse): Promise<void> },
    entity: OutboxEntity,
  ) {
    try {
      await channel.send(entity.payload as ActorChatResponse);
      return {
        disposition: channel.name === "web" ? "delivered" : "accepted",
      } as const;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (/401|403|auth|token/i.test(message))
        return {
          disposition: "auth_failed",
          code: "AUTH_FAILED",
          error: message,
        } as const;
      if (/timeout|timed out|unknown/i.test(message))
        return {
          disposition: "unknown",
          code: "DELIVERY_UNKNOWN",
          error: message,
        } as const;
      return {
        disposition: "retryable",
        code: "TEMPORARY_FAILURE",
        error: message,
      } as const;
    }
  }

  /**
   * Stores one conversation message to channel message mapping.
   * @param conversationId - Conversation identifier.
   * @param msgId - Internal actor-scoped message id.
   * @param channelMessageId - External channel message id.
   */
  rememberMessageMapping(
    conversationId: number,
    msgId: number,
    channelMessageId: string,
  ): void {
    this.channelMessageToMsg.set(
      this.buildChannelKey(conversationId, channelMessageId),
      msgId,
    );
    this.msgToChannelMessage.set(
      this.buildMsgKey(conversationId, msgId),
      channelMessageId,
    );
  }

  /**
   * Resolves one internal message id by channel message id.
   * @param conversationId - Conversation identifier.
   * @param channelMessageId - External channel message id.
   * @returns Internal message id, or null when missing.
   */
  async resolveMsgIdByChannelMessageId(
    conversationId: number,
    channelMessageId: string,
  ): Promise<number | null> {
    const channelKey = this.buildChannelKey(conversationId, channelMessageId);
    const cached = this.channelMessageToMsg.get(channelKey);
    if (typeof cached === "number") {
      return cached;
    }
    const rows =
      await this.server.dbService.conversationMessageDB.listConversationMessages(
        {
          conversationId,
          channelMessageId,
          limit: 1,
        },
      );
    const row = rows[0];
    if (!row) {
      return null;
    }
    this.rememberMessageMapping(conversationId, row.msgId, channelMessageId);
    return row.msgId;
  }

  /**
   * Resolves one channel message id by internal message id.
   * @param conversationId - Conversation identifier.
   * @param msgId - Internal actor-scoped message id.
   * @returns Channel message id, or null when missing.
   */
  async resolveChannelMessageIdByMsgId(
    conversationId: number,
    msgId: number,
  ): Promise<string | null> {
    const msgKey = this.buildMsgKey(conversationId, msgId);
    const cached = this.msgToChannelMessage.get(msgKey);
    if (typeof cached === "string") {
      return cached;
    }
    const rows =
      await this.server.dbService.conversationMessageDB.listConversationMessages(
        {
          conversationId,
          msgIds: [msgId],
          limit: 1,
        },
      );
    const row = rows[0];
    if (!row || !row.channelMessageId) {
      return null;
    }
    this.rememberMessageMapping(conversationId, msgId, row.channelMessageId);
    return row.channelMessageId;
  }

  private async normalizeReplyTo(
    conversationId: number,
    replyTo: MessageReplyRef | undefined,
  ): Promise<MessageReplyRef | undefined> {
    if (!replyTo) {
      return undefined;
    }
    if (replyTo.kind === "msg") {
      return replyTo;
    }
    const resolved = await this.resolveMsgIdByChannelMessageId(
      conversationId,
      replyTo.channelMessageId,
    );
    if (typeof resolved === "number") {
      return {
        kind: "msg",
        msgId: resolved,
      };
    }
    return replyTo;
  }

  private buildChannelKey(
    conversationId: number,
    channelMessageId: string,
  ): string {
    return `${conversationId}:${channelMessageId}`;
  }

  private buildMsgKey(conversationId: number, msgId: number): string {
    return `${conversationId}:${msgId}`;
  }
}
