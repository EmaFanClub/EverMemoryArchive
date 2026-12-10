/**
 * @prism-shadow/ema - BilibiliWorld Implementation
 *
 * Bilibili platform World adapter for EverMemoryArchive conforming to RFC-0001 and RFC-0002.
 */

import fs from "node:fs";
import path from "node:path";
import {
  EmaWorld,
  assertAgentIdentity,
  type Disposable,
  type EmaActor,
  type EmaCtx,
  type EmaWorldPart,
  type Id,
} from "@prism-shadow/EverMemoryArchive";
import {
  BilibiliLoginManager,
  browseBilibiliFeedViaBrowser,
  publishBilibiliDynamic,
  type BilibiliAuthResult,
  type BilibiliBrowseFeedOptions,
  type BilibiliBrowseFeedResult,
  type BilibiliLoginOptions,
  type BilibiliPublishDynamicResult,
} from "./login.js";
import type { BilibiliInspectResult, BilibiliMediaSenseResult } from "./media-sense.js";
import {
  BilibiliContentFilterError,
  BilibiliRateLimitError,
  type BilibiliChannel,
  type BilibiliCommentSendOptions,
  type BilibiliContentFilterConfig,
  type BilibiliDanmakuSendOptions,
  type BilibiliDispatchRecord,
  type BilibiliDmSendOptions,
  type BilibiliLiveRawEvent,
  type BilibiliRateLimitConfig,
  type BilibiliWorldOptions,
  type EmaActionDoc,
  type EmaChannelItem,
  type EmaNode,
  type EmaTemporalEnvelope,
  type ThankGiftOptions,
  type ThankGuardOptions,
  type ThankSuperChatOptions,
} from "./types.js";
import { checkBilibiliContentFilter } from "./filter.js";
import { getBilibiliActionDoc, listBilibiliActions } from "./world-action-docs.js";
import {
  BilibiliAuthMediaController,
  type BilibiliAuthStatus,
  type BilibiliBudgetRuntimeOptions,
} from "./world-auth-media.js";
import {
  BilibiliRateLimiter,
  formatBilibiliThankGift,
  formatBilibiliThankGuard,
  formatBilibiliThankSuperChat,
  normalizeBilibiliPartTarget,
} from "./world-guards.js";
import { BilibiliInboundIngestor } from "./world-ingest.js";
import { createBilibiliRouteHandler } from "./world-routes.js";
import { BilibiliSocialStore } from "./world-social-store.js";

export * from "./login.js";
export * from "./media-sense.js";
export * from "./types.js";
export * from "./filter.js";

export class BilibiliWorld extends EmaWorld {
  private rooms: string[];
  private videoTargets: string[];
  private dmTargets: string[];
  private ownerUid?: string;
  private ownerName?: string;
  private cookies?: Record<string, string>;

  private commentPollInterval: number;
  private dmPollInterval: number;

  private danmakuSender: (
    roomId: string,
    message: string,
    options?: BilibiliDanmakuSendOptions,
  ) => Promise<void> | void;
  private commentSender: (
    targetId: string,
    message: string,
    options?: BilibiliCommentSendOptions,
  ) => Promise<void> | void;
  private dmSender: (
    mid: string,
    message: string,
    options?: BilibiliDmSendOptions,
  ) => Promise<void> | void;
  private dynamicSender: (
    text: string,
    options?: Record<string, unknown>,
  ) => Promise<BilibiliPublishDynamicResult> | void;

  private danmakuSubscriber?: (
    roomId: string,
    onEvent: (event: BilibiliLiveRawEvent) => void,
  ) => Disposable;
  private hasCommentFetcher: boolean;
  private hasDmFetcher: boolean;
  private commentLikeSender?: (targetId: string, commentId: string) => Promise<void> | void;

  private bannedWords: string[];
  private bannedWordAction: "reject" | "mask";
  private contentFilter: Required<BilibiliContentFilterConfig>;
  private rateLimits: Required<BilibiliRateLimitConfig>;
  private env: Record<string, string | undefined>;
  private passive: boolean;
  private timezone: string;
  private storageStatePath?: string;
  private userDataDir?: string;

  private dispatchesHistory: BilibiliDispatchRecord[] = [];
  private readonly rateLimiter: BilibiliRateLimiter;

  private active = false;
  private commentTimer: ReturnType<typeof setInterval> | null = null;
  private dmTimer: ReturnType<typeof setInterval> | null = null;
  private streamDisposables: Disposable[] = [];
  private runtimeCtx: EmaCtx | null = null;

