import fs from "node:fs";
import path from "node:path";
import {
  DEFAULT_BUDGET_POLICY, authorizeBudgetSpend, estimateMediaSenseCostUsd,
  type BudgetAuthorizationDecision, type EmaBudgetLedger, type EmaBudgetPolicyConfig,
  type EmaBudgetTrack,
} from "@prism-shadow/ema-budget";
import {
  BilibiliLoginManager,
  type BilibiliBrowseFeedOptions,
  type BilibiliBrowseFeedResult,
  type BilibiliLoginOptions,
  type BilibiliLoginSession,
} from "./login.js";
import {
  extractBvidFromInput,
  inspectBilibiliVideoViaBrowser,
  listenBilibiliVideoAudioViaBrowser,
  watchBilibiliVideoFramesViaBrowser,
  type BilibiliInspectResult,
  type BilibiliMediaSenseResult,
  type MmspSenseCallInput,
  type MmspSenseCallOutput,
} from "./media-sense.js";
import type { BilibiliSocialStore } from "./world-social-store.js";

export interface BilibiliMediaSource {
  bvid: string;
  trigger?: "user_request" | "idle_wakeup" | "manual_test";
  /** Constrains the existing World binding; never selects a different ledger. */
  forActor?: string;
}

export interface BilibiliBudgetRuntimeOptions {
  /** Each operation owns a new connection to its original actor's ledger. */
  openLedger: (forActor?: string) => EmaBudgetLedger | null;
  getPolicy: () => EmaBudgetPolicyConfig;
  projectConfigPath?: string;
  senseCaller?: (input: MmspSenseCallInput) => Promise<MmspSenseCallOutput>;
  videoInspector?: typeof inspectBilibiliVideoViaBrowser;
  videoWatcher?: typeof watchBilibiliVideoFramesViaBrowser;
  videoListener?: typeof listenBilibiliVideoAudioViaBrowser;
}

export interface BilibiliAuthStatus {
  authenticated: boolean;
  uid: string | null;
  uname: string | null;
  browserProfileDir: string | null;
  qr: {
    active: boolean;
    state:
      | "idle"
      | "starting"
      | "not_scanned"
      | "scanned_waiting_confirm"
      | "success"
      | "expired"
      | "error";
    qrDataUrl: string | null;
    expiresAt: number | null;
    message: string;
  };
}

export interface BilibiliAuthMediaControllerOptions {
  ownerUid?: string;
  userDataDir?: string;
  storageStatePath?: string;
  cookiePath?: string;
  feedBrowser: (options?: BilibiliBrowseFeedOptions) => Promise<BilibiliBrowseFeedResult>;
  loginSessionFactory?: (options: BilibiliLoginOptions) => Promise<BilibiliLoginSession>;
  socialStore: BilibiliSocialStore;
  onCookiesUpdated: (cookies: Record<string, string>) => void;
  onCookiesCleared: () => void;
}

/**
 * Manages Bilibili Workbench QR authentication lifecycle, persistent browser feed browsing,
 * and dual-track budget-gated L1/L2/L3 multimodal video/audio sensing.
 */
export class BilibiliAuthMediaController {
  private readonly ownerUid?: string;
  private readonly userDataDir?: string;
  private readonly storageStatePath?: string;
  private readonly cookiePath?: string;
  private readonly feedBrowser: (
    options?: BilibiliBrowseFeedOptions,
  ) => Promise<BilibiliBrowseFeedResult>;
  private readonly loginSessionFactory?: (
    options: BilibiliLoginOptions,
  ) => Promise<BilibiliLoginSession>;
  private readonly socialStore: BilibiliSocialStore;
  private readonly onCookiesUpdated: (cookies: Record<string, string>) => void;
  private readonly onCookiesCleared: () => void;

  lastBrowseAt: number | null = null;
  lastBrowseCount = 0;
  lastBrowseError: string | null = null;
  lastBrowseAuthenticated = false;
  private authUid: string | null = null;
  private authUname: string | null = null;
  private authCheckedOnDisk = false;
  private activeQrSession: {
    session: BilibiliLoginSession | null;
    state: "starting" | "not_scanned" | "scanned_waiting_confirm" | "success" | "expired" | "error";
    qrDataUrl: string | null;
    expiresAt: number | null;
    message: string;
    startedAt: number;
  } | null = null;

