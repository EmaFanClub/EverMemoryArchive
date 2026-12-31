/**
 * @penguinharness/ema-world-bilibili - Local Chrome/Edge Native Node 24 CDP Transport
 */

import crypto from "node:crypto";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  UnifiedBrowserPage,
  normalizeCookies,
  type BrowserPageTransport,
  type CdpCookie,
  type CdpLaunchOptions,
  type CdpResponseEvent,
} from "./cdp-page.js";

/**
 * Discovers a locally installed Chromium-family browser across Linux, macOS, and Windows,
 * including optional environment overrides and any existing Playwright browser cache.
 */
export function resolveSystemChromeExecutablePath(explicitPath?: string): string | undefined {
  const candidates: string[] = [];
  if (explicitPath) candidates.push(explicitPath);
  for (const envKey of [
    "EMA_BROWSER_EXECUTABLE",
    "EMA_CHROME_PATH",
    "CHROME_EXECUTABLE_PATH",
    "PUPPETEER_EXECUTABLE_PATH",
  ]) {
    const val = process.env[envKey]?.trim();
    if (val) candidates.push(val);
  }

  const home = os.homedir();
  if (process.platform === "darwin") {
    candidates.push(
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
      "/Applications/Chromium.app/Contents/MacOS/Chromium",
      "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
      path.join(home, "Applications/Google Chrome.app/Contents/MacOS/Google Chrome"),
      path.join(home, "Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"),
    );
  } else if (process.platform === "win32") {
    const roots = [
      process.env.PROGRAMFILES,
      process.env["PROGRAMFILES(X86)"],
      process.env.LOCALAPPDATA,
    ].filter((r): r is string => Boolean(r));
    const rels = [
      "Google\\Chrome\\Application\\chrome.exe",
      "Microsoft\\Edge\\Application\\msedge.exe",
      "Chromium\\Application\\chrome.exe",
      "BraveSoftware\\Brave-Browser\\Application\\brave.exe",
    ];
    for (const root of roots) {
      for (const rel of rels) {
        candidates.push(path.join(root, rel));
      }
    }
  } else {
    candidates.push(
      "/usr/bin/google-chrome",
      "/usr/bin/google-chrome-stable",
      "/usr/bin/chromium",
      "/usr/bin/chromium-browser",
      "/usr/bin/microsoft-edge",
      "/usr/bin/microsoft-edge-stable",
      "/usr/bin/brave-browser",
      "/snap/bin/chromium",
    );
  }

  for (const c of candidates) {
    try {
      if (c && fs.existsSync(c)) return c;
    } catch {
      // Ignore inaccessible path
    }
  }

  const pwCacheDirs = [
    process.env.PLAYWRIGHT_BROWSERS_PATH,
    process.platform === "darwin"
      ? path.join(home, "Library", "Caches", "ms-playwright")
      : process.platform === "win32"
        ? path.join(process.env.LOCALAPPDATA || home, "ms-playwright")
        : path.join(home, ".cache", "ms-playwright"),
  ].filter((d): d is string => Boolean(d));

  for (const cacheDir of pwCacheDirs) {
    try {
      if (!fs.existsSync(cacheDir)) continue;
      const entries = fs
        .readdirSync(cacheDir)
        .filter((e) => e.startsWith("chromium-"))
        .sort()
        .reverse();
      for (const entry of entries) {
        const subPaths =
          process.platform === "darwin"
            ? [
                path.join(cacheDir, entry, "chrome-mac", "Chromium.app", "Contents", "MacOS", "Chromium"),
                path.join(cacheDir, entry, "chrome-mac-arm64", "Chromium.app", "Contents", "MacOS", "Chromium"),
              ]
            : process.platform === "win32"
              ? [path.join(cacheDir, entry, "chrome-win", "chrome.exe")]
              : [
                  path.join(cacheDir, entry, "chrome-linux", "chrome"),
                  path.join(cacheDir, entry, "chrome-linux64", "chrome"),
                ];
        for (const sp of subPaths) {
          if (fs.existsSync(sp)) return sp;
        }
      }
    } catch {
      // Ignore cache scan errors
    }
  }

  return undefined;
}

class CdpConnection {
  private ws: WebSocket;
  private nextId = 1;
  private pending = new Map<
    number,
    { resolve: (val: any) => void; reject: (err: Error) => void; timer: ReturnType<typeof setTimeout> }
  >();
  private eventListeners = new Map<string, Set<(params: any, sessionId?: string) => void>>();
  private closed = false;

