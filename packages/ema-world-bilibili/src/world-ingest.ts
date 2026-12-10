import type { EmaCtx, EmaInput } from "@prism-shadow/EverMemoryArchive/world-sdk";
import type { BilibiliLiveRawEvent, BilibiliRawComment, BilibiliRawDm } from "./types.js";
import type { BilibiliSocialStore } from "./world-social-store.js";

export interface BilibiliInboundIngestorOptions {
  ownerUid?: string;
  passive: boolean;
  videoTargets: string[];
  dmTargets: string[];
  spamKeywords: string[];
  filterEntryNotices: boolean;
  commentFetcher?: (
    targetId: string,
    limit?: number,
  ) => Promise<BilibiliRawComment[]> | BilibiliRawComment[];
  dmFetcher?: (mid: string, limit?: number) => Promise<BilibiliRawDm[]> | BilibiliRawDm[];
  socialStore: BilibiliSocialStore;
  isActive: () => boolean;
  getRuntimeCtx: () => EmaCtx | null;
}

/**
 * Handles inbound Bilibili live stream events, video/opus comments, and fan DM polling,
 * maintaining bounded recent-event ring buffers and anti-spam / burst deduplication.
 */
export class BilibiliInboundIngestor {
  private readonly ownerUid?: string;
  private readonly passive: boolean;
  private readonly videoTargets: string[];
  private readonly dmTargets: string[];
  private readonly spamKeywords: string[];
  private readonly filterEntryNotices: boolean;
  private readonly commentFetcher?: (
    targetId: string,
    limit?: number,
  ) => Promise<BilibiliRawComment[]> | BilibiliRawComment[];
  private readonly dmFetcher?: (
    mid: string,
    limit?: number,
  ) => Promise<BilibiliRawDm[]> | BilibiliRawDm[];
  private readonly socialStore: BilibiliSocialStore;
  private readonly isActive: () => boolean;
  private readonly getRuntimeCtx: () => EmaCtx | null;

  readonly messageHistory: Map<string, EmaInput> = new Map();
  readonly recentDanmaku: Map<string, EmaInput[]> = new Map();
  readonly recentComments: Map<string, EmaInput[]> = new Map();
  readonly recentDms: Map<string, EmaInput[]> = new Map();
  private readonly recentBarrageBursts: Map<string, number> = new Map();

  constructor(options: BilibiliInboundIngestorOptions) {
    this.ownerUid = options.ownerUid;
    this.passive = options.passive;
    this.videoTargets = options.videoTargets;
    this.dmTargets = options.dmTargets;
    this.spamKeywords = options.spamKeywords;
    this.filterEntryNotices = options.filterEntryNotices;
    this.commentFetcher = options.commentFetcher;
    this.dmFetcher = options.dmFetcher;
    this.socialStore = options.socialStore;
    this.isActive = options.isActive;
    this.getRuntimeCtx = options.getRuntimeCtx;
  }