  private budgetRuntime: BilibiliBudgetRuntimeOptions | null = null;
  private videoInspector = inspectBilibiliVideoViaBrowser;
  private videoWatcher = watchBilibiliVideoFramesViaBrowser;
  private videoListener = listenBilibiliVideoAudioViaBrowser;
  private browserOpChain: Promise<unknown> = Promise.resolve();
  private readonly browserLifetime = new AbortController();

  private isQrLoginActive(): boolean {
    if (!this.activeQrSession) return false;
    return (
      Boolean(this.activeQrSession.session) ||
      this.activeQrSession.state === "starting" ||
      this.activeQrSession.state === "not_scanned" ||
      this.activeQrSession.state === "scanned_waiting_confirm"
    );
  }

  private runSerializedBrowserOp<T>(fn: () => Promise<T>): Promise<T> {
    const { signal } = this.browserLifetime;
    const next = new Promise<T>((resolve, reject) => {
      signal.throwIfAborted();
      const cancel = () => reject(signal.reason);
      signal.addEventListener("abort", cancel, { once: true });
      void this.browserOpChain.then(() => {
        // Only waiting work is cancellable. Started work must report its own result and cost.
        signal.removeEventListener("abort", cancel);
        if (!signal.aborted) resolve(fn());
      }).catch(reject);
    });
    this.browserOpChain = next.catch(() => {});
    return next;
  }

  constructor(options: BilibiliAuthMediaControllerOptions) {
    this.ownerUid = options.ownerUid;
    this.userDataDir = options.userDataDir;
    this.storageStatePath = options.storageStatePath;
    this.cookiePath = options.cookiePath;
    this.feedBrowser = options.feedBrowser;
    this.loginSessionFactory = options.loginSessionFactory;
    this.socialStore = options.socialStore;
    this.onCookiesUpdated = options.onCookiesUpdated;
    this.onCookiesCleared = options.onCookiesCleared;
  }

  attachBudgetRuntime(runtime: BilibiliBudgetRuntimeOptions): void {
    this.budgetRuntime = {
      openLedger: runtime.openLedger,
      getPolicy: runtime.getPolicy,
      projectConfigPath: runtime.projectConfigPath,
      senseCaller: runtime.senseCaller,
    };
    if (runtime.videoInspector) this.videoInspector = runtime.videoInspector;
    if (runtime.videoWatcher) this.videoWatcher = runtime.videoWatcher;
    if (runtime.videoListener) this.videoListener = runtime.videoListener;
  }

  private mediaLedger(forActor?: string) {
    const ledger = this.budgetRuntime?.openLedger(forActor);
    if (forActor !== undefined && !ledger) throw Error("No matching Bilibili actor budget");
    return ledger;
  }

  dispose(): void {
    this.browserLifetime.abort();
    if (this.activeQrSession?.session) {
      void this.activeQrSession.session.close().catch(() => {});
      this.activeQrSession = null;
    }
  }

  /**
   * Resolves secret storage paths anchored beside `userDataDir` (never leaking cookies over HTTP).
   */
  private resolveAuthStoragePaths(): {
    profileDir: string;
    storageStatePath: string;
    cookieSavePath: string;
    qrImagePath: string;
  } {
    const profileDir = path.resolve(this.userDataDir || ".bilibili-profile");
    const parentDir = path.dirname(profileDir);
    return {
      profileDir,
      storageStatePath:
        this.storageStatePath || path.join(parentDir, "bilibili-storage-state.json"),
      cookieSavePath: this.cookiePath || path.join(parentDir, "bilibili-cookies.json"),
      qrImagePath: path.join(parentDir, ".bilibili-login-qrcode.png"),
    };
  }