  private constructor(ws: WebSocket) {
    this.ws = ws;
    ws.addEventListener("message", (ev) => {
      let msg: any;
      try {
        msg = JSON.parse(typeof ev.data === "string" ? ev.data : String(ev.data));
      } catch {
        return;
      }
      if (typeof msg.id === "number") {
        const slot = this.pending.get(msg.id);
        if (slot) {
          clearTimeout(slot.timer);
          this.pending.delete(msg.id);
          if (msg.error) {
            slot.reject(
              new Error(`CDP error (${msg.error.code ?? "?"}): ${msg.error.message ?? "unknown"}`),
            );
          } else {
            slot.resolve(msg.result);
          }
        }
        return;
      }
      if (typeof msg.method === "string") {
        const set = this.eventListeners.get(msg.method);
        if (set) {
          for (const fn of [...set]) {
            try {
              fn(msg.params, msg.sessionId);
            } catch {
              // Isolate listener errors
            }
          }
        }
      }
    });
    const onClose = () => {
      this.closed = true;
      for (const [, slot] of this.pending) {
        clearTimeout(slot.timer);
        slot.reject(new Error("CDP WebSocket closed"));
      }
      this.pending.clear();
    };
    ws.addEventListener("close", onClose);
    ws.addEventListener("error", onClose);
  }

  static connect(wsUrl: string, timeoutMs = 10_000): Promise<CdpConnection> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(wsUrl);
      const timer = setTimeout(() => {
        try {
          ws.close();
        } catch {}
        reject(new Error(`Timed out connecting to Chrome DevTools WebSocket (${timeoutMs}ms)`));
      }, timeoutMs);
      ws.addEventListener(
        "open",
        () => {
          clearTimeout(timer);
          resolve(new CdpConnection(ws));
        },
        { once: true },
      );
      ws.addEventListener(
        "error",
        (ev) => {
          clearTimeout(timer);
          reject(new Error(`Failed to connect to Chrome DevTools WebSocket: ${String(ev)}`));
        },
        { once: true },
      );
    });
  }

  send<T = any>(
    method: string,
    params?: Record<string, unknown>,
    sessionId?: string,
    timeoutMs = 30_000,
  ): Promise<T> {
    if (this.closed) return Promise.reject(new Error("CDP connection is closed"));
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pending.delete(id)) {
          reject(new Error(`CDP command '${method}' timed out after ${timeoutMs}ms`));
        }
      }, timeoutMs);
      timer.unref?.();
      this.pending.set(id, { resolve, reject, timer });
      const payload: Record<string, unknown> = { id, method };
      if (params !== undefined) payload.params = params;
      if (sessionId) payload.sessionId = sessionId;
      try {
        this.ws.send(JSON.stringify(payload));
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  on(method: string, handler: (params: any, sessionId?: string) => void): () => void {
    let set = this.eventListeners.get(method);
    if (!set) {
      set = new Set();
      this.eventListeners.set(method, set);
    }
    set.add(handler);
    return () => {
      set?.delete(handler);
    };
  }

  close(): void {
    this.closed = true;
    try {
      this.ws.close();
    } catch {}
  }
}

class NativeCdpTransport implements BrowserPageTransport {
  private responseHandlers = new Set<(res: CdpResponseEvent) => void>();
  private requestMeta = new Map<string, { url: string; status: number }>();
  private unsubs: Array<() => void> = [];
  private domLoadedWaiters = new Set<() => void>();
  private loadWaiters = new Set<() => void>();

