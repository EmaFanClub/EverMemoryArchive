/**
 * @penguinharness/ema-world-bilibili - Zero-Dependency Browser Driver
 * (PenguinHarness Browser-Use First + Local CDP Fallback)
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  createNativeCdpChromiumLauncher,
  resolveSystemChromeExecutablePath,
} from "./cdp-native.js";
import {
  UnifiedBrowserPage,
  normalizeCookies,
  type BrowserPageTransport,
  type CdpCookie,
  type CdpLaunchOptions,
  type PenguinBrowserConnection,
} from "./cdp-page.js";

export {
  createNativeCdpChromiumLauncher,
  resolveSystemChromeExecutablePath,
} from "./cdp-native.js";
export type {
  CdpCookie,
  CdpLaunchOptions,
  CdpResponseEvent,
  PenguinBrowserConnection,
} from "./cdp-page.js";

/**
 * Resolves the local PenguinHarness server URL and bearer token for `/api/builtin-browser`.
 * Reads `api-token` fresh per call so token rotations across Harness restarts are honored.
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

class PenguinBrowserTransport implements BrowserPageTransport {
  private closed = false;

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

  async navigate(
    url: string,
    opts?: { waitUntil?: "domcontentloaded" | "load" | "networkidle" | "commit"; timeout?: number },
  ): Promise<void> {
    await this.api("POST", `/tabs/${this.tabId}/navigate`, { url });
    if (opts?.waitUntil === "networkidle") {
      await new Promise((r) => setTimeout(r, 800));
    }
  }

  async clickSelector(selector: string): Promise<boolean> {
    await this.api("POST", `/tabs/${this.tabId}/click`, { selector, index: 0 });
    return true;
  }

  async clickPoint(x: number, y: number): Promise<void> {
    await this.api("POST", `/tabs/${this.tabId}/click`, { x, y });
  }

  async typeText(text: string): Promise<void> {
    await this.api("POST", `/tabs/${this.tabId}/type`, { text });
  }

  async captureNativeScreenshot(): Promise<Buffer> {
    const shot = await this.api<{ mime: string; data: string }>(
      "POST",
      `/tabs/${this.tabId}/screenshot`,
      {},
    );
    return Buffer.from(shot.data, "base64");
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    await this.api("DELETE", `/tabs/${this.tabId}`).catch(() => {});
  }
}

class MissingBuiltinSession extends Error {}

class PenguinBrowserContext {
  private openPages: UnifiedBrowserPage[] = [];
  private closed = false;

  constructor(
    private readonly conn: PenguinBrowserConnection,
    private readonly launchOpts: CdpLaunchOptions,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  pages(): UnifiedBrowserPage[] {
    return [...this.openPages];
  }

  async newPage(): Promise<UnifiedBrowserPage> {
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
      const message = `[PenguinBrowser] Failed to open tab (${res.status}): ${txt}`;
      if (res.status === 422 && /\bno_such_session\b/.test(txt)) throw new MissingBuiltinSession(message);
      throw new Error(message);
    }
    const data = (await res.json()) as { tab?: { id: number } };
    if (typeof data?.tab?.id !== "number") {
      throw new Error("[PenguinBrowser] POST /tabs returned no tab id");
    }
    const transport = new PenguinBrowserTransport(this.conn, data.tab.id, this.fetchImpl);
    if (this.launchOpts.viewport) {
      await transport
        .api("POST", `/tabs/${transport.tabId}/viewport`, {
          width: this.launchOpts.viewport.width,
          height: this.launchOpts.viewport.height,
        })
        .catch(() => {});
    }
    const page = new UnifiedBrowserPage(transport);
    this.openPages.push(page);
    return page;
  }

  async cookies(): Promise<CdpCookie[]> {
    const page = this.openPages[0];
    if (!page) return [];
    const res = await page.transport
      .cdp<{ cookies?: CdpCookie[] }>("Network.getAllCookies")
      .catch(() => ({ cookies: [] }));
    return Array.isArray(res?.cookies) ? res.cookies : [];
  }

  async addCookies(cookies: CdpCookie[]): Promise<void> {
    const page = this.openPages[0];
    if (!page || !Array.isArray(cookies) || cookies.length === 0) return;
    await page.transport
      .cdp("Network.setCookies", { cookies: normalizeCookies(cookies) })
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

export function createPenguinBuiltinBrowserLauncher(
  conn: PenguinBrowserConnection,
  fetchImpl: typeof fetch = fetch,
): {
  launchPersistentContext: (
    _userDataDir: string,
    options?: CdpLaunchOptions,
  ) => Promise<PenguinBrowserContext>;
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
      const openContexts = new Set<PenguinBrowserContext>();
      return {
        async newContext(ctxOpts: CdpLaunchOptions = {}) {
          const ctx = new PenguinBrowserContext(conn, { ...options, ...ctxOpts }, fetchImpl);
          await ctx.newPage();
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

/**
 * Resolves a browser launcher with zero required external dependencies:
 * 1. PenguinHarness `/api/builtin-browser` (Desktop built-in browser or paired Chrome extension)
 * 2. Local Chrome / Chromium / Edge via native Node 24 CDP
 * 3. Optional `playwright` if installed in the environment
 */
export async function loadChromiumLauncher(explicitExecutablePath?: string): Promise<any> {
  if (!explicitExecutablePath && process.env.EMA_DISABLE_PENGUIN_BROWSER !== "1") {
    const probe = await probePenguinBuiltinBrowser();
    if (probe.available && probe.connection) {
      const builtin = createPenguinBuiltinBrowserLauncher(probe.connection);
      if (probe.backend !== "builtin") return builtin;
      return {
        ...builtin,
        async launchPersistentContext(dir: string, options: CdpLaunchOptions = {}) {
          try {
            return await builtin.launchPersistentContext(dir, options);
          } catch (err) {
            // The host can report ready while it has no browser session.
            // Only switch before the first tab exists, never replay a page action.
            if (!(err instanceof MissingBuiltinSession)) throw err;
            if (!resolveSystemChromeExecutablePath(options.executablePath)) throw err;
            // Keep native Chrome sandboxed and headless previews silent.
            const args = (options.args ?? []).filter(
              (arg) => arg !== "--no-sandbox" && arg !== "--disable-setuid-sandbox",
            );
            if (options.headless !== false) args.push("--mute-audio", "--autoplay-policy=user-gesture-required");
            return createNativeCdpChromiumLauncher().launchPersistentContext(dir, { ...options, args });
          }
        },
      };
    }
  }
  const localChrome = resolveSystemChromeExecutablePath(explicitExecutablePath);
  if (localChrome) {
    return createNativeCdpChromiumLauncher();
  }
  try {
    const mod: any = await import("playwright" as string);
    if (mod?.chromium) return mod.chromium;
  } catch {
    // No playwright installed either
  }
  throw new Error(
    "未检测到可用的 Penguin 内置浏览器 / 已配对 Chrome 扩展，也未在本机找到 Chrome / Chromium / Edge。请在 PenguinHarness 中开启浏览器插件或安装 Chrome / Edge 后重试。",
  );
}