  /**
   * Inspects persisted Bilibili storageState / cookies (without launching Chrome) to hydrate
   * authenticated uid/uname after daemon restarts.
   */
  private hydrateAuthSummaryFromDisk(): void {
    if (this.authCheckedOnDisk) return;
    this.authCheckedOnDisk = true;
    try {
      const { cookieSavePath, storageStatePath } = this.resolveAuthStoragePaths();
      if (fs.existsSync(cookieSavePath)) {
        const saved = JSON.parse(fs.readFileSync(cookieSavePath, "utf8")) as {
          uid?: string;
          uname?: string;
          authMode?: string;
          cookies?: Record<string, string>;
        };
        if (
          (saved?.cookies?.SESSDATA || saved?.authMode === "browser_managed") &&
          (saved?.cookies?.DedeUserID || saved?.uid)
        ) {
          this.lastBrowseAuthenticated = true;
          this.authUid = String(saved.uid || saved.cookies?.DedeUserID || "");
          this.authUname = typeof saved.uname === "string" && saved.uname ? saved.uname : null;
          return;
        }
      }
      if (fs.existsSync(storageStatePath)) {
        const state = JSON.parse(fs.readFileSync(storageStatePath, "utf8")) as {
          cookies?: Array<{ name?: string; value?: string }>;
        };
        const sess = state?.cookies?.find((c) => c.name === "SESSDATA" && c.value);
        const dede = state?.cookies?.find((c) => c.name === "DedeUserID" && c.value);
        if (sess && dede) {
          this.lastBrowseAuthenticated = true;
          this.authUid = String(dede.value);
        }
      }
    } catch {
      // Ignore unreadable optional auth files
    }
  }

  /**
   * Returns secret-free auth & QR scan status for Studio Workbench.
   */
  getAuthStatus(): {
    authenticated: boolean;
    uid: string | null;
    uname: string | null;
    browserProfileDir: string | null;
    qr: {
      active: boolean;
      state:
        | "idle"
        | "starting"
        | "not_scanned"
        | "scanned_waiting_confirm"
        | "success"
        | "expired"
        | "error";
      qrDataUrl: string | null;
      expiresAt: number | null;
      message: string;
    };
  } {
    this.hydrateAuthSummaryFromDisk();
    const qr = this.activeQrSession;
    const isActive = Boolean(
      qr &&
      (qr.state === "starting" ||
        qr.state === "not_scanned" ||
        qr.state === "scanned_waiting_confirm"),
    );
    return {
      authenticated: this.lastBrowseAuthenticated,
      uid: this.authUid,
      uname: this.authUname,
      browserProfileDir: this.userDataDir || null,
      qr: qr
        ? {
            active: isActive,
            state: qr.state,
            qrDataUrl: isActive ? qr.qrDataUrl : null,
            expiresAt: qr.expiresAt,
            message: qr.message,
          }
        : {
            active: false,
            state: "idle",
            qrDataUrl: null,
            expiresAt: null,
            message: this.lastBrowseAuthenticated
              ? "已登录 B 站浏览器 Profile"
              : "尚未登录，当前以游客态浏览",
          },
    };
  }

