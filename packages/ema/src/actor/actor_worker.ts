import { EventEmitter } from "node:events";
import { Agent, AgentEventNames, checkCompleteMessages } from "../agent";
import type {
  AgentEvent,
  AgentEventName,
  AgentState,
  EmaReplyReceivedEvent,
  KeepSilenceReceivedEvent,
} from "../agent";
import type { Server } from "../server";
import { formatTraceTimestamp, Logger } from "../shared/logger";
import { LLMClient } from "../llm";
import { baseTools } from "../tools";
import { recordAgentTokenUsage } from "../token_usage";
import { resolveSession } from "../channel";
import { formatTimestamp } from "../shared/utils";
import { buildOutboundActorChatResponse } from "./outbound_response";
import { buildUserMessageFromActorInput } from "./utils";
import type {
  ActorInput,
  ActorChatResponse,
  ActorKeepSilenceResponse,
  ActorWorkerStatus,
  ActorWorkerEvent,
  ActorWorkerEventMap,
  ActorWorkerEventName,
  ActorWorkerEventsEmitter,
} from "./base";

export class ActorWorker {
  readonly events: ActorWorkerEventsEmitter =
    new EventEmitter<ActorWorkerEventMap>() as ActorWorkerEventsEmitter;
  private readonly agent: Agent;
  private currentStatus: ActorWorkerStatus = "idle";
  private readonly logger: Logger;
  private agentState: AgentState | null = null;
  private queue: ActorInput[] = [];
  private currentRunPromise: Promise<void> | null = null;
  private processingQueue = false;
  private agentEventChain: Promise<void> = Promise.resolve();
  private readonly agentEventTasks = new Set<Promise<void>>();
  private readonly tokenUsageWrites = new Set<Promise<void>>();
  private currentBatchInboxIds: string[] = [];
  private currentBatchOutcome: "responded" | "intentionally_silent" | null =
    null;

  private constructor(
    private readonly actorId: number,
    private readonly conversationId: number,
    readonly session: string,
    private readonly ownerUid: string | null,
    private readonly server: Server,
    llm: LLMClient,
    logger: Logger,
  ) {
    this.logger = logger;
    this.agent = new Agent(llm);
    this.bindAgentEvent();
    this.logger.info("Actor chat worker created");
  }

  static async create(
    actorId: number,
    conversationId: number,
    server: Server,
  ): Promise<ActorWorker> {
    const conversation =
      await server.dbService.conversationDB.getConversation(conversationId);
    if (!conversation) {
      throw new Error(`Conversation ${conversationId} not found.`);
    }
    if (conversation.actorId !== actorId) {
      throw new Error(`Invalid actor on conversation ${conversationId}.`);
    }
    const sessionInfo = resolveSession(conversation.session);
    if (!sessionInfo) {
      throw new Error(`Invalid session on conversation ${conversationId}.`);
    }
    const ownerUid = await server.memoryManager.getOwnerUid(
      actorId,
      sessionInfo.channel,
    );
    const llm = new LLMClient(
      await server.dbService.getActorLLMConfig(actorId),
    );
    const logger = Logger.create({
      name: "actor.worker",
      context: {
        actorId,
        conversationId,
        session: conversation.session,
      },
      outputs: [
        { type: "console", level: "warn" },
        { type: "file", level: "warn" },
      ],
    });
    return new ActorWorker(
      actorId,
      conversationId,
      conversation.session,
      ownerUid,
      server,
      llm,
      logger,
    );
  }

  private bindAgentEvent(
    events: AgentEventName[] = Object.values(AgentEventNames),
  ) {
    for (const eventName of events) {
      if (eventName === "emaReplyReceived") {
        this.agent.events.on("emaReplyReceived", (content) => {
          this.trackAgentEventTask(
            () => this.handleEmaReplyReceived(content),
            "handle ema reply",
          );
        });
      }
      if (eventName === "keepSilenceReceived") {
        this.agent.events.on("keepSilenceReceived", (content) => {
          this.trackAgentEventTask(
            () => this.handleKeepSilenceReceived(content),
            "handle keep silence",
          );
        });
      }
      if (eventName === "llmUsageReceived") {
        this.agent.events.on("llmUsageReceived", (content) => {
          this.trackTokenUsageWrite(content);
        });
      }
    }
  }

