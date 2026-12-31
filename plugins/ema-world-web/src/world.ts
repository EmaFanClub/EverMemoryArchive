/**
 * @penguinharness/ema-world-web - WebWorld Implementation
 *
 * Web / WebSocket Companion Portal Input and Action Adapter for EverMemoryArchive.
 * Conforms to RFC-0001 (EmaWorld / EmaActor, multi-part topology, transactional input batching)
 * and RFC-0002 (Social Media Channel Architecture, Read-Through SQLite indexing, anchored time).
 */

import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { assertAgentIdentity } from "@prism-shadow/ema-penguin/identity.js";
import {
  EmaWorld, type Disposable, type EmaActor, type EmaCtx, type EmaInput, type EmaSender,
  type EmaWorldPart, type Id,
} from "@prism-shadow/ema-world/interfaces.js";
import {
  createTemporalEnvelope, formatAgentRelativeTime, type EmaActionDoc, type EmaChannelItem,
  type EmaNode, type EmaTemporalContext,
} from "@prism-shadow/ema-world/channel.js";
import type {
  WebChannel,
  WebClientMetadata,
  WebInboundEventPayload,
  WebOutboundEvent,
  WebSessionPart,
  WebTelemetryData,
  WebTouchData,
  WebWorldOptions,
} from "./types.js";
import {
  extractWebSessionId,
  normalizeWebChannelId,
  normalizeWebInboundContent,
  normalizeWebPartId,
  parseWebInteractArgs,
} from "./web-codec.js";
import { WEB_WORLD_ACTIONS, registerWebWorldRoutes } from "./web-routes.js";
import { WebWorldStorage } from "./web-storage.js";

export class WebWorld extends EmaWorld {
  private routePrefix: string;
  private bufferSize: number;
  private heartbeatIntervalMs: number;
  private env: Record<string, string | undefined>;
  private requireAgentIdentity: boolean;
  private ownerId: string;
  private ownerName: string;
  private companionId: string;
  private companionName: string;
  private timezone: string;

  private sessions: Map<string, WebSessionPart> = new Map();
  private eventBuffers: Map<string, WebOutboundEvent[]> = new Map();
  private sessionSeqMap: Map<string, number> = new Map();
  private readonly subscribers = new EventEmitter<Record<string, [WebOutboundEvent | null]>>();
  private messageHistory: Map<string, EmaInput | WebOutboundEvent> = new Map();
  private readonly maxSessions = 500;

  private ctx: EmaCtx | null = null;
  private heartbeatTimer?: ReturnType<typeof setInterval>;
  private readonly storage: WebWorldStorage;
  private lastCreatedSocialItem: EmaChannelItem | null = null;

  constructor(options: WebWorldOptions = {}) {
    super();
    this.routePrefix = (options.routePrefix ?? "/world/web").replace(/\/+$/, "");
    this.bufferSize = Math.max(10, options.bufferSize ?? 100);
    this.heartbeatIntervalMs = options.heartbeatIntervalMs ?? 30000;
    this.env = options.env ?? process.env;
    this.requireAgentIdentity = options.requireAgentIdentity ?? Boolean(this.env.PENGUIN_AGENT_ID);
    const dbPath = options.dbPath ?? this.env.EMA_WEB_DB_PATH ?? ":memory:";
    this.ownerId = options.ownerId ?? "owner";
    this.ownerName = options.ownerName ?? "Rei";
    this.companionId = options.companionId ?? "aoi_rei";
    this.companionName = options.companionName ?? "苍星怜";
    this.timezone = options.timezone ?? "UTC";

    this.storage = new WebWorldStorage(dbPath);
    for (const part of this.storage.loadPersistedSessions(this.maxSessions)) {
      this.sessions.set(part.id, part);
    }
    for (const [partId, maxSeq] of this.storage.loadMaxEventSeqByPart()) {
      this.sessionSeqMap.set(partId, maxSeq);
    }
    const hydrated = this.storage.hydrateIdentity(options, {
      companionId: this.companionId,
      companionName: this.companionName,
      ownerName: this.ownerName,
    });
    this.companionId = hydrated.companionId;
    this.companionName = hydrated.companionName;
    this.ownerName = hydrated.ownerName;

    this.initSocialPrimitives(options.initialSessions ?? ["default"]);

    if (options.initialSessions) {
      for (const sess of options.initialSessions) {
        this.registerPart({ id: sess });
      }
    }
  }