  /**
   * Ingests and processes a raw live streaming event (Danmaku, Gift, SuperChat, Guard, etc.)
   * Normalizes into EmaInput and submits to ctx.inputBatcher.
   */
  emitLiveEvent(roomId: string, raw: BilibiliLiveRawEvent): void {
    if (!this.isActive() && !this.passive && !this.getRuntimeCtx()) return;

    const normalizedRoom = roomId.replace(/^room:/, "");
    const partId = `room:${normalizedRoom}`;

    // 1. Filter automated entry notices (WELCOME, INTERACT_WORD, ENTRY_EFFECT)
    if (
      this.filterEntryNotices &&
      (raw.cmd === "INTERACT_WORD" || raw.cmd === "ENTRY_EFFECT" || raw.cmd === "WELCOME")
    ) {
      return;
    }

    let input: EmaInput | null = null;
    let eventType = "";

    switch (raw.cmd) {
      case "DANMU_MSG": {
        eventType = "danmaku";
        const d = raw.data;
        const text = (d.msg || (d as any).text || "").trim();
        if (!text) return;

        // Anti-spam keyword filter
        if (this.isSpamContent(text)) return;

        // Sliding duplicate barrage burst suppression: drop exact same text from same sender within 5s
        const senderUid = String(d.uid);
        const burstKey = `${partId}:${senderUid}:${text}`;
        const now = Date.now();
        const lastSeen = this.recentBarrageBursts.get(burstKey);
        if (lastSeen && now - lastSeen < 5000) {
          return;
        }
        if (this.recentBarrageBursts.size >= 512) {
          for (const [k, ts] of this.recentBarrageBursts) {
            if (now - ts >= 5000) this.recentBarrageBursts.delete(k);
          }
          while (this.recentBarrageBursts.size >= 1024) {
            const oldest = this.recentBarrageBursts.keys().next().value;
            if (!oldest) break;
            this.recentBarrageBursts.delete(oldest);
          }
        }
        this.recentBarrageBursts.set(burstKey, now);

        // Deduplication ID
        const id = d.msgId || `bili-danmaku-${normalizedRoom}-${senderUid}-${d.timestamp || now}`;
        if (this.socialStore.seenIds.has(id)) return;

        this.socialStore.saveState(id, "danmaku", partId);

        input = {
          id,
          world: "bilibili",
          partId,
          sender: {
            id: `user:${senderUid}`,
            name: d.uname || `user_${senderUid}`,
            isOwner: this.isUserOwner(senderUid),
          },
          content: text,
          timestamp: d.timestamp || now,
          metadata: {
            type: "danmaku",
            roomId: normalizedRoom,
            color: d.color,
            fontSize: d.fontSize,
            medal: d.medal,
            uid: senderUid,
            uname: d.uname,
          },
        };
        break;
      }

      case "SEND_GIFT": {
        eventType = "gift";
        const d = raw.data;
        const senderUid = String(d.uid);
        const now = Date.now();
        const giftId = d.giftId ?? "gift";
        const id = `bili-gift-${normalizedRoom}-${giftId}-${senderUid}-${d.timestamp || now}`;
        if (this.socialStore.seenIds.has(id)) return;

        this.socialStore.saveState(id, "gift", partId);

        const summary = `[GIFT] ${d.uname} 赠送了 ${d.giftName} x${d.num}${
          d.price !== undefined ? ` (价值: ${d.price})` : ""
        }`;

        input = {
          id,
          world: "bilibili",
          partId,
          sender: {
            id: `user:${senderUid}`,
            name: d.uname || `user_${senderUid}`,
            isOwner: this.isUserOwner(senderUid),
          },
          content: summary,
          timestamp: d.timestamp || now,
          metadata: {
            type: "gift",
            roomId: normalizedRoom,
            giftName: d.giftName,
            num: d.num,
            price: d.price,
            coinType: d.coinType,
            uid: senderUid,
            uname: d.uname,
          },
        };
        break;
      }

      case "SUPER_CHAT_MESSAGE": {
        eventType = "superchat";
        const d = raw.data;
        const senderUid = String(d.uid);
        const now = Date.now();
        const scId = d.id ?? `sc-${now}`;
        const id = `bili-sc-${normalizedRoom}-${scId}`;
        if (this.socialStore.seenIds.has(id)) return;

        this.socialStore.saveState(id, "superchat", partId);

        const summary = `[SUPERCHAT ¥${d.price}] ${d.message}`;

        input = {
          id,
          world: "bilibili",
          partId,
          sender: {
            id: `user:${senderUid}`,
            name: d.uname || `user_${senderUid}`,
            isOwner: this.isUserOwner(senderUid),
          },
          content: summary,
          timestamp: d.timestamp || now,
          metadata: {
            type: "superchat",
            roomId: normalizedRoom,
            price: d.price,
            scId: String(scId),
            message: d.message,
            uid: senderUid,
            uname: d.uname,
          },
        };
        break;
      }

      case "GUARD_BUY": {
        eventType = "guard";
        const d = raw.data;
        const senderUid = String(d.uid);
        const now = Date.now();
        const guardName =
          d.guardName || (d.guardLevel === 1 ? "总督" : d.guardLevel === 2 ? "提督" : "舰长");
        const id = `bili-guard-${normalizedRoom}-${senderUid}-${d.timestamp || now}`;
        if (this.socialStore.seenIds.has(id)) return;

        this.socialStore.saveState(id, "guard", partId);

        const summary = `[GUARD] ${d.uname} 开通了 ${guardName} x${d.num}`;

        input = {
          id,
          world: "bilibili",
          partId,
          sender: {
            id: `user:${senderUid}`,
            name: d.uname || `user_${senderUid}`,
            isOwner: this.isUserOwner(senderUid),
          },
          content: summary,
          timestamp: d.timestamp || now,
          metadata: {
            type: "guard",
            roomId: normalizedRoom,
            guardLevel: d.guardLevel,
            guardName,
            num: d.num,
            uid: senderUid,
            uname: d.uname,
          },
        };
        break;
      }

      default:
        break;
    }

    if (input) {
      this.recordMessage(input, eventType, normalizedRoom);
      if (this.getRuntimeCtx()?.inputBatcher) {
        this.getRuntimeCtx()?.inputBatcher.push(input);
      }

      // Read-through indexing into seen_social_items & seen_social_nodes
      const senderUid = input.sender?.id ? input.sender.id.replace(/^user:/, "") : "anonymous";
      this.socialStore.indexSocialItem({
        id: input.id,
        channelId: `bilibili:live_room:${normalizedRoom}`,
        authorNodeId: `bilibili:person:${senderUid}`,
        content: input.content,
        createdAtMs: input.timestamp,
        fetchedAtMs: Date.now(),
        metadata: input.metadata,
      });

      if (senderUid && input.sender?.name) {
        this.socialStore.indexSocialNode({
          id: `bilibili:person:${senderUid}`,
          world: "bilibili",
          node_kind: "person",
          name: input.sender.name,
          handle: senderUid,
        });
      }
    }
  }