  private async handleEmaReplyReceived(
    content: EmaReplyReceivedEvent,
  ): Promise<void> {
    const reply = content.reply;
    await this.assertCurrentInboxFences();
    this.currentBatchOutcome = "responded";
    if (reply.kind === "text" && reply.content.trim().length === 0) {
      return;
    }
    console.info("[actor] ema_reply", {
      actorId: this.actorId,
      conversationId: this.conversationId,
      session: this.session,
      kind: reply.kind,
    });
    const msgId =
      await this.server.dbService.conversationMessageDB.reserveMessageId(
        this.actorId,
      );
    const response: ActorChatResponse = {
      kind: "chat",
      actorId: this.actorId,
      conversationId: this.conversationId,
      msgId,
      session: this.session,
      ema_reply: reply,
      time: Date.now(),
      ...(this.currentBatchInboxIds[0]
        ? { inboxId: this.currentBatchInboxIds[0] }
        : {}),
    };
    await this.server.memoryManager.persistChatMessage(response);
    await this.server.controller.chat.publishConversationMessage(
      this.conversationId,
      msgId,
    );
    await this.server.memoryManager.addToBuffer(
      this.conversationId,
      msgId,
      true,
      response.time,
    );
    if (reply.think) {
      await this.server.conversationContinuityService?.recordActorThink(
        this.conversationId,
        reply.think,
        response.time,
      );
    }
    const outboundResponse = await this.buildOutboundResponse(response);
    this.emitEvent("actorResponsed", {
      response: outboundResponse,
    });
  }

  private async handleKeepSilenceReceived(
    content: KeepSilenceReceivedEvent,
  ): Promise<void> {
    await this.assertCurrentInboxFences();
    this.currentBatchOutcome = "intentionally_silent";
    console.info("[actor] keep_silence", {
      actorId: this.actorId,
      conversationId: this.conversationId,
      session: this.session,
    });
    const msgId =
      await this.server.dbService.conversationMessageDB.reserveMessageId(
        this.actorId,
      );
    const response: ActorKeepSilenceResponse = {
      kind: "keep_silence",
      actorId: this.actorId,
      conversationId: this.conversationId,
      msgId,
      session: this.session,
      think: content.think,
      time: Date.now(),
      ...(this.currentBatchInboxIds[0]
        ? { inboxId: this.currentBatchInboxIds[0] }
        : {}),
    };
    await this.server.memoryManager.persistChatMessage(response);
    await this.server.memoryManager.addToBuffer(
      this.conversationId,
      msgId,
      true,
      response.time,
    );
    await this.server.conversationContinuityService?.recordActorThink(
      this.conversationId,
      content.think,
      response.time,
    );
    this.emitEvent("keepSilenceReceived", {
      response,
      ...(content.stopFollowingGroup ? { stopFollowingGroup: true } : {}),
    });
  }

  private trackAgentEventTask(
    taskFactory: () => Promise<void>,
    label: string,
  ): void {
    const run = this.agentEventChain.catch(() => undefined).then(taskFactory);
    const tracked = run.finally(() => {
      this.agentEventTasks.delete(tracked);
    });
    this.agentEventChain = tracked.catch(() => undefined);
    this.agentEventTasks.add(tracked);
    void tracked.catch((error) => {
      this.logger.error(`Failed to ${label}:`, error);
    });
  }

