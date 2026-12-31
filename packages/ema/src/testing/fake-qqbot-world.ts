/**
 * @prism-shadow/ema - Protocol-Faithful In-Memory Fake QQBot World
 *
 * Mounts the exact `/world/qqbot/*` HTTP contract onto `SimpleEmaRouter` so agents run
 * real `ema world get/post` CLI calls with zero external QQ gateway traffic, while faithfully
 * reproducing:
 *  - Group `@` mentions vs `@`-free follow-ups inside a real passive reply window
 *  - Outbound bubble recording (message, channel, voice/image metadata, timestamps)
 *  - Channel item history queries (`GET /world/qqbot/channels/:id/items`)
 */

import { EmaWorld, type Disposable, type EmaAttachment, type EmaCtx, type EmaInput } from "#world/interfaces.js";
import { SqliteWorldStore } from "#world/worlds/sqlite-store.js";

export interface FakeQqBotOutboundMessage {
  id: string;
  channelId: string;
  message: string;
  replyToMsgId?: string;
  voiceText?: string;
  emotion?: string;
  proactive?: boolean;
  atMs: number;
  atIso: string;
}

export interface FakeQqBotChannelItem {
  id: string;
  channelId: string;
  direction: "inbound" | "outbound";
  senderId: string;
  senderName: string;
  content: string;
  mentioned?: boolean;
  observerFollowUp?: boolean;
  atMs: number;
  atIso: string;
}

export interface FakeQqBotWorldOptions {
  /** Controllable clock provider (defaults to `Date.now`). */
  now?: () => number;
  /** Default QQ group channel ID mounted at boot. */
  defaultChannelId?: string;
  /** Default persona ID associated with this channel. */
  personaId?: string;
  /** Optional shorter lifetime for tests; otherwise use the World store's default. */
  liveFlowWindowMs?: number;
  /** Optional bot display name recorded on outbound items. */
  botName?: string;
}

export class FakeQqBotWorld extends EmaWorld {
  private readonly nowFn: () => number;
  private readonly defaultChannelId: string;
  private readonly personaId: string;
  private readonly liveFlowWindowMs?: number;
  private readonly botName: string;
  private readonly channels = new Set<string>();
  private readonly itemsByChannel = new Map<string, FakeQqBotChannelItem[]>();
  private readonly outbound: FakeQqBotOutboundMessage[] = [];
  private readonly windows = new SqliteWorldStore(":memory:", "qqbot");
  private seq = 0;

  constructor(options: FakeQqBotWorldOptions = {}) {
    super();
    this.nowFn = options.now ?? (() => Date.now());
    this.defaultChannelId = options.defaultChannelId ?? "qqbot:group:TEST_GROUP_001";
    this.personaId = options.personaId ?? "test-persona";
    this.liveFlowWindowMs = options.liveFlowWindowMs;
    this.botName = options.botName ?? "大肥鱼";
    this.channels.add(this.defaultChannelId);
  }

  override interact(): Disposable {
    // Outbound interactions are dispatched via `/world/qqbot/actions/message.post`.
    return { dispose: () => {} };
  }