  private readonly socialStore: BilibiliSocialStore;
  private readonly authMedia: BilibiliAuthMediaController;
  private readonly ingestor: BilibiliInboundIngestor;

  constructor(options: BilibiliWorldOptions = {}) {
    super();

    this.rooms = (options.rooms ?? ["123456"]).map((r) => r.replace(/^room:/, "").trim());
    this.videoTargets = (options.videoTargets ?? []).map((v) => {
      const trimmed = v.trim();
      if (trimmed.startsWith("video:") || trimmed.startsWith("opus:")) return trimmed;
      return `video:${trimmed}`;
    });
    this.dmTargets = (options.dmTargets ?? []).map((d) => d.replace(/^dm:/, "").trim());

    if (options.ownerUid) {
      this.ownerUid = options.ownerUid.replace(/^user:/, "").trim();
    }
    if (options.ownerName) {
      this.ownerName = options.ownerName.trim() || undefined;
    }

    if (typeof options.cookies === "string") {
      const map: Record<string, string> = {};
      for (const pair of options.cookies.split(";")) {
        const [k, ...v] = pair.trim().split("=");
        if (k && v.length > 0) map[k.trim()] = v.join("=").trim();
      }
      this.cookies = map;
    } else if (options.cookies) {
      this.cookies = { ...options.cookies };
    }

    const defaultStatePath = path.resolve(process.cwd(), "bilibili-storage-state.json");
    const statePath = options.storageStatePath ?? defaultStatePath;
    const defaultCookiePath = path.resolve(process.cwd(), "bilibili-cookies.json");
    const cookiePath = options.cookiePath ?? defaultCookiePath;

    if (!this.cookies) {
      const mergedCookies: Record<string, string> = {};
      let detectedUid: string | undefined;

      if (fs.existsSync(cookiePath)) {
        try {
          const saved = JSON.parse(fs.readFileSync(cookiePath, "utf8"));
          if (saved.cookies) Object.assign(mergedCookies, saved.cookies);
          if (saved.uid) detectedUid = String(saved.uid);
        } catch {}
      }

      if (fs.existsSync(statePath)) {
        try {
          const state = JSON.parse(fs.readFileSync(statePath, "utf8"));
          if (Array.isArray(state.cookies)) {
            for (const c of state.cookies) {
              if (c.name && c.value) mergedCookies[c.name] = c.value;
            }
            if (mergedCookies["DedeUserID"] && !detectedUid) {
              detectedUid = mergedCookies["DedeUserID"];
            }
          }
        } catch {}
      }

      if (Object.keys(mergedCookies).length > 0) {
        this.cookies = mergedCookies;
        if (detectedUid && !this.ownerUid) {
          this.ownerUid = detectedUid;
        }
      }
    }

    this.storageStatePath = statePath;
    this.userDataDir = options.userDataDir;
    this.commentPollInterval = options.commentPollInterval ?? 10000;
    this.dmPollInterval = options.dmPollInterval ?? 10000;
    this.env = options.env ?? process.env;
    this.passive = options.passive ?? false;

    this.bannedWords = options.bannedWords ?? [];
    this.bannedWordAction = options.bannedWordAction ?? "reject";

    const filterOpt = typeof options.contentFilter === "object" ? options.contentFilter : {};
    const filterEnabled = options.contentFilter !== false;
    this.contentFilter = {
      enabled: filterOpt.enabled ?? filterEnabled,
      filterLocalPaths: filterOpt.filterLocalPaths ?? true,
      filterLocalhost: filterOpt.filterLocalhost ?? true,
      filterSecrets: filterOpt.filterSecrets ?? true,
      filterSystemMarkers: filterOpt.filterSystemMarkers ?? true,
      action: filterOpt.action ?? options.bannedWordAction ?? "reject",
    };

    this.rateLimits = {
      danmakuMinIntervalMs: options.rateLimits?.danmakuMinIntervalMs ?? 1000,
      danmakuMaxPerMinute: options.rateLimits?.danmakuMaxPerMinute ?? 30,
      commentMinIntervalMs: options.rateLimits?.commentMinIntervalMs ?? 3000,
      dmMinIntervalMs: options.rateLimits?.dmMinIntervalMs ?? 2000,
      dynamicMinIntervalMs: options.rateLimits?.dynamicMinIntervalMs ?? 15000,
    };

    this.danmakuSender = options.danmakuSender ?? (() => {});
    this.commentSender = options.commentSender ?? (() => {});
    this.dmSender = options.dmSender ?? (() => {});
    this.dynamicSender =
      options.dynamicSender ??
      ((text, opt) =>
        publishBilibiliDynamic(text, {
          userDataDir: this.userDataDir,
          storageStatePath: this.storageStatePath,
          ...opt,
        }));

    this.danmakuSubscriber = options.danmakuSubscriber;
    this.hasCommentFetcher = Boolean(options.commentFetcher);
    this.hasDmFetcher = Boolean(options.dmFetcher);
    this.commentLikeSender = options.commentLikeSender;
    this.timezone = options.timezone ?? "Asia/Shanghai";

    this.rateLimiter = new BilibiliRateLimiter(this.rateLimits);

    const dbPath = options.dbPath ?? "/tmp/ema-minimal-workspace/bilibili-state.sqlite";
    this.socialStore = new BilibiliSocialStore({
      dbPath,
      userDataDir: this.userDataDir,
      ownerUid: this.ownerUid,
      ownerName: this.ownerName,
      rooms: this.rooms,
      videoTargets: this.videoTargets,
      timezone: this.timezone,
    });

    const feedBrowser =
      options.feedBrowser ??
      ((opt?: BilibiliBrowseFeedOptions) =>
        browseBilibiliFeedViaBrowser({
          userDataDir: this.userDataDir,
          ...opt,
        }));

    this.authMedia = new BilibiliAuthMediaController({
      ownerUid: this.ownerUid,
      userDataDir: this.userDataDir,
      storageStatePath: this.storageStatePath,
      feedBrowser,
      loginSessionFactory: options.loginSessionFactory,
      socialStore: this.socialStore,
      onCookiesUpdated: (cookies) => {
        this.cookies = { ...this.cookies, ...cookies };
      },
      onCookiesCleared: () => {
        this.cookies = undefined;
      },
    });

    this.ingestor = new BilibiliInboundIngestor({
      ownerUid: this.ownerUid,
      passive: this.passive,
      videoTargets: this.videoTargets,
      dmTargets: this.dmTargets,
      spamKeywords: options.spamKeywords ?? [],
      filterEntryNotices: options.filterEntryNotices ?? true,
      commentFetcher: options.commentFetcher,
      dmFetcher: options.dmFetcher,
      socialStore: this.socialStore,
      isActive: () => this.active,
      getRuntimeCtx: () => this.runtimeCtx,
    });
  }