  constructor(
    private readonly conn: CdpConnection,
    readonly targetId: string,
    readonly sessionId: string,
  ) {
    this.unsubs.push(
      conn.on("Page.domContentEventFired", (_params, sid) => {
        if (sid !== this.sessionId) return;
        for (const fn of [...this.domLoadedWaiters]) {
          this.domLoadedWaiters.delete(fn);
          fn();
        }
      }),
    );
    this.unsubs.push(
      conn.on("Page.loadEventFired", (_params, sid) => {
        if (sid !== this.sessionId) return;
        for (const fn of [...this.loadWaiters]) {
          this.loadWaiters.delete(fn);
          fn();
        }
      }),
    );
    this.unsubs.push(
      conn.on("Network.responseReceived", (params, sid) => {
        if (sid !== this.sessionId) return;
        const reqId = String(params?.requestId || "");
        const url = String(params?.response?.url || "");
        const status = Number(params?.response?.status ?? 200);
        if (reqId) this.requestMeta.set(reqId, { url, status });
      }),
    );
    this.unsubs.push(
      conn.on("Network.loadingFailed", (params, sid) => {
        if (sid !== this.sessionId) return;
        const reqId = String(params?.requestId || "");
        if (reqId) this.requestMeta.delete(reqId);
      }),
    );
    this.unsubs.push(
      conn.on("Network.loadingFinished", (params, sid) => {
        if (sid !== this.sessionId) return;
        const reqId = String(params?.requestId || "");
        const meta = this.requestMeta.get(reqId);
        if (!meta) return;
        this.requestMeta.delete(reqId);
        if (this.responseHandlers.size === 0) return;

        let cachedBodyPromise: Promise<string> | null = null;
        const loadBody = () => {
          if (!cachedBodyPromise) {
            cachedBodyPromise = this.cdp<{ body?: string; base64Encoded?: boolean }>(
              "Network.getResponseBody",
              { requestId: reqId },
            )
              .then((res) => {
                if (!res?.body) return "";
                return res.base64Encoded
                  ? Buffer.from(res.body, "base64").toString("utf8")
                  : res.body;
              })
              .catch(() => "");
          }
          return cachedBodyPromise;
        };

        const eventObj: CdpResponseEvent = {
          url: () => meta.url,
          status: () => meta.status,
          text: () => loadBody(),
          json: async () => JSON.parse(await loadBody()),
        };
        for (const h of [...this.responseHandlers]) {
          try {
            h(eventObj);
          } catch {
            // Isolate handler errors
          }
        }
      }),
    );
  }

  async init(opts?: CdpLaunchOptions): Promise<void> {
    await this.cdp("Page.enable");
    await this.cdp("Runtime.enable");
    await this.cdp("Network.enable");
    if (opts?.viewport) {
      await this.cdp("Emulation.setDeviceMetricsOverride", {
        width: opts.viewport.width,
        height: opts.viewport.height,
        deviceScaleFactor: 1,
        mobile: false,
      }).catch(() => {});
    }
    if (opts?.userAgent || opts?.locale) {
      await this.cdp("Emulation.setUserAgentOverride", {
        userAgent:
          opts.userAgent ||
          "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        acceptLanguage: opts.locale || "zh-CN,zh;q=0.9,en;q=0.8",
      }).catch(() => {});
    }
  }

  cdp<T = any>(method: string, params?: Record<string, unknown>): Promise<T> {
    return this.conn.send<T>(method, params, this.sessionId);
  }

  onResponse(handler: (res: CdpResponseEvent) => void): void {
    this.responseHandlers.add(handler);
  }

  async navigate(
    url: string,
    opts?: { waitUntil?: "domcontentloaded" | "load" | "networkidle" | "commit"; timeout?: number },
  ): Promise<void> {
    const waitUntil = opts?.waitUntil ?? "load";
    const timeoutMs = opts?.timeout ?? 30_000;

    let resolveWait!: () => void;
    const waitPromise = new Promise<void>((resolve) => {
      resolveWait = resolve;
    });
    const waiterSet =
      waitUntil === "domcontentloaded"
        ? this.domLoadedWaiters
        : waitUntil !== "commit"
          ? this.loadWaiters
          : null;
    waiterSet?.add(resolveWait);

    let navTimer: ReturnType<typeof setTimeout> | null = null;
    try {
      const nav = await this.cdp<{ errorText?: string }>("Page.navigate", { url });
      if (nav?.errorText) {
        throw new Error(`Navigation failed (${nav.errorText}): ${url}`);
      }
      if (waitUntil === "commit") return;

      await Promise.race([
        waitPromise,
        new Promise<void>((_resolve, reject) => {
          navTimer = setTimeout(
            () => reject(new Error(`Navigation timeout (${timeoutMs}ms): ${url}`)),
            timeoutMs,
          );
        }),
      ]);
      if (waitUntil === "networkidle") {
        await new Promise((r) => setTimeout(r, 800));
      }
    } finally {
      if (navTimer) clearTimeout(navTimer);
      waiterSet?.delete(resolveWait);
    }
  }

  async clickPoint(x: number, y: number): Promise<void> {
    await this.cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
    await this.cdp("Input.dispatchMouseEvent", {
      type: "mousePressed",
      x,
      y,
      button: "left",
      clickCount: 1,
    });
    await this.cdp("Input.dispatchMouseEvent", {
      type: "mouseReleased",
      x,
      y,
      button: "left",
      clickCount: 1,
    });
  }

  async typeText(text: string): Promise<void> {
    await this.cdp("Input.insertText", { text });
  }

  async close(): Promise<void> {
    for (const u of this.unsubs.splice(0)) u();
    this.responseHandlers.clear();
    this.requestMeta.clear();
    this.domLoadedWaiters.clear();
    this.loadWaiters.clear();
    await this.conn.send("Target.closeTarget", { targetId: this.targetId }).catch(() => {});
  }
}

