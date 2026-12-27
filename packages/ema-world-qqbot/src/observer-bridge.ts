/**
 * @penguinharness/ema-world-qqbot - SnowLuma / OneBot 11 Observer Bridge
 *
 * Encapsulates marketface sticker enrichment, ephemeral opt-in group chatter ring buffer,
 * and `@`-free live-flow follow-up forwarding.
 */

import crypto from "node:crypto";
import { QQParty } from "./party.js";
import { worldSpeaker, type ContextHandle, type ContextSink, type PartyAttention } from "@prism-shadow/EverMemoryArchive/world-sdk";
import { BoundFlowPairs } from "./flow-pairs.js";
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import type {
  EmaAttachment,
  EmaInput,
  SqliteWorldStore,
  StoredObserverFace,
} from "@prism-shadow/EverMemoryArchive/world-sdk";
import {
  ObserverGroupContextBuffer,
  type ObserverGroupContextMessage,
  QQBOT_OBSERVER_WAITING_NOTE,
  QQBOT_OFFICIAL_FACE_LIMIT_WARNING,
  extractObserverFacesFromPushPayload,
  extractObserverGroupMessageFromPushPayload,
} from "./observer.js";
import { OneBotWsObserver } from "./observer-ws.js";
import {
  hasRecentFlowMessage,
  normalizeFlowDedupeText,
  parseQQBotChannelId,
  recordRecentFlowMessage,
  verifyObserverTokenValue,
  type LiveFlowChannelState,
  type QQBotWorldConfig,
  type QQBotWorldOptions,
} from "./world-helpers.js";

export interface QQBotObserverBridgeDeps {
  readonly party?: QQBotWorldOptions["party"];
  readonly getConfig: () => QQBotWorldConfig;
  readonly store: SqliteWorldStore;
  readonly now: () => number;
  readonly liveFlowByChannel: Map<string, LiveFlowChannelState>;
  readonly observerWebSocketFactory?: (url: string) => WebSocket;
  readonly onObserverFaceLateMatch?: QQBotWorldOptions["onObserverFaceLateMatch"];
  readonly onError?: (err: Error) => void;
  readonly onLiveFlowInbound: (input: EmaInput, groupOpenId: string, nowMs: number) => void;
}

type PendingObservation = { channel: string; sender: string; retry?: () => void };

function observerSender(channel: string, message: ObserverGroupContextMessage) {
  const id = "obs:" + message.userId;
  return { id, name: worldSpeaker("qqbot", channel, id, message.senderName) };
}

export class QQBotObserverBridge {
  readonly wsObserver: OneBotWsObserver;
  private readonly deps: QQBotObserverBridgeDeps;
  private readonly observerContext = new ObserverGroupContextBuffer(undefined,
    item => this.contextHandles.get(item)?.release?.());
  private readonly boundPairs = new BoundFlowPairs();
  private readonly contextHandles = new WeakMap<object, ContextHandle>();
  private contextSink?: ContextSink;
  bindContextPerception(sink: ContextSink) { this.contextSink = sink; }
  private readonly party: QQParty;
  private readonly seenObserverFlowIds = new Map<string, true | PendingObservation>();
  private observerPushCount = 0;
  private observerLiveFlowForwardedCount = 0;

  constructor(deps: QQBotObserverBridgeDeps) {
    this.deps = deps;
    this.party = new QQParty(deps.party);
    const cfg = deps.getConfig();
    this.wsObserver = new OneBotWsObserver({
      wsUrl: cfg.observerWsUrl,
      accessToken: cfg.observerToken,
      getAccessToken: () => deps.getConfig().observerToken,
      knownGroups: cfg.observerGroups,
      onEvent: (ev) => {
        const wsStatus = this.wsObserver.getStatus();
        const curCfg = deps.getConfig();
        const authenticatedSource =
          wsStatus.mode === "reverse-ws"
            ? Boolean(curCfg.observerToken?.trim())
            : wsStatus.mode === "forward-ws"
              ? Boolean(curCfg.observerWsUrl?.trim())
              : false;
        this.ingestObserverPush(ev, { authenticatedSource });
      },
      onError: (err) => deps.onError?.(err),
      webSocketFactory: deps.observerWebSocketFactory,
    });
  }