  override start(ctx: EmaCtx): Disposable {
    const disposables: Disposable[] = [];

    disposables.push(
      ctx.router.serve(
        "/world/qqbot/status",
        () => ({
          ok: true,
          world: "qqbot",
          mode: "fake-behavioral-test",
          ready: true,
          channels: [...this.channels],
          outboundCount: this.outbound.length,
        }),
        "FakeQQBotWorld status endpoint for isolated behavioral tests",
      ),
    );

    disposables.push(
      ctx.router.serve(
        "/world/qqbot/channels",
        () => ({
          channels: [...this.channels].map((id) => ({
            id,
            scope: id.startsWith("qqbot:c2c:") ? "c2c" : "group",
            itemCount: (this.itemsByChannel.get(id) ?? []).length,
            passiveWindowOpen: this.isPassiveReplyWindowOpen(id),
          })),
        }),
        "Lists known FakeQQBotWorld channels",
      ),
    );

    disposables.push(
      ctx.router.serve(
        "/world/qqbot/channels/:channelId/items",
        (req) => {
          const channelId = decodeURIComponent(req.params.channelId || this.defaultChannelId);
          const limit = Math.max(1, Math.min(100, Number(req.query.get("limit") || 20)));
          const items = (this.itemsByChannel.get(channelId) ?? []).slice(-limit);
          return {
            channelId,
            items,
          };
        },
        "Reads recent channel items in FakeQQBotWorld",
      ),
    );

    disposables.push(
      ctx.router.serve(
        "/world/qqbot/actions/message.post",
        (req) => {
          const body = (req.body ?? {}) as Record<string, unknown>;
          const channelId = String(body.channel || body.channelId || this.defaultChannelId).trim();
          const message = String(body.message ?? body.text ?? "").trim();
          const voiceText = typeof body.voice === "string" ? body.voice.trim() : undefined;
          const emotion = typeof body.emotion === "string" ? body.emotion.trim() : undefined;
          const replyToMsgId =
            typeof body.replyToMsgId === "string"
              ? body.replyToMsgId
              : typeof body.reply_to_msg_id === "string"
                ? body.reply_to_msg_id
                : undefined;
          const proactive = body.proactive === true;

          if (!message && !voiceText) {
            return { ok: false, error: "message or voice is required" };
          }

          const atMs = this.nowFn();
          if (!this.windows.consumeReplyWindow(channelId, atMs, replyToMsgId) && (!proactive || voiceText)) {
            return { ok: false, error: "No active passive reply window" };
          }
          const id = `fake_qq_out_${++this.seq}`;
          const rec: FakeQqBotOutboundMessage = {
            id,
            channelId,
            message: message || `[语音: ${voiceText}]`,
            ...(replyToMsgId ? { replyToMsgId } : {}),
            ...(voiceText ? { voiceText } : {}),
            ...(emotion ? { emotion } : {}),
            ...(proactive ? { proactive } : {}),
            atMs,
            atIso: new Date(atMs).toISOString(),
          };

          this.channels.add(channelId);
          this.outbound.push(rec);
          this.appendChannelItem({
            id,
            channelId,
            direction: "outbound",
            senderId: this.personaId,
            senderName: this.botName,
            content: rec.message,
            atMs,
            atIso: rec.atIso,
          });

          return {
            ok: true,
            messageId: id,
            channelId,
            id,
            channel: channelId,
            message: rec.message,
            sentAt: rec.atIso,
          };
        },
        "Posts a recorded outbound bubble to FakeQQBotWorld (zero real QQ traffic)",
      ),
    );

    return {
      dispose: () => {
        for (let i = disposables.length - 1; i >= 0; i--) {
          disposables[i].dispose();
        }
        this.windows.close();
      },
    };
  }

  private appendChannelItem(item: FakeQqBotChannelItem): void {
    const arr = this.itemsByChannel.get(item.channelId) ?? [];
    arr.push(item);
    if (arr.length > 200) arr.splice(0, arr.length - 200);
    this.itemsByChannel.set(item.channelId, arr);
  }

  isPassiveReplyWindowOpen(channelId = this.defaultChannelId, nowMs = this.nowFn()): boolean {
    return !!this.windows.getActiveReplyWindow(channelId, nowMs);
  }

  /**
   * Injects an inbound group (or C2C) message and evaluates whether it is forwarded to the
   * companion agent (`forwarded: true`) or silently dropped (`forwarded: false`) when non-`@`
   * outside the passive reply window.
   */
  injectGroupMessage(params: {
    channelId?: string;
    senderId?: string;
    senderName?: string;
    content: string;
    mentioned?: boolean;
    attachments?: EmaAttachment[];
    nowMs?: number;
  }): { forwarded: boolean; observerFollowUp: boolean; input: EmaInput } {
    const channelId = params.channelId ?? this.defaultChannelId;
    const nowMs = params.nowMs ?? this.nowFn();
    const senderId = params.senderId ?? "user_primary";
    const senderName = params.senderName ?? "测试用户";
    const isC2c = channelId.startsWith("qqbot:c2c:");
    const mentioned = isC2c ? true : (params.mentioned ?? true);
    const id = `fake_qq_in_${++this.seq}`;

    this.channels.add(channelId);

    if (mentioned) this.windows.recordReplyWindow(channelId, id, this.liveFlowWindowMs, nowMs);
    const observerFollowUp = !mentioned && this.isPassiveReplyWindowOpen(channelId, nowMs);
    const forwarded = mentioned || observerFollowUp;

    this.appendChannelItem({
      id,
      channelId,
      direction: "inbound",
      senderId,
      senderName,
      content: params.content,
      mentioned,
      observerFollowUp,
      atMs: nowMs,
      atIso: new Date(nowMs).toISOString(),
    });

    const input: EmaInput = {
      id,
      world: "qqbot",
      partId: channelId,
      sender: { id: senderId, name: senderName },
      content: params.content,
      timestamp: nowMs,
      ...(params.attachments?.length ? { attachments: params.attachments } : {}),
      metadata: {
        mentioned,
        observerFollowUp,
        targetPersona: this.personaId,
      },
    };

    return { forwarded, observerFollowUp, input };
  }

  getOutboundMessages(channelId?: string): FakeQqBotOutboundMessage[] {
    if (!channelId) return [...this.outbound];
    return this.outbound.filter((m) => m.channelId === channelId);
  }

  getOutboundMessagesSince(startIndex: number, channelId?: string): FakeQqBotOutboundMessage[] {
    const slice = this.outbound.slice(startIndex);
    if (!channelId) return slice;
    return slice.filter((m) => m.channelId === channelId);
  }

  getOutboundCount(): number {
    return this.outbound.length;
  }

  clearOutbound(): void {
    this.outbound.length = 0;
  }
}