  private initSocialPrimitives(initialSessions: string[]): void {
    const ownerNodeId = `web:person:${this.ownerId}`;
    const companionNodeId = `web:bot:${this.companionId}`;
    const channelIds = (initialSessions.length > 0 ? initialSessions : ["default"]).map((s) =>
      this.normalizeChannelId(s),
    );

    this.indexSocialNode({
      id: ownerNodeId,
      world: "web",
      node_kind: "person",
      name: this.ownerName,
      handle: this.ownerId,
      channelIds,
      metadata: { isOwner: true },
    });

    this.indexSocialNode({
      id: companionNodeId,
      world: "web",
      node_kind: "bot",
      name: this.companionName,
      handle: this.companionId,
      channelIds,
      metadata: { isCompanion: true },
    });

    for (const chId of channelIds) {
      const shortId = this.extractSessionId(chId);
      this.indexSocialChannel({
        id: chId,
        world: "web",
        channel_kind: "chatroom",
        ownerNodeId,
        name: shortId === "default" ? `${this.companionName}的聊天室` : `Web Chatroom (${shortId})`,
        description: `Web companion chatroom channel (${shortId})`,
        linkedChannelIds: channelIds.filter((id) => id !== chId),
        metadata: { sessionId: shortId },
      });
    }
  }

  public normalizePartId(id: string): string {
    return normalizeWebPartId(id);
  }

  public normalizeChannelId(id: string): string {
    return normalizeWebChannelId(id);
  }

  public extractSessionId(partOrChannelId: string): string {
    return extractWebSessionId(partOrChannelId);
  }

  public indexSocialNode(node: EmaNode): EmaNode {
    return this.storage.indexSocialNode(node);
  }

  public getSocialNode(id: string): EmaNode | null {
    return this.storage.getSocialNode(id);
  }

  public indexSocialChannel(channel: WebChannel): WebChannel {
    return this.storage.indexSocialChannel(channel);
  }

  public listSocialChannels(): WebChannel[] {
    return this.storage.listSocialChannels();
  }

  public getSocialChannel(id: string): WebChannel | null {
    const canonical = this.normalizeChannelId(id);
    return this.storage.getSocialChannelById(id) ?? this.storage.getSocialChannelById(canonical);
  }

  public indexSocialItem(item: {
    id: string;
    channelId: string;
    authorNodeId: string;
    name?: string;
    content: string;
    createdAtIso?: string;
    createdAtMs?: number;
    fetchedAtMs?: number;
    parentItemId?: string;
    url?: string;
    metadata?: Record<string, unknown>;
  }): EmaChannelItem {
    const canonicalChannelId = this.normalizeChannelId(item.channelId);
    const shortId = this.extractSessionId(canonicalChannelId);

    if (!this.getSocialChannel(canonicalChannelId)) {
      this.indexSocialChannel({
        id: canonicalChannelId,
        world: "web",
        channel_kind: "chatroom",
        ownerNodeId: `web:person:${this.ownerId}`,
        name: shortId === "default" ? `${this.companionName}的聊天室` : `Web Chatroom (${shortId})`,
        description: `Web companion chatroom channel (${shortId})`,
        metadata: { sessionId: shortId },
      });
    }

    const createdAtMs =
      item.createdAtMs ?? (item.createdAtIso ? new Date(item.createdAtIso).getTime() : Date.now());
    const createdAtIso = item.createdAtIso ?? new Date(createdAtMs).toISOString();
    const fetchedAtMs = item.fetchedAtMs ?? Date.now();

    this.storage.insertSocialItem({
      id: item.id,
      canonicalChannelId,
      authorNodeId: item.authorNodeId,
      name: item.name,
      content: item.content,
      createdAtIso,
      createdAtMs,
      fetchedAtMs,
      parentItemId: item.parentItemId,
      url: item.url,
      metadata: item.metadata,
    });

    return {
      id: item.id,
      channelId: canonicalChannelId,
      authorNodeId: item.authorNodeId,
      name: item.name,
      content: item.content,
      createdAtIso,
      createdAt: formatAgentRelativeTime(createdAtMs, fetchedAtMs),
      fetchedAtMs,
      fetchedAt: formatAgentRelativeTime(fetchedAtMs, fetchedAtMs),
      parentItemId: item.parentItemId,
      url: item.url,
      metadata: item.metadata,
    };
  }