  start(): void {
    this.wsObserver.start();
  }

  /** Called only after the official record and passive reply window are durable. */
  pairOfficial(input: EmaInput, now: number): boolean {
    const ids = this.deps.getConfig().observerUserMap;
    const id = input.sender.id;
    if (!ids || !id || !Object.hasOwn(ids, id)) return false;
    return this.boundPairs.accept(input.partId, ids[id], input.content, input.timestamp, now);
  }

  dispose(): void {
    this.observerContext.clear();
    this.contextSink = undefined;
    this.seenObserverFlowIds.clear();
    this.boundPairs.dispose();
    this.party.dispose();
    this.wsObserver.dispose();
  }

  get isWsConnected(): boolean {
    return this.wsObserver.isConnected;
  }

  handleWsUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): boolean {
    return this.wsObserver.handleHttpUpgrade(req, socket, head);
  }

  verifyToken(headers?: Headers, query?: URLSearchParams, rawBody?: string): boolean {
    return verifyObserverTokenValue(this.deps.getConfig().observerToken, headers, query, rawBody);
  }

  async refreshFacesFromWs(options: { groupId?: string; count?: number } = {}): Promise<number> {
    if (!this.wsObserver.isConnected) return 0;
    const wsStatus = this.wsObserver.getStatus();
    const targetGroups = new Set<string>();
    if (options.groupId?.trim()) {
      targetGroups.add(options.groupId.trim());
    } else {
      for (const g of wsStatus.observedGroups) targetGroups.add(g);
      for (const g of this.deps.getConfig().observerGroups ?? []) {
        if (g.trim()) targetGroups.add(g.trim());
      }
      const recent = this.deps.store.queryObserverFacesAfter({ afterTimestamp: 0, limit: 50 });
      for (const f of recent.faces) {
        if (f.groupId) targetGroups.add(f.groupId);
      }
    }
    if (targetGroups.size === 0) return 0;

    let added = 0;
    const nowMs = this.deps.now();
    for (const gid of targetGroups) {
      let messages: Array<Record<string, unknown>>;
      try {
        messages = await this.wsObserver.fetchGroupHistory(gid, { count: options.count ?? 15 });
      } catch {
        continue;
      }
      for (const msg of messages) {
        const normalizedPayload: Record<string, unknown> = {
          ...msg,
          post_type: typeof msg.post_type === "string" ? msg.post_type : "message",
          message_type: typeof msg.message_type === "string" ? msg.message_type : "group",
          group_id: msg.group_id ?? gid,
        };
        this.maybeRecordGroupContext(normalizedPayload, nowMs, true);
        const extracted = extractObserverFacesFromPushPayload(normalizedPayload, nowMs);
        for (const face of extracted) {
          const existing = this.deps.store.findRecentObserverFace({
            summary: face.summary,
            aroundTimestamp: face.eventTime,
            windowMs: 5_000,
          });
          if (existing && existing.url === face.url && existing.sourceMsgId === face.sourceMsgId) {
            continue;
          }
          this.deps.store.recordObserverFace(face, { nowMs });
          added += 1;
        }
      }
    }
    return added;
  }

  async ensureBatchFacesEnriched(batch: ReadonlyArray<EmaInput>): Promise<EmaInput[]> {
    const nowMs = this.deps.now();
    const contextLimit = this.getEffectiveObserverContextLimit();
    // The official and paired observer IDs are different namespaces. Export
    // only an ordinal within this batch, never the mapping itself.
    const links = this.deps.getConfig().observerUserMap;
    const slots = new Map<string, number>();
    const labels = links && batch.length > 1 ? batch.map(m => {
      const id = m.sender.id;
      const key = m.metadata?.observerFollowUp === true ? id
        : Object.hasOwn(links, id) ? "obs:" + links[id] : "official:" + id;
      if (!slots.has(key)) slots.set(key, slots.size + 1);
      return slots.get(key)!;
    }) : undefined;
    let anyNeedsFaceEnrich = false;
    for (const item of batch) {
      const labels = Array.isArray(item.metadata?.rawMarketFaceLabels)
        ? (item.metadata.rawMarketFaceLabels as unknown[]).map(String)
        : [];
      if (labels.length > 0 && (!item.attachments || item.attachments.length === 0)) {
        anyNeedsFaceEnrich = true;
        break;
      }
    }

    let wsRefreshed = false;
    const enriched: EmaInput[] = [];
    for (let idx = 0; idx < batch.length; idx++) {
      const item = batch[idx];
      let nextItem = item;
      if (anyNeedsFaceEnrich) {
        const labels = Array.isArray(item.metadata?.rawMarketFaceLabels)
          ? (item.metadata.rawMarketFaceLabels as unknown[]).map(String)
          : [];
        if (labels.length > 0 && (!item.attachments || item.attachments.length === 0)) {
          const nextAttachments: EmaAttachment[] = [];
          const seenUrls = new Set<string>();
          for (const label of labels) {
            let matched = this.deps.store.findRecentObserverFace({
              summary: label,
              aroundTimestamp: item.timestamp,
              windowMs: 25_000,
              channelId: item.partId,
            });
            if (!matched && !wsRefreshed && this.wsObserver.isConnected) {
              wsRefreshed = true;
              await this.refreshFacesFromWs().catch(() => {});
              matched = this.deps.store.findRecentObserverFace({
                summary: label,
                aroundTimestamp: item.timestamp,
                windowMs: 25_000,
                channelId: item.partId,
              });
            }
            if (matched && !seenUrls.has(matched.url)) {
              seenUrls.add(matched.url);
              this.deps.store.markObserverFaceMatched(matched.seq, item.id);
              const att: EmaAttachment = {
                kind: "sticker",
                url: matched.url,
                mimeType: matched.url.endsWith(".gif") ? "image/gif" : "image/png",
                fileName: `${label}.png`,
                platformRef: matched.packageId
                  ? `mface:${matched.packageId}:${matched.emojiId ?? ""}`
                  : "observer_mface",
              };
              nextAttachments.push(att);
              this.deps.store.appendMessageAttachments(item.id, [att]);
            }
          }
          if (nextAttachments.length > 0) {
            nextItem = { ...nextItem, attachments: nextAttachments };
          }
        }
      }

      if (idx === 0 && contextLimit > 0) {
        const parsedCh = parseQQBotChannelId(nextItem.partId);
        if (parsedCh?.scope === "group") {
          const obsGroupId = this.resolveObserverGroupIdForOfficialGroup(
            nextItem.partId,
            parsedCh.openId,
          );
          if (obsGroupId) {
            const links = this.deps.getConfig().observerUserMap;
            const sender = nextItem.sender?.id ?? "";
            const excludeUserId = sender.startsWith("obs:") ? sender.slice(4)
              : links && Object.hasOwn(links, sender) ? links[sender] : "";
            const recent = this.observerContext.getRecent({
              groupId: obsGroupId,
              limit: contextLimit,
              beforeMs: nextItem.timestamp + 2_000,
              nowMs,
              excludeText: nextItem.content,
              ...(links ? { excludeUserId } : {}),
            });
            if (recent.length > 0) {
              nextItem = {
                ...nextItem,
                metadata: {
                  ...(nextItem.metadata ?? {}),
                  recentGroupContext: recent.map(m => {
                    const line = {
                      sender: observerSender(nextItem.partId, m).name,
                      ...(m.partyAudience === "member" ? { audience: "member" } : {}),
                      text: m.text,
                      eventTime: m.eventTime,
                    };
                    this.contextHandles.get(m)?.bind(line);
                    return line;
                  }),
                },
              };
            }
          }
        }
      }

      if (labels) nextItem = { ...nextItem, metadata: { ...nextItem.metadata, partySlot: labels[idx] } };
      enriched.push(nextItem);
    }
    return enriched;
  }

  getStatus(): {
    configured: boolean;
    active: boolean;
    pushEndpoint: string;
    wsEndpoint: string;
    queryEndpoint: string;
    pushCount: number;
    cachedFacesCount: number;
    contextEnabled: boolean;
    botUserBound: boolean;
    pairedFlowEnabled: boolean;
    party: ReturnType<QQParty["status"]>;
    contextBufferedMessagesCount: number;
    liveFlowForwardedCount: number;
    lastPushAt: number | null;
    ws: ReturnType<OneBotWsObserver["getStatus"]>;
    warning: string | null;
  } {
    const cfg = this.deps.getConfig();
    const stats = this.deps.store.getObserverStats();
    const ctxEnabled = this.getEffectiveObserverContextLimit() > 0;
    const ctxStats = ctxEnabled ? this.observerContext.getStats(this.deps.now()) : { messageCount: 0 };
    const ws = this.wsObserver.getStatus();
    const configured = Boolean(cfg.observerToken?.trim() || cfg.observerWsUrl?.trim());
    const active = ws.connected || this.observerPushCount > 0 || stats.lastPushAt !== null;
    const warning = active
      ? null
      : configured
        ? QQBOT_OBSERVER_WAITING_NOTE
        : QQBOT_OFFICIAL_FACE_LIMIT_WARNING;
    return {
      configured,
      active,
      pushEndpoint: "/world/qqbot/observer/push",
      wsEndpoint: "/world/qqbot/observer/ws",
      queryEndpoint: "/world/qqbot/observer/faces",
      pushCount: this.observerPushCount,
      cachedFacesCount: stats.cachedFacesCount,
      contextEnabled: ctxEnabled,
      botUserBound: Boolean(cfg.observerBotUserId),
      pairedFlowEnabled: ctxEnabled && Boolean(cfg.observerUserMap),
      party: this.party.status(cfg, ctxEnabled),
      contextBufferedMessagesCount: ctxStats.messageCount,
      liveFlowForwardedCount: this.observerLiveFlowForwardedCount,
      lastPushAt: stats.lastPushAt,
      ws,
      warning,
    };
  }

  ingestObserverPush(
    body: unknown,
    options?: { authenticatedSource?: boolean },
  ): StoredObserverFace[] {
    const nowMs = this.deps.now();
    this.observerPushCount += 1;
    const authenticatedSource =
      options?.authenticatedSource ?? Boolean(this.deps.getConfig().observerToken?.trim());
    this.maybeRecordGroupContext(body, nowMs, authenticatedSource);
    const extracted = extractObserverFacesFromPushPayload(body, nowMs);
    const saved: StoredObserverFace[] = [];
    for (const face of extracted) {
      const record = this.deps.store.recordObserverFace(face, { nowMs });
      saved.push(record);

      const pendingMsg = this.deps.store.findRecentUnmatchedFaceMessage({
        summary: record.summary,
        aroundTimestamp: record.eventTime,
        windowMs: 20_000,
        url: record.url,
      });
      if (pendingMsg) {
        const attachment: EmaAttachment = {
          kind: "sticker",
          url: record.url,
          mimeType: record.url.endsWith(".gif") ? "image/gif" : "image/png",
          fileName: `${record.summary}.png`,
          platformRef: record.packageId
            ? `mface:${record.packageId}:${record.emojiId ?? ""}`
            : "observer_mface",
        };
        this.deps.store.appendMessageAttachments(pendingMsg.itemId, [attachment]);
        this.deps.store.markObserverFaceMatched(record.seq, pendingMsg.itemId);
        record.matchedMsgId = pendingMsg.itemId;
        if (this.deps.onObserverFaceLateMatch) {
          Promise.resolve(
            this.deps.onObserverFaceLateMatch({
              messageId: pendingMsg.itemId,
              channelId: pendingMsg.channelId,
              senderId: pendingMsg.senderId,
              senderName: pendingMsg.senderName,
              summary: record.summary,
              attachment,
              timestamp: record.eventTime,
              targetPersona: pendingMsg.targetPersona,
            }),
          ).catch((err) => {
            console.error("[EMA QQBot] Error in onObserverFaceLateMatch:", err);
          });
        }
      }
    }
    return saved;
  }

  private getEffectiveObserverContextLimit(): number {
    const raw = this.deps.getConfig().observerContextMessages ?? 0;
    if (!Number.isInteger(raw) || raw <= 0) {
      this.observerContext.clear();
      return 0;
    }
    const allowed = this.getAllowedObserverGroupIds();
    if (allowed.size === 0) {
      this.observerContext.clear();
      return 0;
    }
    return Math.min(raw, 15);
  }

  private getAllowedObserverGroupIds(): Set<string> {
    const allowed = new Set<string>();
    const map = this.deps.getConfig().observerGroupMap;
    if (map && typeof map === "object") {
      for (const target of Object.values(map)) {
        const clean = typeof target === "string" ? target.trim() : "";
        if (clean) allowed.add(clean);
      }
    }
    return allowed;
  }

  private maybeRecordGroupContext(
    body: unknown,
    nowMs: number,
    authenticatedSource: boolean,
  ): void {
    const limit = this.getEffectiveObserverContextLimit();
    if (limit <= 0 || !authenticatedSource) return;
    const allowedGroups = this.getAllowedObserverGroupIds();
    if (allowedGroups.size === 0) return;
    const ctxMsg = extractObserverGroupMessageFromPushPayload(body, nowMs);
    if (!ctxMsg || !allowedGroups.has(ctxMsg.groupId)) return;
    // An observer can see our own post before the REST acknowledgement arrives.
    // Never let that echo create a user turn, cancel a burst, or enter the recap.
    const cfg = this.deps.getConfig();
    const channel = this.resolveOfficialChannelForObserverGroup(ctxMsg.groupId)?.channelId;
    const attention = channel ? this.party.observe(cfg, channel, ctxMsg, body, nowMs) : undefined;
    if (ctxMsg.userId === cfg.observerBotUserId) return;
    if (attention?.action === "context" && attention.reason === "addressed_elsewhere")
      ctxMsg.partyAudience = "member";
    let stored:object|undefined;
    if (attention?.action !== "context" || attention.reason !== "stale")
      this.observerContext.record(ctxMsg, nowMs, item=>{stored=item;});
    this.maybeForwardLiveFlow(ctxMsg, body, nowMs, attention, stored);
  }

  private resolveOfficialChannelForObserverGroup(
    observerGroupId: string,
  ): { channelId: string; groupOpenId: string } | null {
    const map = this.deps.getConfig().observerGroupMap;
    if (!map || typeof map !== "object") return null;
    for (const [k, v] of Object.entries(map)) {
      if (typeof v === "string" && v.trim() === observerGroupId) {
        const cleanKey = k.trim();
        if (cleanKey.startsWith("qqbot:group:")) {
          return { channelId: cleanKey, groupOpenId: cleanKey.slice("qqbot:group:".length) };
        }
        return { channelId: `qqbot:group:${cleanKey}`, groupOpenId: cleanKey };
      }
    }
    return null;
  }

  private maybeForwardLiveFlow(
    ctxMsg: ObserverGroupContextMessage,
    rawBody: unknown,
    nowMs: number,
    attention?: PartyAttention,
    stored?: object,
  ): void {
    const mapped = this.resolveOfficialChannelForObserverGroup(ctxMsg.groupId);
    if (!mapped) return;

    // Mechanism-only gate: forward whenever QQ's real persistent 60-min passive reply window is open
    // (survives server restarts; no artificial 8-minute timer or closing-cue regex deafening).
    const activeWindow = this.deps.store.getActiveReplyWindow(mapped.channelId, nowMs);
    if (!activeWindow) {
      // Never manufacture a dispatch, alter a reply window or cancel a
      // scheduler. Only observe authenticated, newly buffered, linked speech.
      if (!stored || !this.contextSink || attention?.action==="context") return;
      const cfg=this.deps.getConfig();
      if (!cfg.observerBotUserId || !ctxMsg.userId || !ctxMsg.messageId ||
          !Object.values(cfg.observerUserMap??{}).includes(ctxMsg.userId)) return;
      const raw=(rawBody && typeof rawBody==="object" ? rawBody : {}) as Record<string,unknown>;
      if (raw.self_id!==undefined && String(raw.self_id)===ctxMsg.userId ||
          Array.isArray(raw.message) && raw.message.some(x=>x?.type==="at") ||
          typeof raw.raw_message==="string" && /\[CQ:at,/i.test(raw.raw_message))return;
      const key="msg:"+ctxMsg.groupId+":"+ctxMsg.messageId;
      if(this.seenObserverFlowIds.has(key))return;
      try {
        const receipt=this.contextSink({channel:mapped.channelId,sender:"obs:"+ctxMsg.userId,reason:"reply-unavailable"});
        if(!receipt)return;
        this.contextHandles.set(stored,receipt);
        const confirmed=()=>{
          this.remember(key);
          // A matching official message may already have arrived during the IPC call.
          const {groupId,messageId}=ctxMsg;
          this.boundPairs.accept(mapped.channelId,ctxMsg.userId,ctxMsg.text,ctxMsg.eventTime,nowMs,undefined,()=>{
            receipt.supersede();
            this.observerContext.forget(groupId,messageId);
          });
        };
        if(!receipt.accepted)return confirmed();
        const pending:PendingObservation={channel:mapped.channelId,sender:ctxMsg.userId};
        this.remember(key,pending);
        void receipt.accepted.catch(()=>false).then(accepted=>{
          if(this.seenObserverFlowIds.get(key)!==pending)return;
          if(accepted)return confirmed();
          this.seenObserverFlowIds.delete(key);
          this.contextHandles.delete(stored);
          pending.retry?.();
        }).catch(error=>this.deps.onError?.(error));
      } catch { /* context is still valid when telemetry is offline */ }
      return;
    }

    let flow: LiveFlowChannelState | undefined = this.deps.liveFlowByChannel.get(mapped.channelId);
    if (!flow) {
      flow = {
        channelId: mapped.channelId,
        groupOpenId: mapped.groupOpenId,
        lastAtMs: nowMs,
        lastBotReplyMs: 0,
        lastOfficialText: "",
        lastBotReplyText: "",
        closingCueSeen: false,
      };
      this.deps.liveFlowByChannel.set(mapped.channelId, flow);
    }

    const raw = (rawBody && typeof rawBody === "object" ? rawBody : {}) as Record<string, any>;
    if (
      raw.user_id !== undefined &&
      raw.self_id !== undefined &&
      String(raw.user_id) === String(raw.self_id)
    ) {
      return;
    }

    const content = (ctxMsg.text || "").trim();
    if (!content) return;

    const hasExplicitAtSegment =
      Array.isArray(raw.message) &&
      raw.message.some((seg: any) => seg && typeof seg === "object" && seg.type === "at");
    const rawMsgStr = typeof raw.raw_message === "string" ? raw.raw_message : "";
    if (hasExplicitAtSegment || /\[CQ:at,/i.test(rawMsgStr)) {
      return;
    }

    if (
      !this.deps.getConfig().observerBotUserId &&
      flow.lastBotReplyText &&
      nowMs - flow.lastBotReplyMs <= 20_000 &&
      content === flow.lastBotReplyText
    ) {
      return;
    }

    const normContent = normalizeFlowDedupeText(content);
    const bound = this.deps.getConfig().observerUserMap;
    if (!bound && (
      (flow.lastOfficialText &&
        nowMs - flow.lastAtMs <= 8_000 &&
        normalizeFlowDedupeText(flow.lastOfficialText) === normContent) ||
      hasRecentFlowMessage(flow.recentOfficialMessages, normContent, nowMs, 8_000)
    )) {
      return;
    }

    const dedupeKey = ctxMsg.messageId
      ? `msg:${ctxMsg.groupId}:${ctxMsg.messageId}`
      : `txt:${ctxMsg.groupId}:${ctxMsg.userId}:${Math.floor(nowMs / 2000)}:${content.slice(0, 40)}`;
    const seen = this.seenObserverFlowIds.get(dedupeKey);
    if (seen) {
      if (attention?.action !== "context" && bound && Object.values(bound).includes(ctxMsg.userId)) {
        if (stored) this.observerContext.forget(ctxMsg.groupId, ctxMsg.messageId);
        // Hold only a fresh, authenticated delivery, never the closed-window original.
        if (seen === true || seen.channel !== mapped.channelId || seen.sender !== ctxMsg.userId) return;
        seen.retry ??= () => {
          const cfg = this.deps.getConfig();
          if (!cfg.observerBotUserId || cfg.observerBotUserId === ctxMsg.userId ||
              !Object.values(cfg.observerUserMap ?? {}).includes(ctxMsg.userId) ||
              !this.getEffectiveObserverContextLimit() ||
              this.resolveOfficialChannelForObserverGroup(ctxMsg.groupId)?.channelId !== seen.channel) return;
          // Re-evaluate audience, freshness and the live reply window after IPC.
          const now = this.deps.now();
          const current = this.party.observe(cfg, seen.channel, ctxMsg, rawBody, now);
          this.maybeForwardLiveFlow(ctxMsg, rawBody, now, current);
        };
      }
      return;
    }
    this.remember(dedupeKey);

    // Never queue a positive reply-to-peer or stale replay as new user input:
    // otherwise even a silent turn cancels an arrangement and advances the watermark.
    if (attention?.action === "context") {
      this.party.count(attention);
      return;
    }
    flow.recentObserverMessages = recordRecentFlowMessage(
      flow.recentObserverMessages,
      normContent,
      nowMs,
    );

    if (
      /(晚安|去睡了|睡啦|先去忙|去忙了|忙去了|回头聊|下次聊|拜拜|先撤了|先下了)/i.test(content)
    ) {
      flow.closingCueSeen = true;
    } else {
      flow.lastAtMs = nowMs;
    }

    const obsInput: EmaInput = {
      id: `obs_flow_${ctxMsg.messageId || nowMs}_${crypto.randomBytes(2).toString("hex")}`,
      world: "qqbot",
      partId: mapped.channelId,
      sender: observerSender(mapped.channelId, ctxMsg),
      content,
      timestamp: nowMs,
      metadata: {
        eventType: "OBSERVER_LIVE_FLOW",
        observerFollowUp: true,
        ...(attention && attention.audience !== "unspecified" ? { partyAudience: attention.audience } : {}),
        observerGroupId: ctxMsg.groupId,
        groupOpenId: mapped.groupOpenId,
        ...(flow.targetPersona ? { targetPersona: flow.targetPersona } : {}),
      },
    };

    const forward = () => {
      if (attention) this.party.count(attention);
      this.observerLiveFlowForwardedCount += 1;
      this.deps.onLiveFlowInbound(obsInput, mapped.groupOpenId, nowMs);
    };
    if (bound && Object.values(bound).includes(ctxMsg.userId)) {
      // Already represented as input, or about to be delivered by one of the two paths.
      this.observerContext.forget(ctxMsg.groupId, ctxMsg.messageId);
      if (this.boundPairs.accept(mapped.channelId, ctxMsg.userId, content, ctxMsg.eventTime, nowMs, forward)) return;
    }
    forward();
  }

  private remember(key:string, state:true | PendingObservation=true){
    this.seenObserverFlowIds.set(key,state);
    if (this.seenObserverFlowIds.size > 300) {
      const oldest = this.seenObserverFlowIds.keys().next().value;
      if (oldest) this.seenObserverFlowIds.delete(oldest);
    }
  }

  private resolveObserverGroupIdForOfficialGroup(
    channelId: string,
    groupOpenId: string,
  ): string | null {
    const map = this.deps.getConfig().observerGroupMap;
    if (!map) return null;
    if (Object.hasOwn(map, channelId) && map[channelId].trim()) {
      return map[channelId].trim();
    }
    if (groupOpenId && Object.hasOwn(map, groupOpenId) && map[groupOpenId].trim()) {
      return map[groupOpenId].trim();
    }
    return null;
  }
}