  attachBudgetRuntime(runtime: BilibiliBudgetRuntimeOptions): void {
    this.authMedia.attachBudgetRuntime(runtime);
  }

  indexSocialNode(node: EmaNode): EmaNode {
    return this.socialStore.indexSocialNode(node);
  }
  getSocialNode(id: string): EmaNode | null {
    return this.socialStore.getSocialNode(id);
  }
  indexSocialChannel(channel: BilibiliChannel): BilibiliChannel {
    return this.socialStore.indexSocialChannel(channel);
  }
  getSocialChannel(id: string): BilibiliChannel | null {
    return this.socialStore.getSocialChannel(id);
  }
  listSocialChannels(): BilibiliChannel[] {
    return this.socialStore.listSocialChannels();
  }
  indexSocialItem(item: Parameters<BilibiliSocialStore["indexSocialItem"]>[0]): EmaChannelItem {
    return this.socialStore.indexSocialItem(item);
  }
  listSocialItems(channelId: string, referenceMs: number = Date.now()): EmaChannelItem[] {
    return this.socialStore.listSocialItems(channelId, referenceMs);
  }
  getSocialItem(id: string, referenceMs: number = Date.now()): EmaChannelItem | null {
    return this.socialStore.getSocialItem(id, referenceMs);
  }
  getSocialItemWithReplies(
    id: string,
    referenceMs: number = Date.now(),
  ): {
    item: EmaChannelItem;
    replies: EmaChannelItem[];
    context: EmaTemporalEnvelope<EmaChannelItem>["context"];
  } | null {
    return this.socialStore.getSocialItemWithReplies(id, referenceMs);
  }

  listActions(): EmaActionDoc[] {
    return listBilibiliActions();
  }
  getAction(name: string): EmaActionDoc | null {
    return getBilibiliActionDoc(name);
  }

