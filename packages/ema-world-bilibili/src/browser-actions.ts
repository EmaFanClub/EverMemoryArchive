/**
 * @penguinharness/ema-world-bilibili - Browser Automation Actions
 * (Dynamic Publishing, Home/Search Feed Browsing & In-Page Session Probing)
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadChromiumLauncher, resolveSystemChromeExecutablePath } from "./cdp-browser.js";

type Browser = any;
type BrowserContext = any;
type Page = any;

/**
 * Ensures shared library paths and fontconfig configuration are available for Chromium.
 */
export function ensurePlaywrightEnvironment(): void {
  const baseDir =
    process.env.PLAYWRIGHT_LIBS_DIR ||
    path.join(os.homedir(), ".local", "share", "playwright-libs");
  const libDir = path.join(baseDir, "usr", "lib", "x86_64-linux-gnu");
  const fontsConf = path.join(baseDir, "etc", "fonts");
  const usrShare = path.join(baseDir, "usr", "share");

  if (fs.existsSync(libDir)) {
    const current = process.env.LD_LIBRARY_PATH || "";
    if (!current.includes(libDir)) {
      process.env.LD_LIBRARY_PATH = current ? `${libDir}:${current}` : libDir;
    }
  }

  if (fs.existsSync(fontsConf) && !process.env.FONTCONFIG_PATH) {
    process.env.FONTCONFIG_PATH = fontsConf;
  }

  if (fs.existsSync(path.join(usrShare, "fonts")) && !process.env.XDG_DATA_HOME) {
    process.env.XDG_DATA_HOME = usrShare;
  }
}

/**
 * Checks Bilibili login state inside the browser page via credentialed `/x/web-interface/nav`.
 * Works across ALL backends (including PenguinHarness's `chrome` and `hub` backends where raw
 * cookie CDP reads are intentionally refused to keep user cookies isolated inside Chrome).
 */
export async function checkInPageBilibiliNav(
  page: Pick<Page, "evaluate">,
): Promise<{ authenticated: boolean; uid?: string; uname?: string }> {
  try {
    const res = await page.evaluate(async () => {
      try {
        const r = await fetch("https://api.bilibili.com/x/web-interface/nav", {
          credentials: "include",
        });
        if (!r.ok) return null;
        return await r.json();
      } catch {
        return null;
      }
    });
    if (res && res.code === 0 && res.data?.isLogin === true) {
      return {
        authenticated: true,
        uid: res.data.mid ? String(res.data.mid) : undefined,
        uname: typeof res.data.uname === "string" && res.data.uname ? res.data.uname : undefined,
      };
    }
  } catch {
    // Ignore cross-origin / unloaded page errors
  }
  return { authenticated: false };
}

export interface BilibiliPublishDynamicOptions {
  headless?: boolean;
  userDataDir?: string;
  storageStatePath?: string;
  timeoutMs?: number;
  userAgent?: string;
  context?: BrowserContext;
}

export interface BilibiliPublishDynamicResult {
  success: boolean;
  dynamicId?: string;
  url?: string;
  message?: string;
}