  public listSocialItems(channelId: string, referenceMs: number = Date.now()): EmaChannelItem[] {
    return this.storage.listSocialItems(this.normalizeChannelId(channelId), referenceMs);
  }

  public getSocialItem(id: string, referenceMs: number = Date.now()): EmaChannelItem | null {
    return this.storage.getSocialItem(id, referenceMs);
  }

  public getSocialItemWithReplies(
    id: string,
    referenceMs: number = Date.now(),
  ):
    | ({
        context: EmaTemporalContext;
        item: EmaChannelItem;
        replies: EmaChannelItem[];
      } & EmaChannelItem)
    | null {
    const item = this.getSocialItem(id, referenceMs);
    if (!item) return null;
    const replies = this.storage.getSocialReplies(id, referenceMs);
    const envelope = createTemporalEnvelope([item], referenceMs, this.timezone);
    return {
      ...item,
      context: envelope.context,
      item,
      replies,
    };
  }

  public listActions(): EmaActionDoc[] {
    return [...WEB_WORLD_ACTIONS];
  }

  public getAction(name: string): EmaActionDoc | null {
    const norm = name.toLowerCase();
    return this.listActions().find((a) => a.name.toLowerCase() === norm) || null;
  }

  private dispatchActionEndpoint(
    actionName: string,
    body: Record<string, unknown>,
    ctx: EmaCtx,
  ): {
    success: boolean;
    action: string;
    channelId: string;
    message: string;
    item: EmaChannelItem;
  } {
    const actionDoc = this.getAction(actionName);
    if (!actionDoc) {
      throw new Error(`Action not found: ${actionName}`);
    }

    const messageText = String(body.message ?? body.content ?? body.text ?? "").trim();
    for (const [paramName, paramDoc] of Object.entries(actionDoc.parameters)) {
      if (paramDoc.required) {
        const val = paramName === "message" ? messageText : body[paramName];
        if (val === undefined || val === null || val === "") {
          throw new Error(`Missing required parameter '${paramName}' for action '${actionName}'`);
        }
      }
    }

    const rawChannelId = String(body.channelId ?? "web:chatroom:default");
    const canonicalChannelId = this.normalizeChannelId(rawChannelId);
    const shortSessionId = this.extractSessionId(canonicalChannelId);
    const parentItemId =
      typeof body.parentItemId === "string" && body.parentItemId ? body.parentItemId : undefined;

    const actor: EmaActor = (body.actor as EmaActor) || {
      id: (body.actorId as string) || `actor:${this.companionId}`,
      name: (body.actorName as string) || this.companionName,
      agentId: this.env.PENGUIN_AGENT_ID || this.companionId,
      session: (body.session as string) || `session-web-${shortSessionId}`,
    };

    this.lastCreatedSocialItem = null;
    this.interact(ctx, actor, actionName, {
      channelId: canonicalChannelId,
      message: messageText,
      parentItemId,
    });

    const latestItem =
      this.lastCreatedSocialItem ??
      (() => {
        const items = this.listSocialItems(canonicalChannelId);
        return items[items.length - 1]!;
      })();

    return {
      success: true,
      action: actionName,
      channelId: canonicalChannelId,
      message: messageText,
      item: latestItem,
    };
  }

  public listParts(): EmaWorldPart[] {
    return Array.from(this.sessions.values()).map((s) => ({
      id: s.id,
      type: s.type,
      name: s.name,
    }));
  }

  public getPart(id: string): WebSessionPart | undefined {
    return this.sessions.get(this.normalizePartId(id));
  }