export class CdpBrowserContext {
  private openPages: UnifiedBrowserPage[] = [];
  private closed = false;

  constructor(
    private readonly proc: ChildProcess,
    private readonly conn: CdpConnection,
    private readonly launchOpts: CdpLaunchOptions,
    private readonly tempProfileDir?: string,
  ) {}

  async initInitialPage(): Promise<void> {
    const targets = await this.conn.send<{
      targetInfos?: Array<{ targetId: string; type: string; url: string }>;
    }>("Target.getTargets");
    const existing = (targets?.targetInfos || []).find((t) => t.type === "page");
    if (existing) {
      const attached = await this.conn.send<{ sessionId: string }>("Target.attachToTarget", {
        targetId: existing.targetId,
        flatten: true,
      });
      const transport = new NativeCdpTransport(this.conn, existing.targetId, attached.sessionId);
      await transport.init(this.launchOpts);
      this.openPages.push(new UnifiedBrowserPage(transport));
    }

    if (this.launchOpts.storageState && fs.existsSync(this.launchOpts.storageState)) {
      try {
        const state = JSON.parse(fs.readFileSync(this.launchOpts.storageState, "utf8")) as {
          cookies?: CdpCookie[];
        };
        if (Array.isArray(state.cookies) && state.cookies.length > 0) {
          await this.addCookies(state.cookies);
        }
      } catch {
        // Ignore unreadable storageState
      }
    }
  }

  pages(): UnifiedBrowserPage[] {
    return [...this.openPages];
  }

  async newPage(): Promise<UnifiedBrowserPage> {
    const created = await this.conn.send<{ targetId: string }>("Target.createTarget", {
      url: "about:blank",
    });
    const attached = await this.conn.send<{ sessionId: string }>("Target.attachToTarget", {
      targetId: created.targetId,
      flatten: true,
    });
    const transport = new NativeCdpTransport(this.conn, created.targetId, attached.sessionId);
    await transport.init(this.launchOpts);
    const page = new UnifiedBrowserPage(transport);
    this.openPages.push(page);
    return page;
  }

  async cookies(): Promise<CdpCookie[]> {
    const res = await this.conn
      .send<{ cookies?: CdpCookie[] }>("Storage.getCookies")
      .catch(async () => {
        const p = this.openPages[0];
        if (!p) return { cookies: [] };
        return p.transport.cdp<{ cookies?: CdpCookie[] }>("Network.getAllCookies");
      });
    return Array.isArray(res?.cookies) ? res.cookies : [];
  }

  async addCookies(cookies: CdpCookie[]): Promise<void> {
    if (!Array.isArray(cookies) || cookies.length === 0) return;
    const normalized = normalizeCookies(cookies);
    await this.conn.send("Storage.setCookies", { cookies: normalized }).catch(async () => {
      const p = this.openPages[0];
      if (p) await p.transport.cdp("Network.setCookies", { cookies: normalized }).catch(() => {});
    });
  }

  async storageState(opts?: { path?: string }): Promise<{ cookies: CdpCookie[]; origins: [] }> {
    const cookies = await this.cookies();
    const state = { cookies, origins: [] as [] };
    if (opts?.path) {
      const targetPath = path.resolve(opts.path);
      const dir = path.dirname(targetPath);
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      const tmpPath = `${targetPath}.tmp-${process.pid}-${crypto.randomBytes(6).toString("hex")}`;
      try {
        fs.writeFileSync(tmpPath, JSON.stringify(state, null, 2), { encoding: "utf8", mode: 0o600 });
        if (process.platform !== "win32") {
          try {
            fs.chmodSync(tmpPath, 0o600);
          } catch {}
        }
        fs.renameSync(tmpPath, targetPath);
      } catch (err) {
        try {
          fs.rmSync(tmpPath, { force: true });
        } catch {}
        throw err;
      }
    }
    return state;
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    await this.conn.send("Browser.close").catch(() => {});
    this.conn.close();
    try {
      if (this.proc.exitCode === null && this.proc.signalCode === null) {
        this.proc.kill("SIGTERM");
        await new Promise((r) => setTimeout(r, 250));
        if (this.proc.exitCode === null && this.proc.signalCode === null) {
          this.proc.kill("SIGKILL");
        }
      }
    } catch {
      // Ignore already exited child
    }
    if (this.tempProfileDir) {
      try {
        fs.rmSync(this.tempProfileDir, { recursive: true, force: true });
      } catch {
        // Ignore cleanup errors
      }
    }
  }
}

