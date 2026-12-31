/**
 * @penguinharness/ema-world-bilibili - Shared CDP Page Abstraction, DomLocator & CallFunctionOn
 */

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

export interface PenguinBrowserConnection {
  baseUrl: string;
  token: string;
}

export interface BrowserPageTransport {
  cdp<T = any>(method: string, params?: Record<string, unknown>): Promise<T>;
  navigate(
    url: string,
    opts?: { waitUntil?: "domcontentloaded" | "load" | "networkidle" | "commit"; timeout?: number },
  ): Promise<void>;
  clickSelector?(selector: string): Promise<boolean>;
  clickPoint(x: number, y: number): Promise<void>;
  typeText(text: string): Promise<void>;
  captureNativeScreenshot?(): Promise<Buffer>;
  onResponse?(handler: (res: CdpResponseEvent) => void): void;
  close(): Promise<void>;
}

interface SelectorSpec {
  css: string;
  hasText: string | null;
}

/**
 * Invokes a compiled JS function inside the page using standard CDP `Runtime.callFunctionOn`
 * with structured protocol `arguments` — zero string interpolation of arguments into JS source.
 */
export async function callFunctionViaCdp<T = any>(
  transport: BrowserPageTransport,
  fn: (...args: any[]) => T | Promise<T>,
  arg?: unknown,
): Promise<T> {
  if (typeof fn !== "function") {
    throw new TypeError(
      "Browser page.evaluate() requires a function (raw string evaluation is disabled).",
    );
  }
  const globalEval = await transport.cdp<{
    result?: { objectId?: string };
    exceptionDetails?: { text?: string };
  }>("Runtime.evaluate", {
    expression: "globalThis",
    returnByValue: false,
  });
  const objectId = globalEval?.result?.objectId;
  if (!objectId) {
    throw new Error("CDP Runtime.evaluate(globalThis) did not return an objectId.");
  }

  const fnSource = Function.prototype.toString.call(fn);
  const functionDeclaration = `async function(...__emaArgs) { return await (${fnSource})(...__emaArgs); }`;
  try {
    const callRes = await transport.cdp<{
      result?: { value?: T; type?: string };
      exceptionDetails?: { text?: string; exception?: { description?: string } };
    }>("Runtime.callFunctionOn", {
      objectId,
      functionDeclaration,
      arguments: arg === undefined ? [] : [{ value: arg }],
      awaitPromise: true,
      returnByValue: true,
    });
    if (callRes?.exceptionDetails) {
      const msg =
        callRes.exceptionDetails.exception?.description ||
        callRes.exceptionDetails.text ||
        "CDP Runtime.callFunctionOn exception";
      throw new Error(msg);
    }
    return callRes?.result?.value as T;
  } finally {
    await transport.cdp("Runtime.releaseObject", { objectId }).catch(() => {});
  }
}