  /**
   * Starts a Workbench Bilibili QR code login session anchored to `bilibili-profile`,
   * returning the base64 PNG QR data URL immediately while polling scan confirmation in the background.
   */
  async startQrLoginForWorkbench(): Promise<BilibiliAuthStatus> {
    await this.cancelQrLoginForWorkbench();
    const { profileDir, storageStatePath, cookieSavePath, qrImagePath } =
      this.resolveAuthStoragePaths();

    const qrRecord: NonNullable<BilibiliAuthMediaController["activeQrSession"]> = {
      session: null,
      state: "starting",
      qrDataUrl: null,
      expiresAt: null,
      message: "正在启动真浏览器加载 B 站登录二维码…",
      startedAt: Date.now(),
    };
    this.activeQrSession = qrRecord;

    const loginOpts: BilibiliLoginOptions = {
      headless: true,
      userDataDir: profileDir,
      storageStatePath,
      cookieSavePath,
      outputQrPath: qrImagePath,
      timeoutMs: 180_000,
      pollIntervalMs: 1_500,
      onStatusChange: (st) => {
        if (this.activeQrSession !== qrRecord) return;
        if (st.status === "not_scanned") {
          qrRecord.state = "not_scanned";
          qrRecord.message = "请打开手机 B 站 App 扫描二维码";
        } else if (st.status === "scanned_waiting_confirm") {
          qrRecord.state = "scanned_waiting_confirm";
          qrRecord.message = "已扫码，请在手机端点击确认登录";
        } else if (st.status === "expired") {
          qrRecord.state = "expired";
          qrRecord.message = "二维码已过期，请重新生成";
        } else if (st.status === "success") {
          qrRecord.state = "success";
          qrRecord.message = "登录成功，正在保存浏览器 Profile…";
        }
      },
    };

    try {
      const session = this.loginSessionFactory
        ? await this.loginSessionFactory(loginOpts)
        : await new BilibiliLoginManager(loginOpts).createLoginSession();

      if (this.activeQrSession !== qrRecord) {
        await session.close().catch(() => {});
        return this.getAuthStatus();
      }

      qrRecord.session = session;
      qrRecord.qrDataUrl = session.info.qrDataUrl || null;
      qrRecord.expiresAt = session.info.expiresAt || Date.now() + 180_000;
      qrRecord.state = "not_scanned";
      qrRecord.message = qrRecord.qrDataUrl
        ? "请打开手机 B 站 App 扫描二维码"
        : "二维码页面已就绪，但未能截取二维码图像，请重试";

      // Poll scan confirmation asynchronously and always close browser context to release profile lock
      void (async () => {
        try {
          const auth = await session.waitForScan(180_000);
          if (this.activeQrSession !== qrRecord) return;
          if (auth.success) {
            this.lastBrowseAuthenticated = true;
            this.authUid = auth.uid || this.authUid;
            this.authUname = auth.uname || this.authUname;
            this.authCheckedOnDisk = true;
            if (auth.cookies) {
              this.onCookiesUpdated(auth.cookies);
            }
            qrRecord.state = "success";
            qrRecord.qrDataUrl = null;
            qrRecord.message = `登录成功：${auth.uname || auth.uid || "B站用户"}`;
          } else {
            qrRecord.state =
              auth.message && auth.message.toLowerCase().includes("expired") ? "expired" : "error";
            qrRecord.qrDataUrl = null;
            qrRecord.message = auth.message || "扫码未完成或已超时";
          }
        } catch (err) {
          if (this.activeQrSession === qrRecord) {
            qrRecord.state = "error";
            qrRecord.qrDataUrl = null;
            qrRecord.message = err instanceof Error ? err.message : String(err);
          }
        } finally {
          await session.close().catch(() => {});
          if (qrRecord.session === session) {
            qrRecord.session = null;
          }
        }
      })();

      return this.getAuthStatus();
    } catch (err) {
      if (this.activeQrSession === qrRecord) {
        qrRecord.state = "error";
        qrRecord.qrDataUrl = null;
        qrRecord.message = err instanceof Error ? err.message : String(err);
      }
      return this.getAuthStatus();
    }
  }

  /**
   * Cancels any active Workbench QR login session and releases the Chrome profile lock immediately.
   */
  async cancelQrLoginForWorkbench(): Promise<BilibiliAuthStatus> {
    const prev = this.activeQrSession;
    this.activeQrSession = null;
    if (prev?.session) {
      await prev.session.close().catch(() => {});
      prev.session = null;
    }
    return this.getAuthStatus();
  }

  /**
   * Logs out Bilibili Workbench browser auth state (removes saved cookies/storageState and clears profile).
   */
  async logoutWorkbenchAuth(): Promise<BilibiliAuthStatus> {
    await this.cancelQrLoginForWorkbench();
    const { profileDir, storageStatePath, cookieSavePath, qrImagePath } =
      this.resolveAuthStoragePaths();
    for (const filePath of [storageStatePath, cookieSavePath, qrImagePath]) {
      try {
        if (fs.existsSync(filePath)) fs.rmSync(filePath, { force: true });
      } catch {
        // Ignore cleanup failure
      }
    }
    try {
      if (this.userDataDir && fs.existsSync(profileDir)) {
        fs.rmSync(profileDir, { recursive: true, force: true });
        fs.mkdirSync(profileDir, { recursive: true });
      }
    } catch {
      // Ignore profile reset failure
    }
    this.onCookiesCleared();
    this.lastBrowseAuthenticated = false;
    this.authUid = null;
    this.authUname = null;
    this.authCheckedOnDisk = true;
    return this.getAuthStatus();
  }