  getAuthStatus(): BilibiliAuthStatus {
    return this.authMedia.getAuthStatus();
  }
  async startQrLoginForWorkbench(): Promise<BilibiliAuthStatus> {
    return this.authMedia.startQrLoginForWorkbench();
  }
  async cancelQrLoginForWorkbench(): Promise<BilibiliAuthStatus> {
    return this.authMedia.cancelQrLoginForWorkbench();
  }
  async logoutWorkbenchAuth(): Promise<BilibiliAuthStatus> {
    return this.authMedia.logoutWorkbenchAuth();
  }
  async browseFeedViaBrowser(
    options: BilibiliBrowseFeedOptions = {},
  ): Promise<BilibiliBrowseFeedResult> {
    return this.authMedia.browseFeedViaBrowser(options);
  }
  async inspectVideo(options: {
    bvid: string;
    trigger?: "user_request" | "idle_wakeup" | "manual_test";
  }): Promise<BilibiliInspectResult & { cached?: boolean }> {
    return this.authMedia.inspectVideo(options);
  }
  async watchVideoFrames(options: {
    bvid: string;
    maxFrames?: number;
    trigger?: "user_request" | "idle_wakeup" | "manual_test";
  }): Promise<BilibiliMediaSenseResult> {
    return this.authMedia.watchVideoFrames(options);
  }
  async listenVideoAudio(options: {
    bvid: string;
    mode?: "clip" | "full";
    clipSeconds?: number;
    startSeconds?: number;
    trigger?: "user_request" | "idle_wakeup" | "manual_test";
  }): Promise<BilibiliMediaSenseResult> {
    return this.authMedia.listenVideoAudio(options);
  }

  emitLiveEvent(roomId: string, raw: BilibiliLiveRawEvent): void {
    this.ingestor.emitLiveEvent(roomId, raw);
  }
  async pollComments(): Promise<void> {
    return this.ingestor.pollComments();
  }
  async pollDms(): Promise<void> {
    return this.ingestor.pollDms();
  }

  start(ctx: EmaCtx): Disposable {
    this.active = true;
    this.runtimeCtx = ctx;

    const registryHandle = ctx.registry.register("bilibili", this);
    const self = this;
    const routeHandler = createBilibiliRouteHandler({
      get active() {
        return self.active;
      },
      get passive() {
        return self.passive;
      },
      get timezone() {
        return self.timezone;
      },
      get env() {
        return self.env;
      },
      get runtimeCtx() {
        return self.runtimeCtx;
      },
      get rooms() {
        return self.rooms;
      },
      get videoTargets() {
        return self.videoTargets;
      },
      get dmTargets() {
        return self.dmTargets;
      },
      get rateLimits() {
        return self.rateLimits;
      },
      get seenIds() {
        return self.socialStore.seenIds;
      },
      get messageHistory() {
        return self.ingestor.messageHistory;
      },
      get recentDanmaku() {
        return self.ingestor.recentDanmaku;
      },
      get recentComments() {
        return self.ingestor.recentComments;
      },
      get recentDms() {
        return self.ingestor.recentDms;
      },
      get dispatchesHistory() {
        return self.dispatchesHistory;
      },
      get lastBrowseAt() {
        return self.authMedia.lastBrowseAt;
      },
      get lastBrowseCount() {
        return self.authMedia.lastBrowseCount;
      },
      get lastBrowseError() {
        return self.authMedia.lastBrowseError;
      },
      listParts: () => self.listParts(),
      listSocialChannels: () => self.listSocialChannels(),
      getSocialChannel: (id) => self.getSocialChannel(id),
      listSocialItems: (id, ref) => self.listSocialItems(id, ref),
      getSocialNode: (id) => self.getSocialNode(id),
      getSocialItemWithReplies: (id, ref) => self.getSocialItemWithReplies(id, ref),
      listActions: () => self.listActions(),
      getAction: (name) => self.getAction(name),
      getAuthStatus: () => self.getAuthStatus(),
      startQrLoginForWorkbench: () => self.startQrLoginForWorkbench(),
      cancelQrLoginForWorkbench: () => self.cancelQrLoginForWorkbench(),
      logoutWorkbenchAuth: () => self.logoutWorkbenchAuth(),
      browseFeedViaBrowser: (opt) => self.browseFeedViaBrowser(opt),
      inspectVideo: (opt) => self.inspectVideo(opt),
      watchVideoFrames: (opt) => self.watchVideoFrames(opt),
      listenVideoAudio: (opt) => self.listenVideoAudio(opt),
      interact: (c, a, id, ...args) => self.interact(c, a, id, ...args),
    });

    const routeHandleWildcard = ctx.router.serve(
      "/world/bilibili/*",
      routeHandler,
      "Bilibili World resource router (wildcard)",
    );
    const routeHandleRoot = ctx.router.serve(
      "/world/bilibili",
      routeHandler,
      "Bilibili World resource router (root)",
    );

    if (!this.passive && this.danmakuSubscriber) {
      for (const room of this.rooms) {
        try {
          const sub = this.danmakuSubscriber(room, (event) => {
            this.emitLiveEvent(room, event);
          });
          if (sub) this.streamDisposables.push(sub);
        } catch (err) {
          console.error(
            `[BilibiliWorld] Failed to connect danmaku subscriber for room ${room}:`,
            err,
          );
        }
      }
    }

    if (!this.passive && this.hasCommentFetcher && this.videoTargets.length > 0) {
      this.pollComments().catch((err) => {
        console.error("[BilibiliWorld] Initial comment poll error:", err);
      });
      this.commentTimer = setInterval(() => {
        this.pollComments().catch((err) => {
          console.error("[BilibiliWorld] Periodic comment poll error:", err);
        });
      }, this.commentPollInterval);
    }

    if (!this.passive && this.hasDmFetcher && this.dmTargets.length > 0) {
      this.pollDms().catch((err) => {
        console.error("[BilibiliWorld] Initial DM poll error:", err);
      });
      this.dmTimer = setInterval(() => {
        this.pollDms().catch((err) => {
          console.error("[BilibiliWorld] Periodic DM poll error:", err);
        });
      }, this.dmPollInterval);
    }

    return {
      dispose: () => {
        this.active = false;
        if (this.commentTimer) {
          clearInterval(this.commentTimer);
          this.commentTimer = null;
        }
        if (this.dmTimer) {
          clearInterval(this.dmTimer);
          this.dmTimer = null;
        }
        for (const sub of this.streamDisposables) {
          try {
            sub.dispose();
          } catch {}
        }
        this.streamDisposables = [];
        routeHandleWildcard.dispose();
        routeHandleRoot.dispose();
        registryHandle.dispose();
        this.dispose();
      },
    };
  }