  public registerPart(part: {
    id: string;
    name?: string;
    type?: "session" | "room" | "channel" | string;
    clientMetadata?: WebClientMetadata;
  }): WebSessionPart {
    const canonicalId = this.normalizePartId(part.id);
    const shortSessionId = this.extractSessionId(canonicalId);
    const canonicalChannelId = this.normalizeChannelId(shortSessionId);
    const existing = this.sessions.get(canonicalId);
    const now = Date.now();

    this.indexSocialChannel({
      id: canonicalChannelId,
      world: "web",
      channel_kind: "chatroom",
      ownerNodeId: `web:person:${this.ownerId}`,
      name:
        part.name ||
        (shortSessionId === "default"
          ? `${this.companionName}的聊天室`
          : `Web Chatroom (${shortSessionId})`),
      description: `Web companion chatroom channel (${shortSessionId})`,
      metadata: { sessionId: shortSessionId, clientMetadata: part.clientMetadata },
    });

    if (existing) {
      if (part.clientMetadata) {
        existing.clientMetadata = { ...existing.clientMetadata, ...part.clientMetadata };
      }
      if (part.name) {
        (existing as { name: string }).name = part.name;
      }
      existing.lastActiveAt = now;
      this.storage.persistSession(existing);
      return existing;
    }

    // Enforce maxSessions bound with LRU eviction of idle sessions so unbounded session IDs cannot OOM.
    if (this.sessions.size >= this.maxSessions) {
      let oldestIdleId: string | null = null;
      let oldestAt = Infinity;
      for (const [sid, sess] of this.sessions) {
        if (sess.activeConnections === 0 && sess.lastActiveAt < oldestAt) {
          oldestAt = sess.lastActiveAt;
          oldestIdleId = sid;
        }
      }
      if (oldestIdleId) {
        this.sessions.delete(oldestIdleId);
        this.eventBuffers.delete(oldestIdleId);
        this.sessionSeqMap.delete(oldestIdleId);
      }
    }

    const newPart: WebSessionPart = {
      id: canonicalId,
      sessionId: shortSessionId,
      name: part.name || `Web Session (${shortSessionId})`,
      type: (part.type as "session" | "room" | "channel") || "session",
      clientMetadata: part.clientMetadata,
      createdAt: now,
      lastActiveAt: now,
      activeConnections: this.subscribers.listenerCount(canonicalId),
    };

    this.sessions.set(canonicalId, newPart);
    this.storage.persistSession(newPart);
    return newPart;
  }

  public unregisterPart(id: string): boolean {
    const canonicalId = this.normalizePartId(id);
    this.subscribers.emit(canonicalId, null);
    const existed = this.sessions.delete(canonicalId);
    this.eventBuffers.delete(canonicalId);
    this.sessionSeqMap.delete(canonicalId);
    this.storage.deleteSession(canonicalId);
    return existed;
  }

  public updateClientMetadata(id: string, metadata: WebClientMetadata): WebSessionPart {
    const canonicalId = this.normalizePartId(id);
    let part = this.sessions.get(canonicalId);
    if (!part) {
      part = this.registerPart({ id, clientMetadata: metadata });
    } else {
      part.clientMetadata = { ...part.clientMetadata, ...metadata };
      part.lastActiveAt = Date.now();
      this.storage.persistSession(part);
    }
    return part;
  }