  /**
   * Browses Bilibili via real Playwright browser profile and indexes the extracted
   * videos into this world's RFC-0002 `bilibili:feed:*` channel SQLite table.
   */
  async browseFeedViaBrowser(
    options: BilibiliBrowseFeedOptions = {},
  ): Promise<BilibiliBrowseFeedResult> {
    if (this.isQrLoginActive()) {
      return {
        success: false,
        authenticated: this.lastBrowseAuthenticated,
        source: options.keyword?.trim() ? "search" : "home",
        ...(options.keyword?.trim() ? { keyword: options.keyword.trim() } : {}),
        items: [],
        message:
          "Bilibili QR login is currently in progress; skipping browser browse to avoid profile lock conflict.",
      };
    }
    return this.runSerializedBrowserOp(async () => {
      if (this.isQrLoginActive()) {
        return {
          success: false,
          authenticated: this.lastBrowseAuthenticated,
          source: options.keyword?.trim() ? "search" : "home",
          ...(options.keyword?.trim() ? { keyword: options.keyword.trim() } : {}),
          items: [],
          message:
            "Bilibili QR login is currently in progress; skipping browser browse to avoid profile lock conflict.",
        };
      }
      // The active binding may change while the browser is running.
      using ledger = this.budgetRuntime?.openLedger();
      const result = await this.feedBrowser({
        userDataDir: this.userDataDir,
        ...options,
      });
      const nowMs = Date.now();
      const live = !this.browserLifetime.signal.aborted;
      if (live) {
        this.lastBrowseAt = nowMs;
        this.lastBrowseAuthenticated = result.authenticated;
        this.lastBrowseCount = result.items.length;
        this.lastBrowseError = result.success ? null : result.message || "browse_failed";
      }

      if (live && result.items.length > 0) {
        const ownerUid = this.ownerUid || "default";
        const feedChannelId = `bilibili:feed:${ownerUid}`;
        for (const item of result.items) {
          const authorHandle = item.author || "bilibili_up";
          const authorNodeId = `bilibili:person:${authorHandle}`;
          this.socialStore.indexSocialNode({
            id: authorNodeId,
            world: "bilibili",
            node_kind: "person",
            name: item.author || "B站UP主",
            handle: authorHandle,
            channelIds: [feedChannelId],
            metadata: {},
          });
          this.socialStore.indexSocialItem({
            id: `bilibili:feed_video:${item.bvid}`,
            channelId: feedChannelId,
            authorNodeId,
            name: item.title,
            content: item.stats ? `${item.title} (${item.stats})` : item.title,
            createdAtMs: nowMs,
            url: item.url,
            metadata: {
              bvid: item.bvid,
              title: item.title,
              url: item.url,
              author: item.author,
              stats: item.stats,
              coverUrl: item.coverUrl,
              source: item.source,
              ...(item.keyword ? { keyword: item.keyword } : {}),
            },
          });
        }
      }
      if (result.items.length > 0 && ledger) {
        ledger.recordSpend({
          track: "leisure",
          category: "world_browse",
          world: "bilibili",
          itemId: options.keyword?.trim() || "home",
          modality: "metadata_only",
          costUsd: 0.0002,
          summary: options.keyword?.trim()
            ? `B站搜索「${options.keyword.trim()}」(${result.items.length} 条)`
            : `B站首页推荐流 (${result.items.length} 条)`,
          trigger: "idle_wakeup",
        });
      }
      return result;
    });
  }