  /**
   * Polls video comments for registered video targets.
   */
  async pollComments(): Promise<void> {
    if (!this.commentFetcher) return;

    for (const target of this.videoTargets) {
      try {
        const rawComments = await this.commentFetcher(target);
        if (!Array.isArray(rawComments)) continue;

        for (const raw of rawComments) {
          const rpid = String(raw.rpid);
          const id = `bili-comment-${target}-${rpid}`;
          if (this.socialStore.seenIds.has(id)) continue;

          const text = (raw.message || "").trim();
          if (!text || this.isSpamContent(text)) continue;

          this.socialStore.saveState(id, "comment", target);

          const senderUid = String(raw.uid);
          const parentRpid = raw.parentRpid ? String(raw.parentRpid) : undefined;

          const input: EmaInput = {
            id,
            world: "bilibili",
            partId: target,
            sender: {
              id: `user:${senderUid}`,
              name: raw.uname || `user_${senderUid}`,
              isOwner: this.isUserOwner(senderUid),
            },
            content: text,
            timestamp:
              typeof raw.timestamp === "number"
                ? raw.timestamp
                : raw.timestamp
                  ? new Date(raw.timestamp).getTime()
                  : Date.now(),
            replyTo: parentRpid ? `bili-comment-${target}-${parentRpid}` : undefined,
            metadata: {
              type: "comment",
              targetId: target,
              rpid,
              parentRpid,
              uid: senderUid,
              uname: raw.uname,
            },
          };

          this.recordMessage(input, "comment", target);
          if (this.getRuntimeCtx()?.inputBatcher) {
            this.getRuntimeCtx()?.inputBatcher.push(input);
          }

          // Read-through indexing into seen_social_items & seen_social_nodes
          const cleanBvid = target.replace(/^(video|opus):/, "");
          this.socialStore.indexSocialItem({
            id: rpid,
            channelId: `bilibili:video:${cleanBvid}`,
            authorNodeId: `bilibili:person:${senderUid}`,
            content: text,
            createdAtMs: input.timestamp,
            fetchedAtMs: Date.now(),
            parentItemId: parentRpid,
            metadata: input.metadata,
          });

          if (senderUid && raw.uname) {
            this.socialStore.indexSocialNode({
              id: `bilibili:person:${senderUid}`,
              world: "bilibili",
              node_kind: "person",
              name: raw.uname,
              handle: senderUid,
            });
          }
        }
      } catch (err) {
        console.error(`[BilibiliWorld] Failed to poll comments for ${target}:`, err);
      }
    }
  }

