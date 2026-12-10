/**
 * @prism-shadow/ema - Zero-Dependency Browser Driver (PenguinHarness Browser-Use First + Local CDP Fallback)
 *
 * Priority order (zero external npm dependencies, works without `npm` or `playwright`):
 * 1. **PenguinHarness built-in browser / paired Chrome extension** (`/api/builtin-browser` from
 *    `@penguinharness/browser-automation`): reuses the desktop app's built-in Electron browser or
 *    the user's own Chrome (including over remote machine hub relays) without spawning a duplicate browser.
 * 2. **Local Chrome / Chromium / Edge via Node 24 native CDP**: fallback for headless servers
 *    without a desktop window or paired extension, or standalone EMA CLI usage.
 * 3. **Optional `playwright`**: last-resort fallback if installed in the environment.
 */

import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export interface CdpLaunchOptions {
  headless?: boolean;
  executablePath?: string;
  viewport?: { width: number; height: number } | null;
  locale?: string;
  userAgent?: string;
  args?: string[];
  storageState?: string;
}

export interface CdpCookie {
  name: string;
  value: string;
  domain?: string;
  path?: string;
  url?: string;
  expires?: number;
  httpOnly?: boolean;
  secure?: boolean;
  sameSite?: "Strict" | "Lax" | "None";
}