  /**
   * L1 text-only inspection of a Bilibili video page (cached, negligible cost).
   */
  async inspectVideo(options: BilibiliMediaSource): Promise<
    BilibiliInspectResult & { cached?: boolean; budgetDecision?: BudgetAuthorizationDecision }
  > {
    const bvid = extractBvidFromInput(options.bvid);
    if (!bvid) {
      return {
        success: false,
        authenticated: this.lastBrowseAuthenticated,
        modality: "metadata_only",
        bvid: options.bvid,
        url: "",
        message: `Invalid BV id or URL: ${options.bvid}`,
      };
    }
    if (this.isQrLoginActive()) {
      return {
        success: false,
        authenticated: this.lastBrowseAuthenticated,
        modality: "metadata_only",
        bvid,
        url: `https://www.bilibili.com/video/${bvid}`,
        message: "Bilibili QR login is currently in progress; skipping browser inspect.",
      };
    }

    const trigger = options.trigger || "idle_wakeup";
    const track: EmaBudgetTrack = trigger === "user_request" ? "essential" : "leisure";
    using ledger = this.mediaLedger(options.forActor);
    const spend = {
      track, trigger, category: track === "essential" ? "user_media_inspect" : "world_inspect",
      world: "bilibili", itemId: bvid, modality: "metadata_only",
    } as const;
    const costUsd = 0.0005;
    if (ledger) {
      const cached = ledger.getCachedMediaSense("bilibili", bvid, "metadata_only");
      if (cached) {
        return {
          ...(cached.payload as unknown as BilibiliInspectResult),
          cached: true,
        };
      }
      if (options.forActor) {
        // The fallback is itself a paid action. An exhausted allowance must not start a browser.
        const decision = authorizeBudgetSpend({ ...spend, estimatedUsd: costUsd }, this.budgetRuntime?.getPolicy(), ledger);
        if (!decision.allow || (decision.usedApprovalId && !ledger.consumeActiveApproval("bilibili", bvid, "metadata_only"))) {
          return {
            success: false, authenticated: this.lastBrowseAuthenticated, bvid, url: "",
            modality: "metadata_only", budgetDecision: decision, message: "Bilibili inspection unavailable.",
          };
        }
      }
    }

    const res = await this.videoInspector({
      bvid,
      userDataDir: this.userDataDir,
    });
    if (res.success && ledger) {
      ledger.putCachedMediaSense({
        world: "bilibili",
        itemId: bvid,
        modality: "metadata_only",
        payload: res as unknown as Record<string, unknown>,
      });
      ledger.recordSpend({
        ...spend, costUsd,
        summary: `查看B站详情：${res.metadata?.title || bvid}`,
      });
    }
    return res;
  }