  dispose(): void {
    this.active = false;
    this.authMedia.dispose();
    if (this.commentTimer) {
      clearInterval(this.commentTimer);
      this.commentTimer = null;
    }
    if (this.dmTimer) {
      clearInterval(this.dmTimer);
      this.dmTimer = null;
    }
    for (const sub of this.streamDisposables) {
      try {
        sub.dispose();
      } catch {}
    }
    this.streamDisposables = [];
    this.socialStore.close();
  }

  interact(_ctx: EmaCtx, actor: EmaActor, id: Id, ...args: unknown[]): Disposable {
    // 1. Strictly verify operating agent identity and actor credentials
    assertAgentIdentity(this.env);
    if (!actor || !actor.id || !actor.agentId || !actor.session) {
      throw new Error("Invalid or unauthenticated EmaActor credentials");
    }

    let normId = this.normalizePartTarget(id);

    // 2. Parse action and payload
    let action = "reply";
    let messageText = "";
    let actionOptions: Record<string, unknown> = {};

    const isDirectHierarchicalAction =
      normId === "comment.like" ||
      normId === "post.publish" ||
      normId === "dynamic.publish" ||
      normId === "comment.reply" ||
      normId === "danmaku.send" ||
      normId === "dm.send" ||
      normId === "danmaku.thank_gift" ||
      normId === "danmaku.thank_superchat" ||
      normId === "danmaku.thank_guard";

    if (isDirectHierarchicalAction) {
      action = normId;
      if (typeof args[0] === "string") {
        messageText = args[0];
        if (typeof args[1] === "object" && args[1] !== null) {
          actionOptions = args[1] as Record<string, unknown>;
        }
      } else if (typeof args[0] === "object" && args[0] !== null) {
        actionOptions = args[0] as Record<string, unknown>;
        messageText = String(
          actionOptions.message || actionOptions.text || actionOptions.content || "",
        );
      }

      if (action === "comment.like") {
        normId = String(
          actionOptions.postId || actionOptions.targetId || this.videoTargets[0] || "video:default",
        );
      } else if (action === "post.publish" || action === "dynamic.publish") {
        normId = "dynamic";
      } else if (action === "danmaku.send" || action.startsWith("danmaku.thank_")) {
        const r = actionOptions.roomId ? String(actionOptions.roomId) : this.rooms[0] || "123456";
        normId = r.startsWith("room:") ? r : `room:${r}`;
      } else if (action === "comment.reply") {
        const t =
          actionOptions.targetId || actionOptions.postId
            ? String(actionOptions.targetId || actionOptions.postId)
            : this.videoTargets[0] || "default";
        normId = t.startsWith("video:") || t.startsWith("opus:") ? t : `video:${t}`;
      } else if (action === "dm.send") {
        const m = actionOptions.mid ? String(actionOptions.mid) : this.dmTargets[0] || "default";
        normId = m.startsWith("dm:") ? m : `dm:${m}`;
      }
    } else {
      if (args.length > 0) {
        const first = args[0];
        if (typeof first === "string") {
          const lower = first.toLowerCase();
          if (
            lower === "danmaku" ||
            lower === "danmaku.send" ||
            lower === "send_danmaku" ||
            lower === "barrage" ||
            lower === "thank_gift" ||
            lower === "danmaku.thank_gift" ||
            lower === "thank_superchat" ||
            lower === "danmaku.thank_superchat" ||
            lower === "thank_guard" ||
            lower === "danmaku.thank_guard" ||
            lower === "comment" ||
            lower === "comment.reply" ||
            lower === "reply_comment" ||
            lower === "comment.like" ||
            lower === "pin_comment" ||
            lower === "dm" ||
            lower === "dm.send" ||
            lower === "send_dm" ||
            lower === "reply" ||
            lower === "post" ||
            lower === "post.publish" ||
            lower === "dynamic.publish" ||
            lower === "dynamic" ||
            lower === "post_dynamic" ||
            lower === "publish" ||
            lower === "publish_dynamic"
          ) {
            action = lower;
            if (typeof args[1] === "string") {
              messageText = args[1];
            } else if (typeof args[1] === "object" && args[1] !== null) {
              actionOptions = args[1] as Record<string, unknown>;
              messageText = String(
                actionOptions.message || actionOptions.text || actionOptions.content || "",
              );
            }
          } else {
            // If not a recognized action verb, treat first argument as the message text
            messageText = first;
            if (typeof args[1] === "object" && args[1] !== null) {
              actionOptions = args[1] as Record<string, unknown>;
            }
          }
        } else if (typeof first === "object" && first !== null) {
          const obj = first as Record<string, unknown>;
          if (typeof obj.action === "string") {
            action = obj.action.toLowerCase();
          }
          actionOptions = obj;
          messageText = String(obj.message || obj.text || obj.content || "");
        }
      }
    }

    // 3. Handle specialized thank-you actions
    if (action === "thank_gift" || action === "danmaku.thank_gift") {
      messageText = this.formatThankGift(actionOptions as unknown as ThankGiftOptions);
    } else if (action === "thank_superchat" || action === "danmaku.thank_superchat") {
      messageText = this.formatThankSuperChat(actionOptions as unknown as ThankSuperChatOptions);
    } else if (action === "thank_guard" || action === "danmaku.thank_guard") {
      messageText = this.formatThankGuard(actionOptions as unknown as ThankGuardOptions);
    }

    if (!messageText && action !== "pin_comment" && action !== "comment.like") {
      throw new Error(`No message text provided for Bilibili interaction on ${id}`);
    }

    // 4. Content safety check (Banned / sensitive words)
    const sanitizedText = messageText ? this.checkContentFilter(messageText) : "";

    // 5. Anti-flooding rate limit check & Dispatch execution
    const now = Date.now();

    if (action === "comment.like") {
      const commentId = String(actionOptions.commentId || "");
      if (!commentId) {
        throw new Error("Missing required parameter 'commentId' for comment.like");
      }
      this.checkCommentRateLimit(normId, now);

      try {
        const res = this.commentLikeSender ? this.commentLikeSender(normId, commentId) : undefined;
        if (res && typeof (res as Promise<void>).catch === "function") {
          (res as Promise<void>).catch((err) => {
            console.error(`[BilibiliWorld] Failed to like comment ${commentId} on ${normId}:`, err);
          });
        }
      } catch (err) {
        console.error(`[BilibiliWorld] Failed to like comment ${commentId} on ${normId}:`, err);
      }
    } else if (normId.startsWith("room:")) {
      const roomId = normId.replace(/^room:/, "");
      this.checkDanmakuRateLimit(roomId, now);

      try {
        const res = this.danmakuSender(roomId, sanitizedText, actionOptions);
        if (res && typeof (res as Promise<void>).catch === "function") {
          (res as Promise<void>).catch((err) => {
            console.error(`[BilibiliWorld] Failed to dispatch danmaku to room ${roomId}:`, err);
          });
        }
      } catch (err) {
        console.error(`[BilibiliWorld] Failed to dispatch danmaku to room ${roomId}:`, err);
      }

      this.indexSocialItem({
        id: `danmaku-out-${now}-${Math.random().toString(36).slice(2, 7)}`,
        channelId: `bilibili:live_room:${roomId}`,
        authorNodeId: this.ownerUid
          ? `bilibili:person:${this.ownerUid}`
          : "bilibili:person:default",
        content: sanitizedText,
        createdAtMs: now,
        fetchedAtMs: now,
        metadata: { type: "outbound_danmaku", roomId, actorId: actor.id },
      });
    } else if (normId.startsWith("video:") || normId.startsWith("opus:")) {
      this.checkCommentRateLimit(normId, now);

      try {
        const res = this.commentSender(normId, sanitizedText, actionOptions);
        if (res && typeof (res as Promise<void>).catch === "function") {
          (res as Promise<void>).catch((err) => {
            console.error(`[BilibiliWorld] Failed to dispatch comment to ${normId}:`, err);
          });
        }
      } catch (err) {
        console.error(`[BilibiliWorld] Failed to dispatch comment to ${normId}:`, err);
      }

      const cleanBvid = normId.replace(/^(video|opus):/, "");
      this.indexSocialItem({
        id: `comment-out-${now}-${Math.random().toString(36).slice(2, 7)}`,
        channelId: `bilibili:video:${cleanBvid}`,
        authorNodeId: this.ownerUid
          ? `bilibili:person:${this.ownerUid}`
          : "bilibili:person:default",
        content: sanitizedText,
        createdAtMs: now,
        fetchedAtMs: now,
        parentItemId: actionOptions.rootId
          ? String(actionOptions.rootId)
          : actionOptions.parentRpid
            ? String(actionOptions.parentRpid)
            : undefined,
        metadata: { type: "outbound_comment", targetId: normId, actorId: actor.id },
      });
    } else if (normId.startsWith("dm:")) {
      const mid = normId.replace(/^dm:/, "");
      this.checkDmRateLimit(mid, now);

      try {
        const res = this.dmSender(mid, sanitizedText, actionOptions);
        if (res && typeof (res as Promise<void>).catch === "function") {
          (res as Promise<void>).catch((err) => {
            console.error(`[BilibiliWorld] Failed to dispatch DM to ${mid}:`, err);
          });
        }
      } catch (err) {
        console.error(`[BilibiliWorld] Failed to dispatch DM to ${mid}:`, err);
      }
    } else if (
      normId === "dynamic" ||
      normId === "feed" ||
      normId.startsWith("dynamic:") ||
      normId.startsWith("feed:") ||
      action === "post_dynamic" ||
      action === "dynamic" ||
      action === "publish_dynamic" ||
      action === "post.publish" ||
      action === "dynamic.publish"
    ) {
      this.checkDynamicRateLimit(now);

      try {
        const res = this.dynamicSender(sanitizedText, actionOptions);
        if (res && typeof (res as unknown as Promise<unknown>).catch === "function") {
          (res as unknown as Promise<unknown>).catch((err) => {
            console.error(`[BilibiliWorld] Failed to dispatch dynamic:`, err);
          });
        }
      } catch (err) {
        console.error(`[BilibiliWorld] Failed to dispatch dynamic:`, err);
      }

      const dynamicChannelId = `bilibili:dynamic:${this.ownerUid || "default"}`;
      const itemId = `dynamic-${now}-${Math.random().toString(36).slice(2, 7)}`;
      this.indexSocialItem({
        id: itemId,
        channelId: dynamicChannelId,
        authorNodeId: this.ownerUid
          ? `bilibili:person:${this.ownerUid}`
          : "bilibili:person:default",
        name: sanitizedText.slice(0, 30),
        content: sanitizedText,
        createdAtMs: now,
        fetchedAtMs: now,
        url: `https://t.bilibili.com/${itemId}`,
        metadata: {
          action,
          actorId: actor.id,
        },
      });
    } else {
      // Fallback: default to danmaku broadcast
      this.checkDanmakuRateLimit(normId, now);
      try {
        const res = this.danmakuSender(normId, sanitizedText, actionOptions);
        if (res && typeof (res as Promise<void>).catch === "function") {
          (res as Promise<void>).catch((err) => {
            console.error(`[BilibiliWorld] Failed to dispatch danmaku to ${normId}:`, err);
          });
        }
      } catch (err) {
        console.error(`[BilibiliWorld] Failed to dispatch danmaku to ${normId}:`, err);
      }
    }

    // 6. Record outbound dispatch for auditing and router inspection
    const dispatchRecord: BilibiliDispatchRecord = {
      id: `disp-${now}-${Math.random().toString(36).slice(2, 7)}`,
      target: normId,
      action,
      message:
        action === "comment.like"
          ? `like: comment ${actionOptions.commentId} on ${normId}`
          : sanitizedText,
      options: actionOptions,
      timestamp: now,
      actorId: actor.id,
    };
    if (this.dispatchesHistory.length >= 200) {
      this.dispatchesHistory.shift();
    }
    this.dispatchesHistory.push(dispatchRecord);

    return {
      dispose: () => {},
    };
  }

