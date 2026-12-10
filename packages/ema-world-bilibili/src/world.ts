/**
 * @prism-shadow/ema - BilibiliWorld Implementation
 *
 * Bilibili platform World adapter for EverMemoryArchive conforming to RFC-0001 and RFC-0002.
 */

import fs from "node:fs";
import path from "node:path";
import {
  EmaWorld,
  type Disposable,
  type EmaActor,
  type EmaCtx,
  type EmaWorldPart,
  type Id,
} from "@prism-shadow/EverMemoryArchive/world-sdk";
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
import { dispatchBilibiliInteraction } from "./world-outbound.js";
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
  private cookiePath?: string;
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

    const authBaseDir = options.userDataDir
      ? path.dirname(path.resolve(options.userDataDir))
      : process.cwd();
    const defaultStatePath = path.join(authBaseDir, "bilibili-storage-state.json");
    const statePath = options.storageStatePath ?? defaultStatePath;
    const defaultCookiePath = path.join(authBaseDir, "bilibili-cookies.json");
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
    this.cookiePath = cookiePath;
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
      cookiePath: this.cookiePath,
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

  interact(ctx: EmaCtx, actor: EmaActor, id: Id, ...args: unknown[]): Disposable {
    return dispatchBilibiliInteraction(
      {
        env: this.env,
        ownerUid: this.ownerUid,
        rooms: this.rooms,
        videoTargets: this.videoTargets,
        dmTargets: this.dmTargets,
        dispatchesHistory: this.dispatchesHistory,
        danmakuSender: this.danmakuSender,
        commentSender: this.commentSender,
        dmSender: this.dmSender,
        dynamicSender: this.dynamicSender,
        commentLikeSender: this.commentLikeSender,
        normalizePartTarget: (raw) => this.normalizePartTarget(raw),
        formatThankGift: (opts) => this.formatThankGift(opts),
        formatThankSuperChat: (opts) => this.formatThankSuperChat(opts),
        formatThankGuard: (opts) => this.formatThankGuard(opts),
        checkContentFilter: (text) => this.checkContentFilter(text),
        checkDanmakuRateLimit: (roomId, now) => this.checkDanmakuRateLimit(roomId, now),
        checkCommentRateLimit: (targetId, now) => this.checkCommentRateLimit(targetId, now),
        checkDmRateLimit: (mid, now) => this.checkDmRateLimit(mid, now),
        checkDynamicRateLimit: (now) => this.checkDynamicRateLimit(now),
        indexSocialItem: (item) => this.indexSocialItem(item),
      },
      ctx,
      actor,
      id,
      ...args,
    );
  }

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
