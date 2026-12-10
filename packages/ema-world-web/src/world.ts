/**
 * @penguinharness/ema-world-web - WebWorld Implementation
 *
 * Web / WebSocket Companion Portal Input and Action Adapter for EverMemoryArchive.
 * Conforms to RFC-0001 (EmaWorld / EmaActor, multi-part topology, transactional input batching)
 * and RFC-0002 (Social Media Channel Architecture, Read-Through SQLite indexing, anchored time).
 */

import {
  EmaWorld,
  assertAgentIdentity,
  createTemporalEnvelope,
  formatAgentRelativeTime,
  type Disposable,
  type EmaActionDoc,
  type EmaActor,
  type EmaChannelItem,
  type EmaCtx,
  type EmaInput,
  type EmaNode,
  type EmaRouteContext,
  type EmaSender,
  type EmaTemporalContext,
  type EmaWorldPart,
  type Id,
} from "@prism-shadow/EverMemoryArchive/world-sdk";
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
  private listeners: Map<string, Set<(event: WebOutboundEvent) => void>> = new Map();
  private messageHistory: Map<string, EmaInput | WebOutboundEvent> = new Map();
  private readonly sseControllers = new Set<ReadableStreamDefaultController<Uint8Array>>();
  private readonly maxSessions = 500;

  private active = false;
  private ctx: EmaCtx | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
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
    routeCtx: EmaRouteContext,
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

    const dummyCtx: EmaCtx = this.ctx || {
      router: routeCtx as unknown as EmaCtx["router"],
      inputBatcher: { push: () => {}, onBatch: () => ({ dispose: () => {} }) },
      registry: { register: () => ({ dispose: () => {} }), get: () => undefined, list: () => [] },
    };

    this.lastCreatedSocialItem = null;
    this.interact(dummyCtx, actor, actionName, {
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
      activeConnections: 0,
    };

    this.sessions.set(canonicalId, newPart);
    this.storage.persistSession(newPart);
    return newPart;
  }

  public unregisterPart(id: string): boolean {
    const canonicalId = this.normalizePartId(id);
    const existed = this.sessions.delete(canonicalId);
    this.eventBuffers.delete(canonicalId);
    this.sessionSeqMap.delete(canonicalId);
    const set = this.listeners.get(canonicalId);
    if (set) {
      set.clear();
      this.listeners.delete(canonicalId);
    }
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

    if (this.messageHistory.size >= 200) {
      const oldest = this.messageHistory.keys().next().value;
      if (oldest) this.messageHistory.delete(oldest);
    }
    this.messageHistory.set(eventId, input);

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

    if (this.ctx) {
      this.ctx.inputBatcher.push(input);
    }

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

    const currentSeq = (this.sessionSeqMap.get(canonicalPartId) ?? 0) + 1;
    this.sessionSeqMap.set(canonicalPartId, currentSeq);

    const eventId = `web_out_${currentSeq}_${Date.now()}`;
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

    if (this.messageHistory.size >= 200) {
      const oldest = this.messageHistory.keys().next().value;
      if (oldest) this.messageHistory.delete(oldest);
    }
    this.messageHistory.set(eventId, outboundEvent);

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

    const sessionListeners = this.listeners.get(canonicalPartId);
    if (sessionListeners && sessionListeners.size > 0) {
      for (const listener of sessionListeners) {
        try {
          listener(outboundEvent);
        } catch (err) {
          console.error(
            `[WebWorld] Error dispatching to session listener on ${canonicalPartId}:`,
            err,
          );
        }
      }
    }

    return { dispose: () => {} };
  }

  public getEventBuffer(sessionId: string): WebOutboundEvent[] {
    const canonicalPartId = this.normalizePartId(sessionId);
    return [...(this.eventBuffers.get(canonicalPartId) || [])];
  }

  public subscribeSession(
    sessionId: string,
    listener: (event: WebOutboundEvent) => void,
    lastEventId?: number | string,
  ): Disposable {
    const canonicalPartId = this.normalizePartId(sessionId);

    // Do NOT auto-persist a brand new SQLite session on read-only SSE subscribe (prevents GET /stream DB-flood DoS).
    const existingPart = this.sessions.get(canonicalPartId);
    if (existingPart) {
      existingPart.activeConnections++;
    }

    let set = this.listeners.get(canonicalPartId);
    if (!set) {
      set = new Set();
      this.listeners.set(canonicalPartId, set);
    }
    set.add(listener);

    let disposed = false;
    const dispose = () => {
      if (disposed) return;
      disposed = true;
      set?.delete(listener);
      if (set && set.size === 0) {
        this.listeners.delete(canonicalPartId);
      }
      if (existingPart && existingPart.activeConnections > 0) {
        existingPart.activeConnections--;
      }
    };

    if (lastEventId !== undefined && lastEventId !== null && lastEventId !== "") {
      const targetSeq =
        typeof lastEventId === "number" ? lastEventId : parseInt(String(lastEventId), 10);
      const buffer = this.eventBuffers.get(canonicalPartId) || [];
      for (const ev of buffer) {
        if (disposed) break;
        if (!isNaN(targetSeq) && ev.seqId > targetSeq) {
          try {
            listener(ev);
          } catch (err) {
            console.error(`[WebWorld] Error during replay to session ${canonicalPartId}:`, err);
            dispose();
            break;
          }
        }
      }
    }

    return { dispose };
  }

  public createSseStream(
    sessionId: string,
    lastEventId?: number | string,
  ): ReadableStream<Uint8Array> {
    const encoder = new TextEncoder();
    let subscription: Disposable | null = null;
    let activeController: ReadableStreamDefaultController<Uint8Array> | null = null;

    const cleanup = () => {
      if (subscription) {
        subscription.dispose();
        subscription = null;
      }
      if (activeController) {
        this.sseControllers.delete(activeController);
        activeController = null;
      }
    };

    return new ReadableStream<Uint8Array>({
      start: (controller) => {
        activeController = controller;
        this.sseControllers.add(controller);
        try {
          controller.enqueue(encoder.encode(": connected to WebWorld SSE stream\n\n"));
        } catch {
          cleanup();
          return;
        }
        subscription = this.subscribeSession(
          sessionId,
          (event) => {
            try {
              const safeType = String(event.type || "message").replace(/[\r\n]+/g, "");
              const payload = `id: ${event.seqId}\nevent: ${safeType}\ndata: ${JSON.stringify(event)}\n\n`;
              controller.enqueue(encoder.encode(payload));
            } catch (err) {
              console.error("[WebWorld] SSE enqueue error:", err);
              cleanup();
              try {
                controller.close();
              } catch {}
            }
          },
          lastEventId,
        );
      },
      cancel: () => {
        cleanup();
      },
    });
  }

  public start(ctx: EmaCtx): Disposable {
    this.active = true;
    this.ctx = ctx;

    const registryHandle = ctx.registry?.register ? ctx.registry.register("web", this) : null;
    const routeHandles = registerWebWorldRoutes(ctx, {
      routePrefix: this.routePrefix,
      isActive: () => this.active,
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
      dispatchActionEndpoint: (name, body, rCtx) => this.dispatchActionEndpoint(name, body, rCtx),
      ingest: (payload) => this.ingest(payload),
      ingestMessage: (sid, text, sender, meta) => this.ingestMessage(sid, text, sender, meta),
      ingestTouch: (sid, touch, sender, meta) => this.ingestTouch(sid, touch, sender, meta),
      ingestTelemetry: (sid, tel, sender, meta) => this.ingestTelemetry(sid, tel, sender, meta),
      getEventBuffer: (sid) => this.getEventBuffer(sid),
      createSseStream: (sid, lastId) => this.createSseStream(sid, lastId),
    });

    if (this.heartbeatIntervalMs > 0) {
      this.heartbeatTimer = setInterval(() => {
        if (!this.active) return;
        const now = Date.now();
        for (const [partId, set] of this.listeners) {
          if (set.size === 0) continue;
          const currentSeq = (this.sessionSeqMap.get(partId) ?? 0) + 1;
          this.sessionSeqMap.set(partId, currentSeq);

          const hb: WebOutboundEvent = {
            seqId: currentSeq,
            id: `web_hb_${currentSeq}_${now}`,
            partId,
            sessionId: this.extractSessionId(partId),
            type: "heartbeat",
            actor: { id: "system", name: "WebWorld System" },
            timestamp: now,
          };

          for (const listener of set) {
            try {
              listener(hb);
            } catch {}
          }
        }
      }, this.heartbeatIntervalMs);
    }

    return {
      dispose: () => {
        this.active = false;
        this.ctx = null;
        if (this.heartbeatTimer) {
          clearInterval(this.heartbeatTimer);
          this.heartbeatTimer = null;
        }
        registryHandle?.dispose();
        for (const handle of routeHandles) {
          handle.dispose();
        }
        this.dispose();
      },
    };
  }

  public recordStudioTurn(params: {
    personaId: string;
    personaName: string;
    userText: string;
    companionText: string;
    timestamp?: number;
  }): void {
    const pid = params.personaId.trim() || "default";
    const pName = params.personaName.trim() || pid;
    const nowMs = params.timestamp ?? Date.now();
    const channelId = `web:chatroom:${pid}`;
    const companionNodeId = `web:person:${pid}`;
    const ownerNodeId = `web:person:${this.ownerId}`;

    this.registerPart({ id: pid, name: `${pName} Studio Chat` });
    this.indexSocialNode({
      id: companionNodeId,
      world: "web",
      node_kind: "person",
      name: pName,
      handle: pid,
      channelIds: [channelId],
      metadata: { personaId: pid },
    });
    this.indexSocialChannel({
      id: channelId,
      world: "web",
      channel_kind: "chatroom",
      ownerNodeId,
      name: `${pName}的聊天室`,
      description: `EMA Studio Web chatroom for ${pName}`,
      linkedChannelIds: [],
      metadata: { sessionId: pid, personaId: pid },
    });
    if (params.userText.trim()) {
      this.indexSocialItem({
        id: `web:studio_u_${pid}_${nowMs}`,
        channelId,
        authorNodeId: ownerNodeId,
        name: this.ownerName,
        content: params.userText.trim(),
        createdAtMs: nowMs,
        metadata: { role: "user", personaId: pid },
      });
    }
    if (params.companionText.trim()) {
      this.indexSocialItem({
        id: `web:studio_c_${pid}_${nowMs + 1}`,
        channelId,
        authorNodeId: companionNodeId,
        name: pName,
        content: params.companionText.trim(),
        createdAtMs: nowMs + 1,
        metadata: { role: "companion", personaId: pid },
      });
    }
  }

  public dispose(): void {
    this.active = false;
    this.ctx = null;
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    for (const ctrl of [...this.sseControllers]) {
      try {
        ctrl.close();
      } catch {}
    }
    this.sseControllers.clear();
    this.listeners.clear();
    this.storage.dispose();
  }
}