  /**
   * Formats a thank-you greeting for live room gift donations.
   */
  formatThankGift(opts: ThankGiftOptions): string {
    return formatBilibiliThankGift(opts);
  }

  formatThankSuperChat(opts: ThankSuperChatOptions): string {
    return formatBilibiliThankSuperChat(opts);
  }

  formatThankGuard(opts: ThankGuardOptions): string {
    return formatBilibiliThankGuard(opts);
  }

  private checkContentFilter(text: string): string {
    return checkBilibiliContentFilter(
      text,
      this.contentFilter,
      this.bannedWords,
      this.bannedWordAction,
    );
  }

  private checkDanmakuRateLimit(roomId: string, now: number): void {
    this.rateLimiter.checkDanmaku(roomId, now);
  }

  private checkCommentRateLimit(targetId: string, now: number): void {
    this.rateLimiter.checkComment(targetId, now);
  }

  private checkDmRateLimit(mid: string, now: number): void {
    this.rateLimiter.checkDm(mid, now);
  }

  private checkDynamicRateLimit(now: number): void {
    this.rateLimiter.checkDynamic(now);
  }

  private normalizePartTarget(raw: string): string {
    return normalizeBilibiliPartTarget(raw, {
      rooms: this.rooms,
      dmTargets: this.dmTargets,
      videoTargets: this.videoTargets,
    });
  }