  public ingest(payload: WebInboundEventPayload): EmaInput {
    if (!payload.sessionId) {
      throw new Error("Missing sessionId in web inbound event payload");
    }
    if (!payload.modality) {
      throw new Error("Missing modality in web inbound event payload");
    }

    const canonicalPartId = this.normalizePartId(payload.sessionId);
    const shortSessionId = this.extractSessionId(canonicalPartId);
    const canonicalChannelId = this.normalizeChannelId(shortSessionId);

    let sessionPart = this.sessions.get(canonicalPartId);
    if (!sessionPart) {
      sessionPart = this.registerPart({
        id: canonicalPartId,
        clientMetadata: payload.clientMetadata,
      });
    } else if (payload.clientMetadata) {
      this.updateClientMetadata(canonicalPartId, payload.clientMetadata);
    } else {
      sessionPart.lastActiveAt = Date.now();
      this.storage.persistSession(sessionPart);
    }

    const eventId = payload.id || `web_in_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const timestamp = payload.timestamp ?? Date.now();
    const { content, extraMetadata } = normalizeWebInboundContent(payload);

    const sender: EmaSender = {
      id: payload.sender?.id || `user:web_${shortSessionId}`,
      name: payload.sender?.name || `Web User (${shortSessionId})`,
      isOwner: payload.sender?.isOwner ?? false,
    };

    if (payload.modality === "chat") {
      const cleanSenderHandle = sender.id.replace(/^(web:person:|user:)/, "");
      const authorNodeId = `web:person:${cleanSenderHandle}`;
      this.indexSocialNode({
        id: authorNodeId,
        world: "web",
        node_kind: "person",
        name: sender.name,
        handle: cleanSenderHandle,
        channelIds: [canonicalChannelId],
        metadata: { isOwner: sender.isOwner },
      });

      this.indexSocialItem({
        id: eventId,
        channelId: canonicalChannelId,
        authorNodeId,
        name: sender.name,
        content,
        createdAtMs: timestamp,
        fetchedAtMs: timestamp,
        parentItemId: payload.replyTo,
      });
    }

    const input: EmaInput = {
      id: eventId,
      world: "web",
      partId: canonicalPartId,
      sender,
      content,
      timestamp,
      replyTo: payload.replyTo,
      metadata: {
        ...extraMetadata,
        channelId: canonicalChannelId,
        clientMetadata: sessionPart.clientMetadata,
      },
    };

    this.remember(input);

    this.storage.persistEvent(
      "inbound",
      eventId,
      0,
      canonicalPartId,
      shortSessionId,
      payload.modality,
      input,
      timestamp,
    );

    this.ctx?.inputBatcher?.push(input);

    return input;
  }

  public ingestMessage(
    sessionId: string,
    text: string,
    sender?: { id: string; name: string; isOwner?: boolean },
    clientMetadata?: WebClientMetadata,
  ): EmaInput {
    return this.ingest({ sessionId, modality: "chat", text, sender, clientMetadata });
  }

  public ingestTouch(
    sessionId: string,
    touch: WebTouchData,
    sender?: { id: string; name: string; isOwner?: boolean },
    clientMetadata?: WebClientMetadata,
  ): EmaInput {
    return this.ingest({ sessionId, modality: "touch", touch, sender, clientMetadata });
  }

  public ingestTelemetry(
    sessionId: string,
    telemetry: WebTelemetryData,
    sender?: { id: string; name: string; isOwner?: boolean },
    clientMetadata?: WebClientMetadata,
  ): EmaInput {
    return this.ingest({ sessionId, modality: "telemetry", telemetry, sender, clientMetadata });
  }

  public interact(_ctx: EmaCtx, actor: EmaActor, id: Id, ...args: unknown[]): Disposable {
    if (!actor || !actor.id || !actor.session) {
      throw new Error(
        "[WebWorld] Missing actor credentials: actor id and session are required for interaction",
      );
    }

    if (this.requireAgentIdentity) {
      assertAgentIdentity(this.env);
      if (!actor.agentId) {
        throw new Error(
          "[WebWorld] Missing actor.agentId while agent identity enforcement is active",
        );
      }
    }

    const {
      targetSessionOrPart,
      eventType,
      token,
      fullText,
      expression,
      card,
      parentItemId,
      data,
    } = parseWebInteractArgs(id, args);

    const canonicalPartId = this.normalizePartId(targetSessionOrPart);
    const shortSessionId = this.extractSessionId(canonicalPartId);
    const canonicalChannelId = this.normalizeChannelId(shortSessionId);

    if (!this.sessions.get(canonicalPartId)) {
      this.registerPart({ id: canonicalPartId });
    }

    const currentSeq = this.nextSequence(canonicalPartId);
    const eventId = `web_out_${currentSeq}_${randomUUID()}`;
    const timestamp = Date.now();

    if ((eventType === "reply" || eventType === "stream_end") && fullText && fullText.trim()) {
      const cleanActorHandle = actor.id.replace(/^(web:bot:|actor:)/, "");
      const authorNodeId = `web:bot:${cleanActorHandle}`;
      this.indexSocialNode({
        id: authorNodeId,
        world: "web",
        node_kind: "bot",
        name: actor.name || this.companionName,
        handle: cleanActorHandle,
        channelIds: [canonicalChannelId],
        metadata: { agentId: actor.agentId, session: actor.session },
      });

      this.lastCreatedSocialItem = this.indexSocialItem({
        id: eventId,
        channelId: canonicalChannelId,
        authorNodeId,
        name: actor.name || this.companionName,
        content: fullText.trim(),
        createdAtMs: timestamp,
        fetchedAtMs: timestamp,
        parentItemId,
      });
    }

    const outboundEvent: WebOutboundEvent = {
      seqId: currentSeq,
      id: eventId,
      partId: canonicalPartId,
      sessionId: shortSessionId,
      type: eventType,
      actor: {
        id: actor.id,
        name: actor.name,
        agentId: actor.agentId,
        session: actor.session,
      },
      timestamp,
      token,
      fullText,
      expression,
      card,
      data,
    };

    let buffer = this.eventBuffers.get(canonicalPartId);
    if (!buffer) {
      buffer = [];
      this.eventBuffers.set(canonicalPartId, buffer);
    }
    buffer.push(outboundEvent);
    if (buffer.length > this.bufferSize) {
      buffer.shift();
    }

    this.remember(outboundEvent);

    this.storage.persistEvent(
      "outbound",
      eventId,
      currentSeq,
      canonicalPartId,
      shortSessionId,
      eventType,
      outboundEvent,
      timestamp,
    );

    this.subscribers.emit(canonicalPartId, outboundEvent);

    return { dispose: () => {} };
  }

  public getEventBuffer(sessionId: string): WebOutboundEvent[] {
    const canonicalPartId = this.normalizePartId(sessionId);
    return [...(this.eventBuffers.get(canonicalPartId) || [])];
  }

  private remember(event: EmaInput | WebOutboundEvent) {
    this.messageHistory.set(event.id, event);
    if (this.messageHistory.size > 200) this.messageHistory.delete(this.messageHistory.keys().next().value!);
  }

  private nextSequence(partId: string) {
    const seq = (this.sessionSeqMap.get(partId) ?? 0) + 1;
    this.sessionSeqMap.set(partId, seq);
    return seq;
  }

  // One clock per live World, only while it has readers. Heartbeats are not replayed.
  private updateHeartbeat() {
    if (!this.ctx || this.heartbeatIntervalMs <= 0 || !this.subscribers.eventNames().length) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = undefined;
      return;
    }
    this.heartbeatTimer ??= setInterval(() => {
      const timestamp = Date.now();
      for (const partId of this.subscribers.eventNames()) {
        if (typeof partId !== "string" || !this.subscribers.listenerCount(partId)) continue;
        // Echo the last replayable event. Cursor 0 lets a pre-session reader recover the first message.
        const seqId = this.sessionSeqMap.get(partId) ?? 0;
        this.subscribers.emit(partId, {
          seqId, id: `web_hb_${seqId}_${randomUUID()}`, partId, sessionId: this.extractSessionId(partId),
          type: "heartbeat", actor: { id: "system", name: "WebWorld System" }, timestamp,
        });
      }
    }, this.heartbeatIntervalMs);
  }

  public subscribeSession(
    sessionId: string,
    listener: (event: WebOutboundEvent) => void,
    lastEventId?: number | string,
  ): Disposable {
    return this.listen(sessionId, listener, lastEventId);
  }

  private listen(
    sessionId: string,
    listener: (event: WebOutboundEvent) => void,
    lastEventId?: number | string,
    close?: () => void,
  ): Disposable {
    const partId = this.normalizePartId(sessionId);
    // A reader can arrive before the first message. Never persist a session on GET.
    const update = () => {
      const count = this.subscribers.listenerCount(partId);
      const part = this.sessions.get(partId);
      if (part) part.activeConnections = count;
      this.updateHeartbeat();
    };
    let disposed = false;
    const dispose = () => {
      if (disposed) return;
      disposed = true;
      this.subscribers.off(partId, receive);
      update();
    };
    const receive = (event: WebOutboundEvent | null) => {
      if (disposed) return;
      if (event) {
        try { listener(event); return; }
        catch (error) { console.error(`[WebWorld] Failed to deliver event on ${partId}:`, error); }
      }
      dispose();
      try { close?.(); }
      catch (error) { console.error(`[WebWorld] Failed to close stream on ${partId}:`, error); }
    };
    this.subscribers.on(partId, receive);
    update();
    const after = typeof lastEventId === "number" ? lastEventId : parseInt(lastEventId ?? "", 10);
    if (Number.isFinite(after)) {
      for (const event of this.getEventBuffer(partId)) {
        if (disposed) break;
        if (event.seqId > after) receive(event);
      }
    }
    return { dispose };
  }

  public createSseStream(
    sessionId: string,
    lastEventId?: number | string,
  ): ReadableStream<Uint8Array> {
    const encoder = new TextEncoder();
    let subscription: Disposable;
    return new ReadableStream<Uint8Array>({
      start: controller => {
        controller.enqueue(encoder.encode(": connected to WebWorld SSE stream\n\n"));
        subscription = this.listen(sessionId, event => {
          const type = String(event.type || "message").replace(/[\r\n]+/g, "");
          controller.enqueue(encoder.encode(`id: ${event.seqId}\nevent: ${type}\ndata: ${JSON.stringify(event)}\n\n`));
        }, lastEventId, () => controller.close());
      },
      cancel: () => subscription.dispose(),
    });
  }

  public start(ctx: EmaCtx): Disposable {
    this.ctx = ctx;

    const routeHandles = registerWebWorldRoutes(ctx, {
      routePrefix: this.routePrefix,
      isActive: () => this.ctx !== null,
      companionId: this.companionId,
      companionName: this.companionName,
      ownerId: this.ownerId,
      ownerName: this.ownerName,
      timezone: this.timezone,
      activeSessionsCount: () => this.sessions.size,
      getHistoryItem: (id) => this.messageHistory.get(id),
      listParts: () => this.listParts(),
      getPart: (id) => this.getPart(id),
      unregisterPart: (id) => this.unregisterPart(id),
      normalizePartId: (id) => this.normalizePartId(id),
      extractSessionId: (id) => this.extractSessionId(id),
      getSocialNode: (id) => this.getSocialNode(id),
      listSocialChannels: () => this.listSocialChannels(),
      getSocialChannel: (id) => this.getSocialChannel(id),
      listSocialItems: (ch, refMs) => this.listSocialItems(ch, refMs),
      getSocialItem: (id, refMs) => this.getSocialItem(id, refMs),
      getSocialItemWithReplies: (id, refMs) => this.getSocialItemWithReplies(id, refMs),
      listActions: () => this.listActions(),
      getAction: (name) => this.getAction(name),
      dispatchActionEndpoint: (name, body) => this.dispatchActionEndpoint(name, body, ctx),
      ingest: (payload) => this.ingest(payload),
      ingestMessage: (sid, text, sender, meta) => this.ingestMessage(sid, text, sender, meta),
      ingestTouch: (sid, touch, sender, meta) => this.ingestTouch(sid, touch, sender, meta),
      ingestTelemetry: (sid, tel, sender, meta) => this.ingestTelemetry(sid, tel, sender, meta),
      getEventBuffer: (sid) => this.getEventBuffer(sid),
      createSseStream: (sid, lastId) => this.createSseStream(sid, lastId),
    });

    this.updateHeartbeat();

    return {
      dispose: () => {
        for (const handle of routeHandles) {
          handle.dispose();
        }
        this.dispose();
      },
    };
  }

  public dispose(): void {
    this.ctx = null;
    for (const partId of this.subscribers.eventNames()) {
      if (typeof partId === "string") this.subscribers.emit(partId, null);
    }
    this.storage.dispose();
  }
}