export async function publishBilibiliDynamic(
  text: string,
  options: BilibiliPublishDynamicOptions = {},
): Promise<BilibiliPublishDynamicResult> {
  ensurePlaywrightEnvironment();

  if (!text || !text.trim()) {
    return {
      success: false,
      message: "Dynamic text content cannot be empty.",
    };
  }

  const profileDir = path.resolve(options.userDataDir ?? ".bilibili-profile");
  const storageStatePath = path.resolve(
    options.storageStatePath ?? path.resolve(process.cwd(), "bilibili-storage-state.json"),
  );

  let browser: Browser | null = null;
  let context: BrowserContext | null = null;
  let ownsContext = false;

  try {
    if (options.context) {
      context = options.context;
    } else if (storageStatePath && fs.existsSync(storageStatePath)) {
      const chromium = await loadChromiumLauncher();
      ownsContext = true;
      browser = await chromium.launch({
        headless: options.headless ?? true,
        args: [
          "--no-sandbox",
          "--disable-setuid-sandbox",
          "--disable-dev-shm-usage",
          "--disable-gpu",
        ],
      });
      context = await browser.newContext({
        storageState: storageStatePath,
        viewport: { width: 1280, height: 800 },
        locale: "zh-CN",
        userAgent:
          options.userAgent ??
          "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
      });
    } else {
      const chromium = await loadChromiumLauncher();
      ownsContext = true;
      context = await chromium.launchPersistentContext(profileDir, {
        headless: options.headless ?? true,
        viewport: { width: 1280, height: 800 },
        locale: "zh-CN",
        userAgent:
          options.userAgent ??
          "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        args: [
          "--no-sandbox",
          "--disable-setuid-sandbox",
          "--disable-dev-shm-usage",
          "--disable-gpu",
        ],
      });
    }
  } catch (err) {
    if (ownsContext && context) await context.close().catch(() => {});
    if (browser) await browser.close().catch(() => {});
    throw err;
  }

  try {
    if (!browser && storageStatePath && fs.existsSync(storageStatePath)) {
      try {
        const state = JSON.parse(fs.readFileSync(storageStatePath, "utf8"));
        if (Array.isArray(state.cookies) && state.cookies.length > 0) {
          await context.addCookies(state.cookies);
        }
      } catch {}
    }

    const page = context.pages().length > 0 ? context.pages()[0] : await context.newPage();
    await page.setExtraHTTPHeaders({
      "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
    });

    let capturedDynId = "";
    let capturedCode = -1;
    let capturedMessage = "";

    page.on("response", async (res: any) => {
      const url = res.url();
      if (url.includes("/dynamic/feed/create/dyn")) {
        try {
          const json = await res.json();
          capturedCode = json.code;
          capturedMessage = json.message || "";
          if (json.code === 0 && (json.data?.dyn_id_str || json.data?.dyn_id)) {
            capturedDynId = String(json.data.dyn_id_str || json.data.dyn_id);
          }
        } catch {}
      }
    });

    await page.goto("https://t.bilibili.com", {
      waitUntil: "domcontentloaded",
      timeout: options.timeoutMs ?? 45000,
    });

    const editor = page.locator(".bili-rich-textarea__inner");
    await editor.waitFor({ state: "visible", timeout: 20000 });

    await page
      .evaluate(() => {
        const w = window as any;
        if (w.__emaDynHookInstalled) return;
        w.__emaDynHookInstalled = true;
        w.__emaLastDynPublish = null;
        const origFetch = window.fetch.bind(window);
        window.fetch = async (...args: any[]) => {
          const res = await origFetch(...(args as [RequestInfo | URL, RequestInit?]));
          try {
            const reqUrl = typeof args[0] === "string" ? args[0] : args[0]?.url || "";
            if (reqUrl.includes("/dynamic/feed/create/dyn")) {
              const cloned = res.clone();
              cloned
                .json()
                .then((json: any) => {
                  w.__emaLastDynPublish = json;
                })
                .catch(() => {});
            }
          } catch {}
          return res;
        };
        const origOpen = XMLHttpRequest.prototype.open;
        XMLHttpRequest.prototype.open = function (
          this: XMLHttpRequest,
          method: string,
          url: string | URL,
          ...rest: any[]
        ) {
          (this as any).__emaUrl = String(url || "");
          this.addEventListener("load", () => {
            try {
              if (String((this as any).__emaUrl || "").includes("/dynamic/feed/create/dyn")) {
                w.__emaLastDynPublish = JSON.parse(this.responseText || "{}");
              }
            } catch {}
          });
          return origOpen.apply(this, [method, url, ...rest] as any);
        };
      })
      .catch(() => {});

    await editor.click();
    await page.keyboard.press("Control+A");
    await page.keyboard.press("Backspace");
    await page.waitForTimeout(200);

    await page.keyboard.type(text.trim());
    await page.waitForTimeout(500);

    const publishBtn = page.locator(".bili-dyn-publishing__action.launcher");
    await publishBtn.click();
    await page.waitForTimeout(1000);

    const confirmBtn = page.locator(
      ".bili-dyn-specification-popup__btn.bili-button.primary:has-text('确认并发送')",
    );
    if (await confirmBtn.isVisible({ timeout: 2000 }).catch(() => false)) {
      await confirmBtn.click();
    }

    const timeoutAt = Date.now() + (options.timeoutMs ?? 30000);
    while (Date.now() < timeoutAt) {
      if (capturedDynId) break;
      const inPage = await page
        .evaluate(() => (window as any).__emaLastDynPublish || null)
        .catch(() => null);
      if (inPage && typeof inPage === "object") {
        capturedCode = typeof inPage.code === "number" ? inPage.code : capturedCode;
        capturedMessage = typeof inPage.message === "string" ? inPage.message : capturedMessage;
        if (inPage.code === 0 && (inPage.data?.dyn_id_str || inPage.data?.dyn_id)) {
          capturedDynId = String(inPage.data.dyn_id_str || inPage.data.dyn_id);
          break;
        }
        if (typeof inPage.code === "number" && inPage.code !== 0) {
          break;
        }
      }
      await page.waitForTimeout(800);
    }

    if (storageStatePath) {
      try {
        await context.storageState({ path: storageStatePath });
      } catch {}
    }

    if (capturedDynId) {
      return {
        success: true,
        dynamicId: capturedDynId,
        url: `https://t.bilibili.com/${capturedDynId}`,
        message: "Dynamic published successfully.",
      };
    }

    if (capturedCode === 0) {
      return {
        success: true,
        message: "Dynamic published successfully.",
      };
    }

    return {
      success: false,
      message: capturedMessage || "Failed to publish dynamic (no confirmation response).",
    };
  } finally {
    if (ownsContext) {
      await context.close().catch(() => {});
      if (browser) {
        await browser.close().catch(() => {});
      }
    }
  }
}