  /**
   * L2 keyframe visual inspection of a Bilibili video (gated by dual-track BudgetGate).
   */
  async watchVideoFrames(options: BilibiliMediaSource & {
    maxFrames?: number;
  }): Promise<
    BilibiliMediaSenseResult & {
      budgetDecision?: BudgetAuthorizationDecision;
      approvalRequestId?: string;
    }
  > {
    const bvid = extractBvidFromInput(options.bvid);
    if (!bvid) {
      return {
        success: false,
        authenticated: this.lastBrowseAuthenticated,
        modality: "metadata_only",
        bvid: options.bvid,
        url: "",
        honestyHint: "未能识别有效 BV 号。",
        message: `Invalid BV id or URL: ${options.bvid}`,
      };
    }
    if (this.isQrLoginActive()) {
      return {
        success: false,
        authenticated: this.lastBrowseAuthenticated,
        modality: "metadata_only",
        bvid,
        url: `https://www.bilibili.com/video/${bvid}`,
        honestyHint: "B站正在扫码登录，未查看画面。",
        message: "Bilibili QR login is currently in progress; skipping watch.",
      };
    }

    return this.runSerializedBrowserOp(async () => {
      if (this.isQrLoginActive()) {
        return {
          success: false,
          authenticated: this.lastBrowseAuthenticated,
          modality: "metadata_only",
          bvid,
          url: `https://www.bilibili.com/video/${bvid}`,
          honestyHint: "B站正在扫码登录，未查看画面。",
          message: "Bilibili QR login is currently in progress; skipping watch.",
        };
      }
      const trigger = options.trigger || "idle_wakeup";
      const track: EmaBudgetTrack = trigger === "user_request" ? "essential" : "leisure";
      using ledger = this.mediaLedger(options.forActor);
      const defaults = this.budgetRuntime?.getPolicy() || DEFAULT_BUDGET_POLICY;
      const policy = ledger?.policy(defaults) ?? defaults;
      const frameCount = Math.max(
        1,
        Math.min(options.maxFrames ?? policy.maxFramesPerWatch, policy.maxFramesPerWatch),
      );
      const estUsd = estimateMediaSenseCostUsd({
        modality: "frames",
        modelId: policy.visionModel,
        frameCount,
      });

      if (ledger) {
        const cached = ledger.getCachedMediaSense("bilibili", bvid, "frames");
        if (cached) {
          return {
            ...(cached.payload as unknown as BilibiliMediaSenseResult),
            cached: true,
          };
        }
        const decision = authorizeBudgetSpend(
          {
            track,
            category: track === "essential" ? "user_media_watch" : "world_watch_frames",
            world: "bilibili",
            itemId: bvid,
            modality: "frames",
            estimatedUsd: estUsd,
            frameCount,
            trigger,
          },
          policy,
          ledger,
        );
        if (!decision.allow) {
          let approvalRequestId: string | undefined;
          if (!options.forActor && (decision.canRequestApproval || decision.requiresApproval)) {
            const req = ledger.createApprovalRequest({
              track,
              category: "world_watch_frames",
              world: "bilibili",
              itemId: bvid,
              modality: "frames",
              estimatedUsd: estUsd,
              reason: decision.reason,
              title: `看关键帧：${bvid}`,
            });
            approvalRequestId = req.id;
          }
          const fallback = await this.inspectVideo({ bvid, trigger, forActor: options.forActor });
          return {
            success: fallback.success,
            authenticated: fallback.authenticated,
            modality: "metadata_only",
            bvid,
            url: fallback.url || `https://www.bilibili.com/video/${bvid}`,
            metadata: fallback.metadata,
            cached: fallback.cached,
            budgetDecision: decision,
            ...(approvalRequestId ? { approvalRequestId } : {}),
            honestyHint: fallback.metadata ? "只取得元数据，未看画面。" : "未取得元数据，未看画面。",
            message: `Watch frames blocked by budget policy (${decision.reason}); degraded to L1 inspect.`,
          };
        }
        ledger.consumeActiveApproval("bilibili", bvid, "frames");
      }

      const res = await this.videoWatcher({
        bvid,
        maxFrames: frameCount,
        userDataDir: this.userDataDir,
        provider: policy.visionProvider,
        model: policy.visionModel,
        projectConfigPath: this.budgetRuntime?.projectConfigPath,
        senseCaller: this.budgetRuntime?.senseCaller,
      });

      if (res.success && ledger) {
        ledger.putCachedMediaSense({
          world: "bilibili",
          itemId: bvid,
          modality: "frames",
          provider: res.provider,
          model: res.model,
          costUsd: res.costUsd,
          payload: res as unknown as Record<string, unknown>,
        });
        ledger.recordSpend({
          track,
          category: track === "essential" ? "user_media_watch" : "world_watch_frames",
          world: "bilibili",
          itemId: bvid,
          modality: "frames",
          provider: res.provider,
          model: res.model,
          promptTokens: res.promptTokens,
          responseTokens: res.responseTokens,
          frameCount: res.frameCount,
          costUsd: res.costUsd ?? estUsd,
          summary: `看B站关键帧(${res.frameCount}帧)：${res.metadata?.title || bvid}`,
          trigger,
        });
      }
      return res;
    });
  }