export interface CdpResponseEvent {
  url(): string;
  status(): number;
  text(): Promise<string>;
  json(): Promise<any>;
}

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

  // Fallback: check Playwright's local browser cache if previously downloaded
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
    { resolve: (val: any) => void; reject: (err: Error) => void }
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

  send<T = any>(method: string, params?: Record<string, unknown>, sessionId?: string): Promise<T> {
    if (this.closed) return Promise.reject(new Error("CDP connection is closed"));
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      const payload: Record<string, unknown> = { id, method };
      if (params !== undefined) payload.params = params;
      if (sessionId) payload.sessionId = sessionId;
      try {
        this.ws.send(JSON.stringify(payload));
      } catch (err) {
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

/**
 * Generates an in-page JS helper that queries elements matching a selector string,
 * supporting comma-separated lists and Playwright's `:has-text('...')` pseudo-selector.
 */
function buildSelectorQueryExpression(rawSelector: string): string {
  const parts = rawSelector
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const parsedParts = parts.map((part) => {
    const m = part.match(/^(.*?):has-text\(\s*(['"])(.*?)\2\s*\)\s*$/);
    if (m) {
      return { css: m[1].trim() || "*", hasText: m[3] };
    }
    return { css: part, hasText: null as string | null };
  });
  return `(() => {
    const specs = ${JSON.stringify(parsedParts)};
    const seen = new Set();
    const out = [];
    for (const spec of specs) {
      let nodes = [];
      try { nodes = Array.from(document.querySelectorAll(spec.css)); } catch { continue; }
      for (const el of nodes) {
        if (spec.hasText !== null) {
          const txt = (el.innerText || el.textContent || "");
          if (!txt.includes(spec.hasText)) continue;
        }
        if (!seen.has(el)) {
          seen.add(el);
          out.push(el);
        }
      }
    }
    return out;
  })()`;
}

class CdpLocator {
  constructor(
    private readonly page: CdpPage,
    private readonly selector: string,
    private readonly firstOnly = false,
  ) {}

  first(): CdpLocator {
    return new CdpLocator(this.page, this.selector, true);
  }

  async count(): Promise<number> {
    const queryExpr = buildSelectorQueryExpression(this.selector);
    const n = await this.page.evaluateExpression<number>(`(() => {
      const els = ${queryExpr};
      return ${this.firstOnly ? "els.length > 0 ? 1 : 0" : "els.length"};
    })()`);
    return Number(n) || 0;
  }

  private async getRect(): Promise<{
    visible: boolean;
    x: number;
    y: number;
    width: number;
    height: number;
  } | null> {
    const queryExpr = buildSelectorQueryExpression(this.selector);
    return this.page.evaluateExpression(`(() => {
      const els = ${queryExpr};
      const el = els[0];
      if (!el) return null;
      const st = window.getComputedStyle(el);
      const r = el.getBoundingClientRect();
      const visible = st.display !== "none" && st.visibility !== "hidden" && Number(st.opacity || "1") > 0 && r.width > 0 && r.height > 0;
      return { visible, x: r.x, y: r.y, width: r.width, height: r.height };
    })()`);
  }

  async isVisible(opts?: { timeout?: number }): Promise<boolean> {
    const deadline = Date.now() + Math.max(0, opts?.timeout ?? 0);
    for (;;) {
      const rect = await this.getRect().catch(() => null);
      if (rect?.visible) return true;
      if (Date.now() >= deadline) return false;
      await this.page.waitForTimeout(150);
    }
  }

  async waitFor(opts?: { state?: "visible" | "attached"; timeout?: number }): Promise<void> {
    const state = opts?.state ?? "visible";
    const deadline = Date.now() + (opts?.timeout ?? 15_000);
    while (Date.now() < deadline) {
      const rect = await this.getRect().catch(() => null);
      if (rect && (state === "attached" || rect.visible)) return;
      await this.page.waitForTimeout(150);
    }
    throw new Error(`Timed out waiting for selector "${this.selector}" (${state})`);
  }

  async click(): Promise<void> {
    const queryExpr = buildSelectorQueryExpression(this.selector);
    const pt = await this.page.evaluateExpression<{ x: number; y: number } | null>(`(() => {
      const els = ${queryExpr};
      const el = els[0];
      if (!el) return null;
      el.scrollIntoView({ block: "center", inline: "center" });
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`);
    if (!pt) {
      throw new Error(`Cannot click selector "${this.selector}": element not found`);
    }
    await this.page.cdp("Input.dispatchMouseEvent", {
      type: "mouseMoved",
      x: pt.x,
      y: pt.y,
    });
    await this.page.cdp("Input.dispatchMouseEvent", {
      type: "mousePressed",
      x: pt.x,
      y: pt.y,
      button: "left",
      clickCount: 1,
    });
    await this.page.cdp("Input.dispatchMouseEvent", {
      type: "mouseReleased",
      x: pt.x,
      y: pt.y,
      button: "left",
      clickCount: 1,
    });
  }

  async screenshot(opts?: { type?: "png" | "jpeg"; quality?: number }): Promise<Buffer> {
    const queryExpr = buildSelectorQueryExpression(this.selector);
    const clip = await this.page.evaluateExpression<{
      x: number;
      y: number;
      width: number;
      height: number;
    } | null>(`(() => {
      const els = ${queryExpr};
      const el = els[0];
      if (!el) return null;
      el.scrollIntoView({ block: "center", inline: "center" });
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return null;
      return {
        x: Math.max(0, r.left + window.scrollX),
        y: Math.max(0, r.top + window.scrollY),
        width: r.width,
        height: r.height,
      };
    })()`);
    if (!clip) {
      throw new Error(`Cannot screenshot selector "${this.selector}": element not visible`);
    }
    return this.page.screenshot({
      type: opts?.type,
      quality: opts?.quality,
      clip: { ...clip, scale: 1 },
    });
  }
}

class CdpPage {
  private responseHandlers = new Set<(res: CdpResponseEvent) => void>();
  private requestMeta = new Map<string, { url: string; status: number }>();
  private unsubs: Array<() => void> = [];
  private domLoadedWaiters: Array<() => void> = [];
  private loadWaiters: Array<() => void> = [];

  readonly keyboard = {
    type: async (text: string): Promise<void> => {
      await this.cdp("Input.insertText", { text });
    },
    press: async (keySpec: string): Promise<void> => {
      const parts = keySpec.split("+");
      const mainKey = parts[parts.length - 1] || keySpec;
      let modifiers = 0;
      for (const mod of parts.slice(0, -1)) {
        const m = mod.toLowerCase();
        if (m === "alt") modifiers |= 1;
        else if (m === "control" || m === "ctrl") modifiers |= 2;
        else if (m === "meta" || m === "cmd") modifiers |= 4;
        else if (m === "shift") modifiers |= 8;
      }

      if (modifiers === 2 && mainKey.toLowerCase() === "a") {
        await this.evaluateExpression(`document.execCommand("selectAll")`).catch(() => {});
        return;
      }

      const keyMap: Record<string, { key: string; code: string; vk: number }> = {
        Backspace: { key: "Backspace", code: "Backspace", vk: 8 },
        Tab: { key: "Tab", code: "Tab", vk: 9 },
        Enter: { key: "Enter", code: "Enter", vk: 13 },
        Escape: { key: "Escape", code: "Escape", vk: 27 },
        Delete: { key: "Delete", code: "Delete", vk: 46 },
      };
      const info = keyMap[mainKey] ?? {
        key: mainKey,
        code: mainKey.length === 1 ? `Key${mainKey.toUpperCase()}` : mainKey,
        vk: mainKey.length === 1 ? mainKey.toUpperCase().charCodeAt(0) : 0,
      };
      await this.cdp("Input.dispatchKeyEvent", {
        type: "keyDown",
        modifiers,
        key: info.key,
        code: info.code,
        windowsVirtualKeyCode: info.vk,
        nativeVirtualKeyCode: info.vk,
      });
      await this.cdp("Input.dispatchKeyEvent", {
        type: "keyUp",
        modifiers,
        key: info.key,
        code: info.code,
        windowsVirtualKeyCode: info.vk,
        nativeVirtualKeyCode: info.vk,
      });
    },
  };

  constructor(
    private readonly conn: CdpConnection,
    readonly targetId: string,
    readonly sessionId: string,
  ) {
    this.unsubs.push(
      conn.on("Page.domContentEventFired", (_params, sid) => {
        if (sid !== this.sessionId) return;
        for (const fn of this.domLoadedWaiters.splice(0)) fn();
      }),
    );
    this.unsubs.push(
      conn.on("Page.loadEventFired", (_params, sid) => {
        if (sid !== this.sessionId) return;
        for (const fn of this.loadWaiters.splice(0)) fn();
      }),
    );
    this.unsubs.push(
      conn.on("Network.responseReceived", (params, sid) => {
        if (sid !== this.sessionId) return;
        const reqId = String(params?.requestId || "");
        const url = String(params?.response?.url || "");
        const status = Number(params?.response?.status ?? 200);
        if (reqId) {
          this.requestMeta.set(reqId, { url, status });
        }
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

  on(event: string, handler: (res: CdpResponseEvent) => void): void {
    if (event === "response") {
      this.responseHandlers.add(handler);
    }
  }

  async setExtraHTTPHeaders(headers: Record<string, string>): Promise<void> {
    await this.cdp("Network.setExtraHTTPHeaders", { headers });
  }

  async goto(
    url: string,
    opts?: { waitUntil?: "domcontentloaded" | "load" | "networkidle" | "commit"; timeout?: number },
  ): Promise<void> {
    const waitUntil = opts?.waitUntil ?? "load";
    const timeoutMs = opts?.timeout ?? 30_000;

    let resolveWait!: () => void;
    const waitPromise = new Promise<void>((resolve) => {
      resolveWait = resolve;
    });
    if (waitUntil === "domcontentloaded") {
      this.domLoadedWaiters.push(resolveWait);
    } else if (waitUntil !== "commit") {
      this.loadWaiters.push(resolveWait);
    }

    const nav = await this.cdp<{ errorText?: string }>("Page.navigate", { url });
    if (nav?.errorText) {
      throw new Error(`Navigation failed (${nav.errorText}): ${url}`);
    }
    if (waitUntil === "commit") return;

    await Promise.race([
      waitPromise,
      new Promise<void>((_resolve, reject) =>
        setTimeout(() => reject(new Error(`Navigation timeout (${timeoutMs}ms): ${url}`)), timeoutMs),
      ),
    ]);
    if (waitUntil === "networkidle") {
      await this.waitForTimeout(800);
    }
  }

  async evaluateExpression<T = any>(expression: string): Promise<T> {
    const res = await this.cdp<{
      result?: { value?: T; type?: string };
      exceptionDetails?: { text?: string; exception?: { description?: string } };
    }>("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res?.exceptionDetails) {
      const msg =
        res.exceptionDetails.exception?.description ||
        res.exceptionDetails.text ||
        "Runtime.evaluate exception";
      throw new Error(msg);
    }
    return res?.result?.value as T;
  }

  async evaluate<T = any>(fnOrExpr: string | ((...args: any[]) => T), arg?: unknown): Promise<T> {
    if (typeof fnOrExpr === "string") {
      return this.evaluateExpression<T>(fnOrExpr);
    }
    const serializedArg = arg === undefined ? "" : JSON.stringify(arg);
    const expr = `(${fnOrExpr.toString()})(${serializedArg})`;
    return this.evaluateExpression<T>(expr);
  }

  locator(selector: string): CdpLocator {
    return new CdpLocator(this, selector, false);
  }

  async waitForSelector(
    selector: string,
    opts?: { state?: "visible" | "attached"; timeout?: number },
  ): Promise<void> {
    await this.locator(selector).waitFor(opts);
  }

  async screenshot(opts?: {
    type?: "png" | "jpeg";
    quality?: number;
    clip?: { x: number; y: number; width: number; height: number; scale: number };
  }): Promise<Buffer> {
    const format = opts?.type === "jpeg" ? "jpeg" : "png";
    const params: Record<string, unknown> = { format };
    if (format === "jpeg" && typeof opts?.quality === "number") {
      params.quality = opts.quality;
    }
    if (opts?.clip) {
      params.clip = opts.clip;
    }
    const res = await this.cdp<{ data: string }>("Page.captureScreenshot", params);
    return Buffer.from(res.data, "base64");
  }

  waitForTimeout(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));
  }

  async close(): Promise<void> {
    for (const u of this.unsubs.splice(0)) u();
    this.responseHandlers.clear();
    await this.conn.send("Target.closeTarget", { targetId: this.targetId }).catch(() => {});
  }
}

class CdpBrowserContext {
  private openPages: CdpPage[] = [];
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
      const page = new CdpPage(this.conn, existing.targetId, attached.sessionId);
      await page.init(this.launchOpts);
      this.openPages.push(page);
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

  pages(): CdpPage[] {
    return [...this.openPages];
  }

  async newPage(): Promise<CdpPage> {
    const created = await this.conn.send<{ targetId: string }>("Target.createTarget", {
      url: "about:blank",
    });
    const attached = await this.conn.send<{ sessionId: string }>("Target.attachToTarget", {
      targetId: created.targetId,
      flatten: true,
    });
    const page = new CdpPage(this.conn, created.targetId, attached.sessionId);
    await page.init(this.launchOpts);
    this.openPages.push(page);
    return page;
  }

  async cookies(): Promise<CdpCookie[]> {
    const res = await this.conn
      .send<{ cookies?: CdpCookie[] }>("Storage.getCookies")
      .catch(async () => {
        const p = this.openPages[0];
        if (!p) return { cookies: [] };
        return p.cdp<{ cookies?: CdpCookie[] }>("Network.getAllCookies");
      });
    return Array.isArray(res?.cookies) ? res.cookies : [];
  }

  async addCookies(cookies: CdpCookie[]): Promise<void> {
    if (!Array.isArray(cookies) || cookies.length === 0) return;
    const normalized = cookies.map((c) => ({
      name: c.name,
      value: c.value,
      domain: c.domain,
      path: c.path || "/",
      ...(c.url ? { url: c.url } : {}),
      ...(typeof c.expires === "number" ? { expires: c.expires } : {}),
      ...(typeof c.httpOnly === "boolean" ? { httpOnly: c.httpOnly } : {}),
      ...(typeof c.secure === "boolean" ? { secure: c.secure } : {}),
      ...(c.sameSite ? { sameSite: c.sameSite } : {}),
    }));
    await this.conn.send("Storage.setCookies", { cookies: normalized }).catch(async () => {
      const p = this.openPages[0];
      if (p) await p.cdp("Network.setCookies", { cookies: normalized }).catch(() => {});
    });
  }

  async storageState(opts?: { path?: string }): Promise<{ cookies: CdpCookie[]; origins: [] }> {
    const cookies = await this.cookies();
    const state = { cookies, origins: [] as [] };
    if (opts?.path) {
      fs.mkdirSync(path.dirname(opts.path), { recursive: true });
      fs.writeFileSync(opts.path, JSON.stringify(state, null, 2), "utf8");
    }
    return state;
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    await this.conn.send("Browser.close").catch(() => {});
    this.conn.close();
    try {
      if (this.proc.exitCode === null && !this.proc.killed) {
        this.proc.kill("SIGTERM");
        await new Promise((r) => setTimeout(r, 250));
        if (this.proc.exitCode === null && !this.proc.killed) {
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

  const wsUrl = await new Promise<string>((resolve, reject) => {
    let stderrBuf = "";
    let settled = false;
    const done = (err?: Error, url?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) {
        try {
          proc.kill("SIGKILL");
        } catch {}
        reject(err);
      } else {
        resolve(url!);
      }
    };
    const timer = setTimeout(() => {
      done(
        new Error(
          `Chrome DevTools 启动超时 (15s)。stderr: ${stderrBuf.slice(-400)}`,
        ),
      );
    }, 15_000);

    proc.stderr?.on("data", (chunk: Buffer) => {
      stderrBuf += chunk.toString("utf8");
      const m = stderrBuf.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (m) done(undefined, m[1]);
    });
    proc.on("error", (err) => done(err));
    proc.on("exit", (code) => {
      if (!settled) {
        done(
          new Error(
            `Chrome 进程异常退出 (code=${code})。stderr: ${stderrBuf.slice(-400)}`,
          ),
        );
      }
    });
  });

  const conn = await CdpConnection.connect(wsUrl);
  const ctx = new CdpBrowserContext(proc, conn, options, tempProfileDir);
  await ctx.initInitialPage();
  return ctx;
}

/**
 * Creates a Playwright-compatible `chromium` launcher backed by zero-dep native Node 24 CDP.
 */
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
      let activeCtx: CdpBrowserContext | null = null;
      return {
        async newContext(ctxOpts: CdpLaunchOptions = {}) {
          const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "ema-cdp-profile-"));
          activeCtx = await launchChromeWithCdp(
            tempDir,
            { ...options, ...ctxOpts },
            tempDir,
          );
          return activeCtx;
        },
        async close() {
          if (activeCtx) {
            await activeCtx.close();
            activeCtx = null;
          }
        },
      };
    },
  };
}

export interface PenguinBrowserConnection {
  baseUrl: string;
  token: string;
}

/**
 * Resolves the local PenguinHarness server URL and bearer token for `/api/builtin-browser`.
 */
export function resolvePenguinBrowserConnection(): PenguinBrowserConnection | null {
  let baseUrl = (process.env.PENGUIN_API_URL || "").trim();
  let token = (process.env.PENGUIN_API_TOKEN || "").trim();

  const candidateRoots = [
    process.env.EMA_PENGUIN_DATA_ROOT,
    process.env.PENGUIN_HOME,
    path.join(os.homedir(), ".penguin"),
  ].filter((p): p is string => Boolean(p && p.trim()));

  for (const root of candidateRoots) {
    if (!baseUrl) {
      const lockPath = path.join(root, "server.lock");
      if (fs.existsSync(lockPath)) {
        try {
          const lock = JSON.parse(fs.readFileSync(lockPath, "utf8")) as { port?: number };
          if (lock?.port) baseUrl = `http://localhost:${lock.port}`;
        } catch {
          // Ignore malformed lock file
        }
      }
    }
    if (!token) {
      const tokenPath = path.join(root, "api-token");
      if (fs.existsSync(tokenPath)) {
        try {
          token = fs.readFileSync(tokenPath, "utf8").trim();
        } catch {
          // Ignore unreadable token file
        }
      }
    }
    if (baseUrl && token) break;
  }

  if (!baseUrl) return null;
  return {
    baseUrl: baseUrl.replace(/\/+$/, ""),
    token,
  };
}

/**
 * Probes PenguinHarness `/api/builtin-browser/status` to see if the host's built-in browser
 * or user's paired Chrome extension is currently available.
 */
export async function probePenguinBuiltinBrowser(
  conn?: PenguinBrowserConnection | null,
  fetchImpl: typeof fetch = fetch,
): Promise<{ available: boolean; backend?: string; connection?: PenguinBrowserConnection }> {
  const resolved = conn ?? resolvePenguinBrowserConnection();
  if (!resolved) return { available: false };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1500);
  try {
    const res = await fetchImpl(`${resolved.baseUrl}/api/builtin-browser/status`, {
      method: "GET",
      headers: {
        ...(resolved.token ? { Authorization: `Bearer ${resolved.token}` } : {}),
      },
      signal: controller.signal,
    });
    if (!res.ok) return { available: false };
    const data = (await res.json().catch(() => null)) as {
      available?: boolean;
      backend?: string;
    } | null;
    if (data?.available === true) {
      return { available: true, backend: data.backend, connection: resolved };
    }
    return { available: false };
  } catch {
    return { available: false };
  } finally {
    clearTimeout(timer);
  }
}

class PenguinBrowserLocator {
  constructor(
    private readonly page: PenguinBrowserPage,
    private readonly selector: string,
    private readonly firstOnly = false,
  ) {}

  first(): PenguinBrowserLocator {
    return new PenguinBrowserLocator(this.page, this.selector, true);
  }

  async count(): Promise<number> {
    const queryExpr = buildSelectorQueryExpression(this.selector);
    const n = await this.page.evaluateExpression<number>(`(() => {
      const els = ${queryExpr};
      return ${this.firstOnly ? "els.length > 0 ? 1 : 0" : "els.length"};
    })()`);
    return Number(n) || 0;
  }

  private async getRect(): Promise<{
    visible: boolean;
    x: number;
    y: number;
    width: number;
    height: number;
  } | null> {
    const queryExpr = buildSelectorQueryExpression(this.selector);
    return this.page.evaluateExpression(`(() => {
      const els = ${queryExpr};
      const el = els[0];
      if (!el) return null;
      const st = window.getComputedStyle(el);
      const r = el.getBoundingClientRect();
      const visible = st.display !== "none" && st.visibility !== "hidden" && Number(st.opacity || "1") > 0 && r.width > 0 && r.height > 0;
      return { visible, x: r.x, y: r.y, width: r.width, height: r.height };
    })()`);
  }

  async isVisible(opts?: { timeout?: number }): Promise<boolean> {
    const deadline = Date.now() + Math.max(0, opts?.timeout ?? 0);
    for (;;) {
      const rect = await this.getRect().catch(() => null);
      if (rect?.visible) return true;
      if (Date.now() >= deadline) return false;
      await this.page.waitForTimeout(150);
    }
  }

  async waitFor(opts?: { state?: "visible" | "attached"; timeout?: number }): Promise<void> {
    const state = opts?.state ?? "visible";
    const deadline = Date.now() + (opts?.timeout ?? 15_000);
    while (Date.now() < deadline) {
      const rect = await this.getRect().catch(() => null);
      if (rect && (state === "attached" || rect.visible)) return;
      await this.page.waitForTimeout(150);
    }
    throw new Error(`Timed out waiting for selector "${this.selector}" (${state})`);
  }

  async click(): Promise<void> {
    if (!this.selector.includes(":has-text(")) {
      try {
        await this.page.api("POST", `/tabs/${this.page.tabId}/click`, {
          selector: this.selector,
          index: 0,
        });
        return;
      } catch {
        // Fall back to coordinate click below
      }
    }
    const queryExpr = buildSelectorQueryExpression(this.selector);
    const pt = await this.page.evaluateExpression<{ x: number; y: number } | null>(`(() => {
      const els = ${queryExpr};
      const el = els[0];
      if (!el) return null;
      el.scrollIntoView({ block: "center", inline: "center" });
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`);
    if (!pt) {
      throw new Error(`Cannot click selector "${this.selector}": element not found`);
    }
    await this.page.api("POST", `/tabs/${this.page.tabId}/click`, { x: pt.x, y: pt.y });
  }

  async screenshot(opts?: { type?: "png" | "jpeg"; quality?: number }): Promise<Buffer> {
    const queryExpr = buildSelectorQueryExpression(this.selector);
    const clip = await this.page.evaluateExpression<{
      x: number;
      y: number;
      width: number;
      height: number;
    } | null>(`(() => {
      const els = ${queryExpr};
      const el = els[0];
      if (!el) return null;
      el.scrollIntoView({ block: "center", inline: "center" });
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return null;
      return {
        x: Math.max(0, r.left + window.scrollX),
        y: Math.max(0, r.top + window.scrollY),
        width: r.width,
        height: r.height,
      };
    })()`);
    if (!clip) {
      throw new Error(`Cannot screenshot selector "${this.selector}": element not visible`);
    }
    return this.page.screenshot({
      type: opts?.type,
      quality: opts?.quality,
      clip: { ...clip, scale: 1 },
    });
  }
}

class PenguinBrowserPage {
  private closed = false;

  readonly keyboard = {
    type: async (text: string): Promise<void> => {
      await this.api("POST", `/tabs/${this.tabId}/type`, { text });
    },
    press: async (keySpec: string): Promise<void> => {
      const parts = keySpec.split("+");
      const mainKey = parts[parts.length - 1] || keySpec;
      let modifiers = 0;
      for (const mod of parts.slice(0, -1)) {
        const m = mod.toLowerCase();
        if (m === "alt") modifiers |= 1;
        else if (m === "control" || m === "ctrl") modifiers |= 2;
        else if (m === "meta" || m === "cmd") modifiers |= 4;
        else if (m === "shift") modifiers |= 8;
      }
      if (modifiers === 2 && mainKey.toLowerCase() === "a") {
        await this.evaluateExpression(`document.execCommand("selectAll")`).catch(() => {});
        return;
      }
      const keyMap: Record<string, { key: string; code: string; vk: number }> = {
        Backspace: { key: "Backspace", code: "Backspace", vk: 8 },
        Tab: { key: "Tab", code: "Tab", vk: 9 },
        Enter: { key: "Enter", code: "Enter", vk: 13 },
        Escape: { key: "Escape", code: "Escape", vk: 27 },
        Delete: { key: "Delete", code: "Delete", vk: 46 },
      };
      const info = keyMap[mainKey] ?? {
        key: mainKey,
        code: mainKey.length === 1 ? `Key${mainKey.toUpperCase()}` : mainKey,
        vk: mainKey.length === 1 ? mainKey.toUpperCase().charCodeAt(0) : 0,
      };
      await this.cdp("Input.dispatchKeyEvent", {
        type: "keyDown",
        modifiers,
        key: info.key,
        code: info.code,
        windowsVirtualKeyCode: info.vk,
        nativeVirtualKeyCode: info.vk,
      });
      await this.cdp("Input.dispatchKeyEvent", {
        type: "keyUp",
        modifiers,
        key: info.key,
        code: info.code,
        windowsVirtualKeyCode: info.vk,
        nativeVirtualKeyCode: info.vk,
      });
    },
  };

  constructor(
    private readonly conn: PenguinBrowserConnection,
    readonly tabId: number,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async api<T = any>(method: string, subPath: string, body?: Record<string, unknown>): Promise<T> {
    const res = await this.fetchImpl(`${this.conn.baseUrl}/api/builtin-browser${subPath}`, {
      method,
      headers: {
        ...(this.conn.token ? { Authorization: `Bearer ${this.conn.token}` } : {}),
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    if (res.status === 204) return undefined as T;
    const text = await res.text();
    let json: any = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    if (!res.ok) {
      const msg = json?.error?.message || json?.message || text || `HTTP ${res.status}`;
      throw new Error(`[PenguinBrowser] ${method} ${subPath} failed (${res.status}): ${msg}`);
    }
    return json as T;
  }

  async cdp<T = any>(method: string, params?: Record<string, unknown>): Promise<T> {
    const res = await this.api<{ result: T }>("POST", `/tabs/${this.tabId}/cdp`, {
      method,
      ...(params !== undefined ? { params } : {}),
    });
    return res?.result;
  }

  on(_event: string, _handler: (res: CdpResponseEvent) => void): void {
    // Penguin's /api/builtin-browser is request/response HTTP; callers already fall back to DOM/cookie polling.
  }

  async setExtraHTTPHeaders(headers: Record<string, string>): Promise<void> {
    await this.cdp("Network.setExtraHTTPHeaders", { headers }).catch(() => {});
  }

  async goto(
    url: string,
    opts?: { waitUntil?: "domcontentloaded" | "load" | "networkidle" | "commit"; timeout?: number },
  ): Promise<void> {
    await this.api("POST", `/tabs/${this.tabId}/navigate`, { url });
    if (opts?.waitUntil === "networkidle") {
      await this.waitForTimeout(800);
    }
  }

  async evaluateExpression<T = any>(expression: string): Promise<T> {
    const res = await this.api<{
      status: "success" | "failed";
      value?: T;
      error?: string;
    }>("POST", `/tabs/${this.tabId}/exec`, {
      script: `return await (${expression});`,
      noMonitor: true,
      timeoutMs: 30_000,
    });
    if (res?.status === "failed") {
      throw new Error(res.error || "PenguinBrowser exec failed");
    }
    return res?.value as T;
  }

  async evaluate<T = any>(fnOrExpr: string | ((...args: any[]) => T), arg?: unknown): Promise<T> {
    if (typeof fnOrExpr === "string") {
      return this.evaluateExpression<T>(fnOrExpr);
    }
    const serializedArg = arg === undefined ? "" : JSON.stringify(arg);
    return this.evaluateExpression<T>(`(${fnOrExpr.toString()})(${serializedArg})`);
  }

  locator(selector: string): PenguinBrowserLocator {
    return new PenguinBrowserLocator(this, selector, false);
  }

  async waitForSelector(
    selector: string,
    opts?: { state?: "visible" | "attached"; timeout?: number },
  ): Promise<void> {
    await this.locator(selector).waitFor(opts);
  }

  async screenshot(opts?: {
    type?: "png" | "jpeg";
    quality?: number;
    clip?: { x: number; y: number; width: number; height: number; scale: number };
  }): Promise<Buffer> {
    // Prefer CDP captureScreenshot when jpeg quality or element clip is requested
    if (opts?.type === "jpeg" || opts?.clip) {
      try {
        const format = opts?.type === "jpeg" ? "jpeg" : "png";
        const params: Record<string, unknown> = { format };
        if (format === "jpeg" && typeof opts?.quality === "number") {
          params.quality = opts.quality;
        }
        if (opts?.clip) {
          params.clip = opts.clip;
        }
        const res = await this.cdp<{ data: string }>("Page.captureScreenshot", params);
        if (res?.data) return Buffer.from(res.data, "base64");
      } catch {
        // Fall back to Penguin's /screenshot endpoint below
      }
    }
    const shot = await this.api<{ mime: string; data: string }>(
      "POST",
      `/tabs/${this.tabId}/screenshot`,
      {},
    );
    return Buffer.from(shot.data, "base64");
  }

  waitForTimeout(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    await this.api("DELETE", `/tabs/${this.tabId}`).catch(() => {});
  }
}

class PenguinBrowserContext {
  private openPages: PenguinBrowserPage[] = [];
  private closed = false;

  constructor(
    private readonly conn: PenguinBrowserConnection,
    private readonly launchOpts: CdpLaunchOptions,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  pages(): PenguinBrowserPage[] {
    return [...this.openPages];
  }

  async newPage(): Promise<PenguinBrowserPage> {
    const res = await this.fetchImpl(`${this.conn.baseUrl}/api/builtin-browser/tabs`, {
      method: "POST",
      headers: {
        ...(this.conn.token ? { Authorization: `Bearer ${this.conn.token}` } : {}),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ url: "about:blank", activate: false }),
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => "");
      throw new Error(`[PenguinBrowser] Failed to open tab (${res.status}): ${txt}`);
    }
    const data = (await res.json()) as { tab?: { id: number } };
    if (typeof data?.tab?.id !== "number") {
      throw new Error("[PenguinBrowser] POST /tabs returned no tab id");
    }
    const page = new PenguinBrowserPage(this.conn, data.tab.id, this.fetchImpl);
    if (this.launchOpts.viewport) {
      await page
        .api("POST", `/tabs/${page.tabId}/viewport`, {
          width: this.launchOpts.viewport.width,
          height: this.launchOpts.viewport.height,
        })
        .catch(() => {});
    }
    this.openPages.push(page);
    return page;
  }

  async cookies(): Promise<CdpCookie[]> {
    const page = this.openPages[0];
    if (!page) return [];
    const res = await page
      .cdp<{ cookies?: CdpCookie[] }>("Storage.getCookies")
      .catch(() => page.cdp<{ cookies?: CdpCookie[] }>("Network.getAllCookies"))
      .catch(() => ({ cookies: [] }));
    return Array.isArray(res?.cookies) ? res.cookies : [];
  }

  async addCookies(cookies: CdpCookie[]): Promise<void> {
    const page = this.openPages[0];
    if (!page || !Array.isArray(cookies) || cookies.length === 0) return;
    const normalized = cookies.map((c) => ({
      name: c.name,
      value: c.value,
      domain: c.domain,
      path: c.path || "/",
      ...(c.url ? { url: c.url } : {}),
      ...(typeof c.expires === "number" ? { expires: c.expires } : {}),
      ...(typeof c.httpOnly === "boolean" ? { httpOnly: c.httpOnly } : {}),
      ...(typeof c.secure === "boolean" ? { secure: c.secure } : {}),
      ...(c.sameSite ? { sameSite: c.sameSite } : {}),
    }));
    await page
      .cdp("Storage.setCookies", { cookies: normalized })
      .catch(() => page.cdp("Network.setCookies", { cookies: normalized }))
      .catch(() => {});
  }

  async storageState(opts?: { path?: string }): Promise<{ cookies: CdpCookie[]; origins: [] }> {
    const cookies = await this.cookies();
    const state = { cookies, origins: [] as [] };
    if (opts?.path) {
      fs.mkdirSync(path.dirname(opts.path), { recursive: true });
      fs.writeFileSync(opts.path, JSON.stringify(state, null, 2), "utf8");
    }
    return state;
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    for (const p of this.openPages.splice(0)) {
      await p.close().catch(() => {});
    }
  }
}

/**
 * Creates a Playwright-compatible launcher backed by PenguinHarness's `/api/builtin-browser`.
 */
export function createPenguinBuiltinBrowserLauncher(
  conn: PenguinBrowserConnection,
  fetchImpl: typeof fetch = fetch,
): {
  launchPersistentContext: (_userDataDir: string, options?: CdpLaunchOptions) => Promise<PenguinBrowserContext>;
  launch: (options?: CdpLaunchOptions) => Promise<{
    newContext: (ctxOpts?: CdpLaunchOptions) => Promise<PenguinBrowserContext>;
    close: () => Promise<void>;
  }>;
} {
  return {
    async launchPersistentContext(_userDataDir: string, options: CdpLaunchOptions = {}) {
      const ctx = new PenguinBrowserContext(conn, options, fetchImpl);
      await ctx.newPage();
      return ctx;
    },
    async launch(options: CdpLaunchOptions = {}) {
      let activeCtx: PenguinBrowserContext | null = null;
      return {
        async newContext(ctxOpts: CdpLaunchOptions = {}) {
          activeCtx = new PenguinBrowserContext(conn, { ...options, ...ctxOpts }, fetchImpl);
          await activeCtx.newPage();
          return activeCtx;
        },
        async close() {
          if (activeCtx) {
            await activeCtx.close();
            activeCtx = null;
          }
        },
      };
    },
  };
}

/**
 * Resolves a browser launcher with zero required external dependencies:
 * 1. If PenguinHarness `/api/builtin-browser` (Desktop built-in browser or paired Chrome extension)
 *    is available, reuses it directly — no duplicate browser process, works even without local Chrome.
 * 2. Otherwise if a local Chrome / Chromium / Edge binary is available on disk (Linux / macOS / Windows
 *    or existing Playwright cache), uses the zero-dependency native Node 24 CDP driver.
 * 3. Otherwise falls back to optional `playwright` if installed in the environment.
 */
export async function loadChromiumLauncher(explicitExecutablePath?: string): Promise<any> {
  if (!explicitExecutablePath && process.env.EMA_DISABLE_PENGUIN_BROWSER !== "1") {
    const probe = await probePenguinBuiltinBrowser();
    if (probe.available && probe.connection) {
      return createPenguinBuiltinBrowserLauncher(probe.connection);
    }
  }
  const localChrome = resolveSystemChromeExecutablePath(explicitExecutablePath);
  if (localChrome) {
    return createNativeCdpChromiumLauncher();
  }
  try {
    const mod = await import("playwright");
    if (mod?.chromium) return mod.chromium;
  } catch {
    // No playwright installed either
  }
  throw new Error(
    "未检测到可用的 Penguin 内置浏览器 / 已配对 Chrome 扩展，也未在本机找到 Chrome / Chromium / Edge。请在 PenguinHarness 中开启浏览器插件或安装 Chrome / Edge 后重试。",
  );
}