  private async flushAgentEventTasks(): Promise<unknown | null> {
    if (this.agentEventTasks.size === 0) {
      return null;
    }
    const results = await Promise.allSettled(Array.from(this.agentEventTasks));
    const failures = results.filter(
      (result): result is PromiseRejectedResult => result.status === "rejected",
    );
    if (failures.length === 0) {
      return null;
    }
    if (failures.length === 1) {
      return failures[0]!.reason;
    }
    return new AggregateError(
      failures.map((failure) => failure.reason),
      `${failures.length} agent event tasks failed.`,
    );
  }

  private trackTokenUsageWrite(event: AgentEvent<"llmUsageReceived">): void {
    const write: Promise<void> = recordAgentTokenUsage(
      this.server.dbService,
      event,
      this.server.bus,
    )
      .then(() => undefined)
      .catch((error) => {
        this.logger.warn("Failed to record actor token usage", {
          actorId: this.actorId,
          conversationId: this.conversationId,
          error: error instanceof Error ? error.message : String(error),
        });
      });
    this.tokenUsageWrites.add(write);
    void write.finally(() => {
      this.tokenUsageWrites.delete(write);
    });
  }

  private async flushTokenUsageWrites(): Promise<void> {
    if (this.tokenUsageWrites.size === 0) {
      return;
    }
    await Promise.allSettled(Array.from(this.tokenUsageWrites));
  }

  /**
   * Builds the channel-facing actor response. Sticker replies are converted from
   * stable sticker ids to base64 image payloads here so channel adapters can
   * stay transport-focused.
   * @param response - Persisted actor response.
   * @returns Response payload ready for outbound channel delivery.
   */
  private async buildOutboundResponse(
    response: ActorChatResponse,
  ): Promise<ActorChatResponse> {
    return await buildOutboundActorChatResponse(response, {
      logger: this.logger,
    });
  }

  async work(envelope: ActorInput): Promise<void> {
    if (
      envelope.conversationId &&
      envelope.conversationId !== this.conversationId
    ) {
      throw new Error(
        `Conversation mismatch: expected ${this.conversationId}, got ${envelope.conversationId}.`,
      );
    }
    const inputs = envelope.inputs;
    if (inputs.length === 0) {
      return;
    }
    this.queue.push(envelope);

    if (this.isBusy()) {
      await this.abortCurrentRun();
      return;
    }

    await this.processQueue();
  }

  private emitEvent<K extends ActorWorkerEventName>(
    event: K,
    content: ActorWorkerEvent<K>,
  ) {
    this.events.emit(event, content);
  }

  private setStatus(status: ActorWorkerStatus): void {
    this.currentStatus = status;
  }

  public isBusy(): boolean {
    return this.currentStatus !== "idle";
  }