  /**
   * Polls direct fan messages for registered DM targets.
   */
  async pollDms(): Promise<void> {
    if (!this.dmFetcher) return;

    for (const mid of this.dmTargets) {
      const partId = `dm:${mid}`;
      try {
        const rawDms = await this.dmFetcher(mid);
        if (!Array.isArray(rawDms)) continue;

        for (const raw of rawDms) {
          const msgId = String(raw.msgId);
          const id = `bili-dm-${mid}-${msgId}`;
          if (this.socialStore.seenIds.has(id)) continue;

          const text = (raw.content || "").trim();
          if (!text || this.isSpamContent(text)) continue;

          this.socialStore.saveState(id, "dm", partId);

          const input: EmaInput = {
            id,
            world: "bilibili",
            partId,
            sender: {
              id: `user:${mid}`,
              name: raw.uname || `user_${mid}`,
              isOwner: this.isUserOwner(mid),
            },
            content: text,
            timestamp:
              typeof raw.timestamp === "number"
                ? raw.timestamp
                : raw.timestamp
                  ? new Date(raw.timestamp).getTime()
                  : Date.now(),
            metadata: {
              type: "dm",
              mid,
              msgId,
            },
          };

          this.recordMessage(input, "dm", mid);
          if (this.getRuntimeCtx()?.inputBatcher) {
            this.getRuntimeCtx()?.inputBatcher.push(input);
          }
        }
      } catch (err) {
        console.error(`[BilibiliWorld] Failed to poll DMs for ${mid}:`, err);
      }
    }
  }

  /**
   * Interacts with a specific Bilibili part (room, video comment, fan DM)
   * on behalf of an EMA Actor.
   *
   * Enforces:
   * 1. Operating Agent Identity verification (`assertAgentIdentity`)
   * 2. Actor authentication (`authenticated-actor-interaction` RFC-0001)
   * 3. Sensitive / prohibited word guardrail filtering (`bannedWords`)
   * 4. Anti-flooding rate limiting
   */

  private isSpamContent(text: string): boolean {
    if (this.spamKeywords.length === 0) return false;
    return this.spamKeywords.some((keyword) => keyword && text.includes(keyword));
  }

  private isUserOwner(uid: string): boolean {
    if (!this.ownerUid) return false;
    return uid === this.ownerUid;
  }

  private recordMessage(input: EmaInput, type: string, subKey: string): void {
    // Retain message in recent message history map (cap at 500)
    if (this.messageHistory.size >= 500) {
      const oldest = this.messageHistory.keys().next().value;
      if (oldest) this.messageHistory.delete(oldest);
    }
    this.messageHistory.set(input.id, input);

    if (type === "danmaku" || type === "gift" || type === "superchat" || type === "guard") {
      let list = this.recentDanmaku.get(subKey);
      if (!list) {
        list = [];
        this.recentDanmaku.set(subKey, list);
      }
      if (list.length >= 100) list.shift();
      list.push(input);
    } else if (type === "comment") {
      let list = this.recentComments.get(subKey);
      if (!list) {
        list = [];
        this.recentComments.set(subKey, list);
      }
      if (list.length >= 100) list.shift();
      list.push(input);
    } else if (type === "dm") {
      let list = this.recentDms.get(subKey);
      if (!list) {
        list = [];
        this.recentDms.set(subKey, list);
      }
      if (list.length >= 100) list.shift();
      list.push(input);
    }
  }
}