function parseSelectorSpecs(rawSelector: string): SelectorSpec[] {
  return rawSelector
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((part) => {
      const m = part.match(/^(.*?):has-text\(\s*(['"])(.*?)\2\s*\)\s*$/);
      if (m) {
        return { css: m[1].trim() || "*", hasText: m[3] };
      }
      return { css: part, hasText: null };
    });
}

export class DomLocator {
  private readonly specs: SelectorSpec[];

  constructor(
    private readonly page: UnifiedBrowserPage,
    private readonly selector: string,
    private readonly firstOnly = false,
  ) {
    this.specs = parseSelectorSpecs(selector);
  }

  first(): DomLocator {
    return new DomLocator(this.page, this.selector, true);
  }

  async count(): Promise<number> {
    const n = await this.page.evaluate(
      ({ specs, firstOnly }: { specs: SelectorSpec[]; firstOnly: boolean }) => {
        const seen = new Set<Element>();
        for (const spec of specs) {
          let nodes: Element[] = [];
          try {
            nodes = Array.from(document.querySelectorAll(spec.css));
          } catch {
            continue;
          }
          for (const el of nodes) {
            if (spec.hasText !== null) {
              const txt = (el as HTMLElement).innerText || el.textContent || "";
              if (!txt.includes(spec.hasText)) continue;
            }
            seen.add(el);
          }
        }
        return firstOnly ? (seen.size > 0 ? 1 : 0) : seen.size;
      },
      { specs: this.specs, firstOnly: this.firstOnly },
    );
    return Number(n) || 0;
  }

  private async queryFirstMetrics(mode: "rect" | "click" | "clip"): Promise<{
    visible?: boolean;
    x: number;
    y: number;
    width?: number;
    height?: number;
  } | null> {
    return this.page.evaluate(
      ({ specs, queryMode }: { specs: SelectorSpec[]; queryMode: "rect" | "click" | "clip" }) => {
        let el: Element | null = null;
        outer: for (const spec of specs) {
          let nodes: Element[] = [];
          try {
            nodes = Array.from(document.querySelectorAll(spec.css));
          } catch {
            continue;
          }
          for (const node of nodes) {
            if (spec.hasText !== null) {
              const txt = (node as HTMLElement).innerText || node.textContent || "";
              if (!txt.includes(spec.hasText)) continue;
            }
            el = node;
            break outer;
          }
        }
        if (!el) return null;
        if (queryMode === "click" || queryMode === "clip") {
          el.scrollIntoView({ block: "center", inline: "center" });
        }
        const st = window.getComputedStyle(el);
        const r = el.getBoundingClientRect();
        const visible =
          st.display !== "none" &&
          st.visibility !== "hidden" &&
          Number(st.opacity || "1") > 0 &&
          r.width > 0 &&
          r.height > 0;
        if (queryMode === "click") {
          return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
        }
        if (queryMode === "clip") {
          if (r.width <= 0 || r.height <= 0) return null;
          return {
            x: Math.max(0, r.left + window.scrollX),
            y: Math.max(0, r.top + window.scrollY),
            width: r.width,
            height: r.height,
          };
        }
        return { visible, x: r.x, y: r.y, width: r.width, height: r.height };
      },
      { specs: this.specs, queryMode: mode },
    );
  }

  async isVisible(opts?: { timeout?: number }): Promise<boolean> {
    const deadline = Date.now() + Math.max(0, opts?.timeout ?? 0);
    for (;;) {
      const rect = await this.queryFirstMetrics("rect").catch(() => null);
      if (rect?.visible) return true;
      if (Date.now() >= deadline) return false;
      await this.page.waitForTimeout(150);
    }
  }

  async waitFor(opts?: { state?: "visible" | "attached"; timeout?: number }): Promise<void> {
    const state = opts?.state ?? "visible";
    const deadline = Date.now() + (opts?.timeout ?? 15_000);
    while (Date.now() < deadline) {
      const rect = await this.queryFirstMetrics("rect").catch(() => null);
      if (rect && (state === "attached" || rect.visible)) return;
      await this.page.waitForTimeout(150);
    }
    throw new Error(`Timed out waiting for selector "${this.selector}" (${state})`);
  }

  async click(): Promise<void> {
    if (!this.selector.includes(":has-text(") && this.page.transport.clickSelector) {
      const handled = await this.page.transport.clickSelector(this.selector).catch(() => false);
      if (handled) return;
    }
    const pt = await this.queryFirstMetrics("click");
    if (!pt) {
      throw new Error(`Cannot click selector "${this.selector}": element not found`);
    }
    await this.page.transport.clickPoint(pt.x, pt.y);
  }

  async screenshot(opts?: { type?: "png" | "jpeg"; quality?: number }): Promise<Buffer> {
    const clip = await this.queryFirstMetrics("clip");
    if (!clip || typeof clip.width !== "number" || typeof clip.height !== "number") {
      throw new Error(`Cannot screenshot selector "${this.selector}": element not visible`);
    }
    return this.page.screenshot({
      type: opts?.type,
      quality: opts?.quality,
      clip: { x: clip.x, y: clip.y, width: clip.width, height: clip.height, scale: 1 },
    });
  }
}

export class UnifiedBrowserPage {
  readonly keyboard = {
    type: async (text: string): Promise<void> => {
      await this.transport.typeText(text);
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
        await this.evaluate(() => document.execCommand("selectAll")).catch(() => {});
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
      await this.transport.cdp("Input.dispatchKeyEvent", {
        type: "keyDown",
        modifiers,
        key: info.key,
        code: info.code,
        windowsVirtualKeyCode: info.vk,
        nativeVirtualKeyCode: info.vk,
      });
      await this.transport.cdp("Input.dispatchKeyEvent", {
        type: "keyUp",
        modifiers,
        key: info.key,
        code: info.code,
        windowsVirtualKeyCode: info.vk,
        nativeVirtualKeyCode: info.vk,
      });
    },
  };

  constructor(readonly transport: BrowserPageTransport) {}

  on(event: string, handler: (res: CdpResponseEvent) => void): void {
    if (event === "response" && this.transport.onResponse) {
      this.transport.onResponse(handler);
    }
  }

  async setExtraHTTPHeaders(headers: Record<string, string>): Promise<void> {
    await this.transport.cdp("Network.setExtraHTTPHeaders", { headers }).catch(() => {});
  }

  async goto(
    url: string,
    opts?: { waitUntil?: "domcontentloaded" | "load" | "networkidle" | "commit"; timeout?: number },
  ): Promise<void> {
    await this.transport.navigate(url, opts);
  }

  async evaluate<T = any>(fn: (...args: any[]) => T | Promise<T>, arg?: unknown): Promise<T> {
    return callFunctionViaCdp<T>(this.transport, fn, arg);
  }

  locator(selector: string): DomLocator {
    return new DomLocator(this, selector, false);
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
    const wantsCdp =
      opts?.type === "jpeg" || Boolean(opts?.clip) || !this.transport.captureNativeScreenshot;
    if (wantsCdp) {
      try {
        const format = opts?.type === "jpeg" ? "jpeg" : "png";
        const params: Record<string, unknown> = { format };
        if (format === "jpeg" && typeof opts?.quality === "number") {
          params.quality = opts.quality;
        }
        if (opts?.clip) {
          params.clip = opts.clip;
        }
        const res = await this.transport.cdp<{ data: string }>("Page.captureScreenshot", params);
        if (res?.data) return Buffer.from(res.data, "base64");
      } catch (err) {
        if (!this.transport.captureNativeScreenshot) throw err;
      }
    }
    return this.transport.captureNativeScreenshot!();
  }

  waitForTimeout(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));
  }

  close(): Promise<void> {
    return this.transport.close();
  }
}

export function normalizeCookies(cookies: CdpCookie[]) {
  return cookies.map((c) => ({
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
}