  private async processQueue(): Promise<void> {
    if (this.processingQueue) {
      return;
    }
    this.processingQueue = true;
    try {
      while (this.queue.length > 0) {
        this.setStatus("preparing");
        const batches = this.queue.splice(0, this.queue.length);
        this.currentBatchInboxIds = batches
          .map((item) => item.inboxId)
          .filter((id): id is string => typeof id === "string");
        this.currentBatchOutcome = null;
        if (
          this.agentState &&
          !checkCompleteMessages(this.agentState.messages)
        ) {
          const messages = this.agentState.messages;
          if (messages.length === 0) {
            throw new Error("Cannot resume from an empty message history.");
          }
          const last = messages[messages.length - 1];
          if (last.role === "model") {
            throw new Error(
              "Cannot resume when the last message is a model message.",
            );
          }
          if (
            last.role === "user" &&
            last.contents.some((content) => content.type === "tool_result")
          ) {
            const time = formatTimestamp("YYYY-MM-DD HH:mm:ss", Date.now());
            messages.push({
              role: "model",
              contents: [
                { type: "text", text: `<system time="${time}">` },
                {
                  type: "text",
                  text: "检测到用户插话。请综合考虑这条提示之前和之后的消息，理解上下文之间的关系后选择合适的回复方式，注意避免回复割裂和重复。",
                },
                { type: "text", text: `</system>` },
              ],
            });
          }
          messages.push(
            ...batches.map((item) =>
              buildUserMessageFromActorInput(item, this.ownerUid ?? undefined),
            ),
          );
          await this.markInputMessagesBuffered(batches);
        } else {
          this.agentState = {
            traceId: this.buildTraceId(),
            usageContext: {
              actorId: this.actorId,
              conversationId: this.conversationId,
              source: "chat",
            },
            systemPrompt:
              await this.server.memoryManager.buildSystemPromptForChat(
                this.actorId,
                this.conversationId,
              ),
            messages: batches.map((item) =>
              buildUserMessageFromActorInput(item, this.ownerUid ?? undefined),
            ),
            tools: baseTools,
            toolContext: {
              actorId: this.actorId,
              conversationId: this.conversationId,
              server: this.server,
              capabilities: { allowHomeMutation: true },
            },
          };
          await this.markInputMessagesBuffered(batches);
        }
        await this.assertCurrentInboxFences();
        this.setStatus("running");
        this.currentRunPromise = this.agent.runWithState(this.agentState);
        let runError: unknown = null;
        let agentEventError: unknown = null;
        try {
          await this.currentRunPromise;
        } catch (error) {
          runError = error;
        } finally {
          agentEventError = await this.flushAgentEventTasks();
          await this.flushTokenUsageWrites();
          this.currentRunPromise = null;
          if (
            this.agentState &&
            checkCompleteMessages(this.agentState.messages)
          ) {
            this.agentState = null;
          }
        }
        if (runError) {
          throw runError;
        }
        if (agentEventError) {
          throw agentEventError;
        }
        if (this.queue.length === 0) {
          this.setStatus("idle");
          this.events.emit("workFinished", {
            ok: true,
            msg: "work finished",
            inboxIds: [...this.currentBatchInboxIds],
            outcome: this.currentBatchOutcome ?? "intentionally_silent",
          });
          this.currentBatchInboxIds = [];
          this.currentBatchOutcome = null;
        }
      }
    } catch (error) {
      const resolvedError =
        error instanceof Error ? error : new Error(String(error));
      this.setStatus("idle");
      this.events.emit("workFinished", {
        ok: false,
        msg: resolvedError.message,
        error: resolvedError,
        inboxIds: [...this.currentBatchInboxIds],
      });
      this.currentBatchInboxIds = [];
      this.currentBatchOutcome = null;
      throw resolvedError;
    } finally {
      this.processingQueue = false;
    }
  }

  private async assertCurrentInboxFences(): Promise<void> {
    const actor = this.server.actorRegistry?.get(this.actorId);
    for (const inboxId of this.currentBatchInboxIds) {
      await actor?.assertInboxClaimLive(inboxId);
    }
  }

  /** Aborts this worker when its durable Inbox claim is lost. */
  async abortOwnedWork(): Promise<void> {
    await this.abortCurrentRun();
  }

  /** Aborts current model work and waits for owned persistence tasks. */
  async dispose(): Promise<void> {
    await this.abortCurrentRun().catch(() => undefined);
    await this.flushAgentEventTasks();
    await this.flushTokenUsageWrites();
    this.queue = [];
    this.events.removeAllListeners();
  }

  private async abortCurrentRun(): Promise<void> {
    if (!this.currentRunPromise) {
      return;
    }
    await this.agent.abort();
    await this.currentRunPromise;
  }

  private buildTraceId(timestamp: number = Date.now()): string {
    const startedAt = formatTraceTimestamp(timestamp);
    const date = startedAt.slice(0, 10);
    return `actors/actor_${this.actorId}/chat/${this.conversationId}/${date}/${startedAt}`;
  }

  private async markInputMessagesBuffered(
    batches: ActorInput[],
  ): Promise<void> {
    for (const item of batches) {
      if (item.kind !== "chat") {
        continue;
      }
      await this.server.memoryManager.addToBuffer(
        this.conversationId,
        item.msgId,
        true,
        item.time,
      );
    }
  }
}