  /**
   * L2/L3 native audio listening of a Bilibili video clip (gated by dual-track BudgetGate).
   */
  async listenVideoAudio(options: BilibiliMediaSource & {
    mode?: "clip" | "full";
    clipSeconds?: number;
    startSeconds?: number;
  }): Promise<
    BilibiliMediaSenseResult & {
      budgetDecision?: BudgetAuthorizationDecision;
      approvalRequestId?: string;
    }
  > {
    const bvid = extractBvidFromInput(options.bvid);
    if (!bvid) {
      return {
        success: false,
        authenticated: this.lastBrowseAuthenticated,
        modality: "metadata_only",
        bvid: options.bvid,
        url: "",
        honestyHint: "未能识别有效 BV 号。",
        message: `Invalid BV id or URL: ${options.bvid}`,
      };
    }
    if (this.isQrLoginActive()) {
      return {
        success: false,
        authenticated: this.lastBrowseAuthenticated,
        modality: "metadata_only",
        bvid,
        url: `https://www.bilibili.com/video/${bvid}`,
        honestyHint: "B站正在扫码登录，未听过音频。",
        message: "Bilibili QR login is currently in progress; skipping listen.",
      };
    }

    return this.runSerializedBrowserOp(async () => {
      if (this.isQrLoginActive()) {
        return {
          success: false,
          authenticated: this.lastBrowseAuthenticated,
          modality: "metadata_only",
          bvid,
          url: `https://www.bilibili.com/video/${bvid}`,
          honestyHint: "B站正在扫码登录，未听过音频。",
          message: "Bilibili QR login is currently in progress; skipping listen.",
        };
      }
      const trigger = options.trigger || "idle_wakeup";
      const track: EmaBudgetTrack = trigger === "user_request" ? "essential" : "leisure";
      using ledger = this.mediaLedger(options.forActor);
      const defaults = this.budgetRuntime?.getPolicy() || DEFAULT_BUDGET_POLICY;
      const policy = ledger?.policy(defaults) ?? defaults;
      const modality = options.mode === "full" ? "audio_full" : "audio_clip";
      const clipSeconds =
        modality === "audio_full"
          ? Math.max(60, Math.min(options.clipSeconds ?? 240, 300))
          : Math.max(15, Math.min(options.clipSeconds ?? 45, policy.maxListenClipSeconds));
      const estUsd = estimateMediaSenseCostUsd({
        modality,
        modelId: policy.audioModel,
        audioSeconds: clipSeconds,
      });

      if (ledger) {
        const cached = ledger.getCachedMediaSense("bilibili", bvid, modality);
        if (cached) {
          return {
            ...(cached.payload as unknown as BilibiliMediaSenseResult),
            cached: true,
          };
        }
        const decision = authorizeBudgetSpend(
          {
            track,
            category:
              track === "essential"
                ? "user_media_listen"
                : modality === "audio_full"
                  ? "world_listen_full"
                  : "world_listen_clip",
            world: "bilibili",
            itemId: bvid,
            modality,
            estimatedUsd: estUsd,
            audioSeconds: clipSeconds,
            trigger,
          },
          policy,
          ledger,
        );
        if (!decision.allow) {
          let approvalRequestId: string | undefined;
          if (!options.forActor && (decision.canRequestApproval || decision.requiresApproval)) {
            const req = ledger.createApprovalRequest({
              track,
              category: modality === "audio_full" ? "world_listen_full" : "world_listen_clip",
              world: "bilibili",
              itemId: bvid,
              modality,
              estimatedUsd: estUsd,
              reason: decision.reason,
              title:
                modality === "audio_full"
                  ? `完整听歌：${bvid}`
                  : `听歌切片(${clipSeconds}s)：${bvid}`,
            });
            approvalRequestId = req.id;
          }
          const fallback = await this.inspectVideo({ bvid, trigger, forActor: options.forActor });
          return {
            success: fallback.success,
            authenticated: fallback.authenticated,
            modality: "metadata_only",
            bvid,
            url: fallback.url || `https://www.bilibili.com/video/${bvid}`,
            metadata: fallback.metadata,
            cached: fallback.cached,
            budgetDecision: decision,
            ...(approvalRequestId ? { approvalRequestId } : {}),
            honestyHint: fallback.metadata ? "只取得元数据，未听音频。" : "未取得元数据，未听音频。",
            message: `Listen blocked by budget policy (${decision.reason}); degraded to L1 inspect.`,
          };
        }
        ledger.consumeActiveApproval("bilibili", bvid, modality);
      }

      const res = await this.videoListener({
        bvid,
        modality,
        clipSeconds,
        startSeconds: options.startSeconds,
        userDataDir: this.userDataDir,
        provider: policy.audioProvider,
        model: policy.audioModel,
        projectConfigPath: this.budgetRuntime?.projectConfigPath,
        senseCaller: this.budgetRuntime?.senseCaller,
      });

      if (res.success && ledger) {
        ledger.putCachedMediaSense({
          world: "bilibili",
          itemId: bvid,
          modality,
          provider: res.provider,
          model: res.model,
          costUsd: res.costUsd,
          payload: res as unknown as Record<string, unknown>,
        });
        ledger.recordSpend({
          track,
          category:
            track === "essential"
              ? "user_media_listen"
              : modality === "audio_full"
                ? "world_listen_full"
                : "world_listen_clip",
          world: "bilibili",
          itemId: bvid,
          modality,
          provider: res.provider,
          model: res.model,
          promptTokens: res.promptTokens,
          responseTokens: res.responseTokens,
          audioSeconds: res.audioSeconds ?? clipSeconds,
          costUsd: res.costUsd ?? estUsd,
          summary: `听B站音频(${res.audioSeconds ?? clipSeconds}s)：${res.metadata?.title || bvid}`,
          trigger,
        });
      }
      return res;
    });
  }
}