async function launchChromeWithCdp(
  userDataDir: string,
  options: CdpLaunchOptions,
  tempProfileDir?: string,
): Promise<CdpBrowserContext> {
  const executablePath = resolveSystemChromeExecutablePath(options.executablePath);
  if (!executablePath) {
    throw new Error(
      "未在本机找到 Chrome / Chromium / Edge 浏览器。请安装 Google Chrome 或 Microsoft Edge（无需 npm），或设置环境变量 EMA_CHROME_PATH 指向浏览器可执行文件。",
    );
  }

  fs.mkdirSync(userDataDir, { recursive: true });

  const headless = options.headless ?? true;
  const extraArgs = Array.isArray(options.args) ? options.args : [];
  const args = [
    `--user-data-dir=${userDataDir}`,
    "--remote-debugging-port=0",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-background-networking",
    "--disable-sync",
    "--disable-default-apps",
    ...(headless ? ["--headless=new"] : []),
    ...extraArgs,
    "about:blank",
  ];

  const proc = spawn(executablePath, args, {
    stdio: ["ignore", "ignore", "pipe"],
  });

  let wsUrl: string;
  try {
    wsUrl = await new Promise<string>((resolve, reject) => {
      let stderrBuf = "";
      let settled = false;
      const onStderrData = (chunk: Buffer) => {
        if (settled) return;
        stderrBuf += chunk.toString("utf8");
        if (stderrBuf.length > 8192) {
          stderrBuf = stderrBuf.slice(-4096);
        }
        const m = stderrBuf.match(/DevTools listening on (ws:\/\/[^\s]+)/);
        if (m) done(undefined, m[1]);
      };
      const done = (err?: Error, url?: string) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        proc.stderr?.off("data", onStderrData);
        if (err) {
          try {
            if (proc.exitCode === null && proc.signalCode === null) {
              proc.kill("SIGKILL");
            }
          } catch {}
          reject(err);
        } else {
          resolve(url!);
        }
      };
      const timer = setTimeout(() => {
        done(new Error(`Chrome DevTools 启动超时 (15s)。stderr: ${stderrBuf.slice(-400)}`));
      }, 15_000);

      proc.stderr?.on("data", onStderrData);
      proc.on("error", (err) => done(err));
      proc.on("exit", (code) => {
        if (!settled) {
          done(new Error(`Chrome 进程异常退出 (code=${code})。stderr: ${stderrBuf.slice(-400)}`));
        }
      });
    });
  } catch (err) {
    if (tempProfileDir) {
      try {
        fs.rmSync(tempProfileDir, { recursive: true, force: true });
      } catch {}
    }
    throw err;
  }

  let conn: CdpConnection | null = null;
  try {
    conn = await CdpConnection.connect(wsUrl);
    const ctx = new CdpBrowserContext(proc, conn, options, tempProfileDir);
    await ctx.initInitialPage();
    return ctx;
  } catch (err) {
    try {
      conn?.close();
    } catch {}
    try {
      if (proc.exitCode === null && proc.signalCode === null) {
        proc.kill("SIGKILL");
      }
    } catch {}
    if (tempProfileDir) {
      try {
        fs.rmSync(tempProfileDir, { recursive: true, force: true });
      } catch {}
    }
    throw err;
  }
}

export function createNativeCdpChromiumLauncher(): {
  launchPersistentContext: (userDataDir: string, options?: CdpLaunchOptions) => Promise<CdpBrowserContext>;
  launch: (options?: CdpLaunchOptions) => Promise<{
    newContext: (ctxOpts?: CdpLaunchOptions) => Promise<CdpBrowserContext>;
    close: () => Promise<void>;
  }>;
} {
  return {
    async launchPersistentContext(userDataDir: string, options: CdpLaunchOptions = {}) {
      return launchChromeWithCdp(userDataDir, options);
    },
    async launch(options: CdpLaunchOptions = {}) {
      const openContexts = new Set<CdpBrowserContext>();
      return {
        async newContext(ctxOpts: CdpLaunchOptions = {}) {
          const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "ema-cdp-profile-"));
          const ctx = await launchChromeWithCdp(tempDir, { ...options, ...ctxOpts }, tempDir);
          openContexts.add(ctx);
          const origClose = ctx.close.bind(ctx);
          ctx.close = async () => {
            openContexts.delete(ctx);
            await origClose();
          };
          return ctx;
        },
        async close() {
          for (const ctx of [...openContexts]) {
            await ctx.close().catch(() => {});
          }
          openContexts.clear();
        },
      };
    },
  };
}