  /**
   * Helper method to launch Playwright QR code login flow and wait for completion.
   */
  static async login(options?: BilibiliLoginOptions): Promise<BilibiliAuthResult> {
    const mgr = new BilibiliLoginManager(options);
    return mgr.login();
  }

  /**
   * Generates a login QR code session with Playwright, returning the session handle.
   */
  static async createLoginSession(options?: BilibiliLoginOptions) {
    const mgr = new BilibiliLoginManager(options);
    return mgr.createLoginSession();
  }

  /**
   * Lists all active World Parts (Live Rooms, Videos/Dynamics, Fan DMs).
   */
  listParts(): EmaWorldPart[] {
    const parts: EmaWorldPart[] = [];

    for (const room of this.rooms) {
      parts.push({
        id: `room:${room}`,
        type: "room",
        name: `Bilibili Live Room ${room}`,
        topic: `Live room danmaku, superchat, and gift stream for room ${room}`,
      });
    }

    for (const v of this.videoTargets) {
      parts.push({
        id: v,
        type: "channel",
        name: `Bilibili ${v.startsWith("opus:") ? "Opus" : "Video"} ${v.replace(/^(video|opus):/, "")}`,
        topic: `Comments and discussions for ${v}`,
      });
    }

    for (const dm of this.dmTargets) {
      parts.push({
        id: `dm:${dm}`,
        type: "dm",
        name: `Bilibili Fan DM ${dm}`,
        topic: `Private messages with fan ${dm}`,
      });
    }

    parts.push({
      id: "dynamic",
      type: "channel",
      name: "Bilibili Dynamic Feed (Playwright)",
      topic: "Automated feed dynamic posts and updates via Playwright browser automation",
    });

    return parts;
  }

  /**
   * Returns active authenticated session cookies if loaded.
   */
  getCookies(): Record<string, string> | undefined {
    return this.cookies ? { ...this.cookies } : undefined;
  }

  /**
   * Returns authenticated owner UID if loaded.
   */
  getOwnerUid(): string | undefined {
    return this.ownerUid;
  }

  /** @internal */
  private get db() {
    return this.socialStore.getDb();
  }
}