export interface BilibiliBrowseFeedOptions {
  headless?: boolean;
  userDataDir?: string;
  keyword?: string;
  maxItems?: number;
  timeoutMs?: number;
  executablePath?: string;
  userAgent?: string;
  context?: BrowserContext;
}

export interface BilibiliBrowsedVideo {
  bvid: string;
  title: string;
  url: string;
  author: string;
  stats: string;
  coverUrl?: string;
  source: "home" | "search";
  keyword?: string;
}

export interface BilibiliBrowseFeedResult {
  success: boolean;
  authenticated: boolean;
  captchaRequired?: boolean;
  source: "home" | "search";
  keyword?: string;
  items: BilibiliBrowsedVideo[];
  message?: string;
}

/**
 * Browses Bilibili home feed or keyword search via a real Chromium/Chrome
 * persistent browser profile (no fragile bare-HTTP API scraping).
 */
export async function browseBilibiliFeedViaBrowser(
  options: BilibiliBrowseFeedOptions = {},
): Promise<BilibiliBrowseFeedResult> {
  ensurePlaywrightEnvironment();

  const keyword = typeof options.keyword === "string" ? options.keyword.trim() : "";
  const source: "home" | "search" = keyword ? "search" : "home";
  const maxItems = Math.max(1, Math.min(options.maxItems ?? 10, 20));
  const timeoutMs = Math.max(5_000, Math.min(options.timeoutMs ?? 30_000, 90_000));
  const headless = options.headless ?? true;
  const userAgent =
    options.userAgent ??
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

  let context: BrowserContext | null = options.context ?? null;
  let ownsContext = false;

  try {
    if (!context) {
      const chromium = await loadChromiumLauncher();
      const profileDir = path.resolve(options.userDataDir ?? ".bilibili-profile");
      fs.mkdirSync(profileDir, { recursive: true });
      const executablePath = resolveSystemChromeExecutablePath(options.executablePath);
      context = await chromium.launchPersistentContext(profileDir, {
        headless,
        ...(executablePath ? { executablePath } : {}),
        viewport: { width: 1280, height: 900 },
        userAgent,
        locale: "zh-CN",
        args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"],
      });
      ownsContext = true;
    }

    let cookies = await context.cookies("https://www.bilibili.com").catch(() => []);
    let authenticated = cookies.some((c: any) => c.name === "SESSDATA" && Boolean(c.value));

    if (!authenticated && options.userDataDir) {
      const siblingCookieFile = path.join(
        path.dirname(path.resolve(options.userDataDir)),
        "bilibili-cookies.json",
      );
      if (fs.existsSync(siblingCookieFile)) {
        try {
          const saved = JSON.parse(fs.readFileSync(siblingCookieFile, "utf8")) as {
            cookies?: Record<string, string>;
          };
          if (saved?.cookies?.SESSDATA) {
            const toInject = Object.entries(saved.cookies)
              .filter(([name, value]) => Boolean(name && value))
              .map(([name, value]) => ({
                name,
                value,
                domain: ".bilibili.com",
                path: "/",
                secure: true,
                httpOnly: name === "SESSDATA",
                sameSite: "Lax" as const,
              }));
            if (toInject.length > 0) {
              await context.addCookies(toInject);
              cookies = await context.cookies("https://www.bilibili.com").catch(() => []);
              authenticated = cookies.some((c: any) => c.name === "SESSDATA" && Boolean(c.value));
            }
          }
        } catch {
          // Ignore unreadable optional cookie file
        }
      }
    }

    const existingPages = context.pages();
    const page = existingPages.length > 0 ? existingPages[0] : await context.newPage();
    const ownsPage = existingPages.length === 0;
    try {
      const targetUrl = keyword
        ? `https://search.bilibili.com/all?keyword=${encodeURIComponent(keyword)}`
        : "https://www.bilibili.com/";

      await page.goto(targetUrl, {
        waitUntil: "domcontentloaded",
        timeout: timeoutMs,
      });

      if (!authenticated) {
        const nav = await checkInPageBilibiliNav(page);
        if (nav.authenticated) authenticated = true;
      }

      await page
        .waitForSelector('a[href*="/video/BV"]', { timeout: Math.min(12_000, timeoutMs) })
        .catch(() => {});
      await page.waitForTimeout(800);

      const gateDetected = await page
        .evaluate(() => {
          const text = (document.body?.innerText || "").slice(0, 1200);
          return (
            /安全验证|请完成验证|验证码|geetest|人机验证/i.test(text) &&
            document.querySelectorAll('a[href*="/video/BV"]').length === 0
          );
        })
        .catch(() => false);

      if (gateDetected) {
        return {
          success: false,
          authenticated,
          captchaRequired: true,
          source,
          ...(keyword ? { keyword } : {}),
          items: [],
          message:
            "Bilibili triggered a verification/login gate in the browser profile. Complete login once in a visible browser window using this profile.",
        };
      }

      const rawCards = await page.evaluate((limit: number) => {
        const seen = new Set<string>();
        const results: Array<{
          bvid: string;
          title: string;
          url: string;
          author: string;
          stats: string;
          coverUrl?: string;
        }> = [];

        const anchors = Array.from(document.querySelectorAll('a[href*="/video/BV"]'));
        for (const a of anchors) {
          if (results.length >= limit) break;
          const href = a.getAttribute("href") || "";
          const bvMatch = href.match(/\/video\/(BV[a-zA-Z0-9]+)/);
          if (!bvMatch) continue;
          const bvid = bvMatch[1];
          if (seen.has(bvid)) continue;

          const card =
            a.closest(".bili-video-card, .feed-card, .video-list-item, .bili-video-card__wrap") ||
            a.parentElement;

          const titleEl = card?.querySelector(".bili-video-card__info--tit, h3, .title") || a;
          const rawTitle = (
            titleEl?.getAttribute("title") ||
            a.getAttribute("title") ||
            titleEl?.textContent ||
            a.textContent ||
            ""
          )
            .replace(/\s+/g, " ")
            .trim();
          if (!rawTitle || rawTitle.length < 2) continue;

          const authorEl = card?.querySelector(
            ".bili-video-card__info--author, .up-name, [class*='author']",
          );
          const author = (authorEl?.textContent || "").replace(/\s+/g, " ").trim();

          const statEls = card
            ? Array.from(
                card.querySelectorAll(
                  ".bili-video-card__stats--item, .bili-video-card__info--date, .bili-video-card__stats__left span",
                ),
              )
            : [];
          const stats = statEls
            .map((el) => (el.textContent || "").replace(/\s+/g, " ").trim())
            .filter(Boolean)
            .slice(0, 3)
            .join(" · ");

          const imgEl = card?.querySelector("img");
          const rawImg = imgEl?.getAttribute("src") || imgEl?.getAttribute("data-src") || "";
          const coverUrl = rawImg.startsWith("//")
            ? `https:${rawImg}`
            : rawImg.startsWith("http")
              ? rawImg
              : undefined;

          seen.add(bvid);
          results.push({
            bvid,
            title: rawTitle.slice(0, 120),
            url: `https://www.bilibili.com/video/${bvid}`,
            author: author.slice(0, 50),
            stats: stats.slice(0, 60),
            coverUrl,
          });
        }
        return results;
      }, maxItems);

      const items: BilibiliBrowsedVideo[] = rawCards.map((c: any) => ({
        ...c,
        source,
        ...(keyword ? { keyword } : {}),
      }));

      return {
        success: items.length > 0,
        authenticated,
        source,
        ...(keyword ? { keyword } : {}),
        items,
        message:
          items.length > 0
            ? `Extracted ${items.length} Bilibili videos via real browser (${source}).`
            : `Loaded ${targetUrl} via real browser, but no video cards were found.`,
      };
    } finally {
      if (ownsPage || ownsContext) {
        await page.close().catch(() => {});
      }
    }
  } catch (err) {
    return {
      success: false,
      authenticated: false,
      source,
      ...(keyword ? { keyword } : {}),
      items: [],
      message: err instanceof Error ? err.message : String(err),
    };
  } finally {
    if (ownsContext && context) {
      await context.close().catch(() => {});
    }
  }
}
