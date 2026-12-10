/**
 * @prism-shadow/ema - Bilibili Playwright QR Code Login Manager
 *
 * Implements automated Bilibili QR code generation, Playwright browser-assisted
 * scan polling, cookie extraction, and session persistence per RFC-0001.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Browser, BrowserContext, Page } from "playwright";
import { loadChromiumLauncher, resolveSystemChromeExecutablePath } from "./cdp-browser.js";

async function loadPlaywrightChromium(
  explicitExecutablePath?: string,
): Promise<typeof import("playwright").chromium> {
  return loadChromiumLauncher(explicitExecutablePath) as Promise<
    typeof import("playwright").chromium
  >;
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

export interface BilibiliLoginOptions {
  /** Headless mode for Playwright browser (default: true) */
  headless?: boolean;
  /** Timeout in ms to wait for scan and login confirmation (default: 180000 = 3 min) */
  timeoutMs?: number;
  /** Polling interval in ms for checking scan status (default: 1500ms) */
  pollIntervalMs?: number;
  /** File path where the QR code image PNG should be saved (default: .bilibili-login-qrcode.png in cwd) */
  outputQrPath?: string;
  /** File path where login cookies/credentials JSON should be saved (default: bilibili-cookies.json in cwd) */
  cookieSavePath?: string;
  /** File path where Playwright standard storageState should be saved (default: bilibili-storage-state.json) */
  storageStatePath?: string;
  /** Persistent browser profile directory (default: .bilibili-profile) */
  userDataDir?: string;
  /** Callback when QR code is ready */
  onQrCode?: (info: BilibiliQrCodeInfo) => void;
  /** Callback when scan status changes */
  onStatusChange?: (status: BilibiliScanStatus) => void;
  /** Custom Playwright browser instance if reusing */
  browser?: Browser;
  /** Custom Playwright browser context if reusing */
  context?: BrowserContext;
  /** User agent string for Playwright */
  userAgent?: string;
}

export interface BilibiliQrCodeInfo {
  qrcodeKey: string;
  qrcodeUrl: string;
  qrImagePath: string;
  qrDataUrl?: string;
  terminalQr: string;
  expiresAt: number;
}

export interface BilibiliScanStatus {
  code: number;
  status: "not_scanned" | "scanned_waiting_confirm" | "success" | "expired" | "unknown";
  message: string;
}

export interface BilibiliPublishDynamicOptions {
  /** Headless mode for Playwright browser (default: true) */
  headless?: boolean;
  /** Persistent browser profile directory (default: .bilibili-profile) */
  userDataDir?: string;
  /** File path where Playwright standard storageState is saved (default: bilibili-storage-state.json) */
  storageStatePath?: string;
  /** Maximum timeout in ms (default: 45000) */
  timeoutMs?: number;
  /** User agent string for Playwright */
  userAgent?: string;
  /** Optional custom context for testing / mocking */
  context?: BrowserContext;
}

export interface BilibiliPublishDynamicResult {
  success: boolean;
  dynamicId?: string;
  url?: string;
  message?: string;
}

export interface BilibiliAuthResult {
  success: boolean;
  uid?: string;
  uname?: string;
  sessData?: string;
  biliJct?: string;
  cookies: Record<string, string>;
  cookieString: string;
  savedPath?: string;
  message?: string;
}

export interface BilibiliLoginSession {
  browser?: Browser;
  context: BrowserContext;
  page: Page;
  info: BilibiliQrCodeInfo;
  waitForScan: (timeoutMs?: number) => Promise<BilibiliAuthResult>;
  close: () => Promise<void>;
}

/**
 * Ensures shared library paths and fontconfig configuration are available for Playwright Chromium.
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

export class BilibiliLoginManager {
  private options: BilibiliLoginOptions;

  constructor(options: BilibiliLoginOptions = {}) {
    this.options = {
      headless: true,
      timeoutMs: 180000,
      pollIntervalMs: 1500,
      outputQrPath:
        options.outputQrPath ?? path.resolve(process.cwd(), ".bilibili-login-qrcode.png"),
      cookieSavePath:
        options.cookieSavePath ?? path.resolve(process.cwd(), "bilibili-cookies.json"),
      storageStatePath:
        options.storageStatePath ?? path.resolve(process.cwd(), "bilibili-storage-state.json"),
      userDataDir: options.userDataDir,
      ...options,
    };
  }

  /**
   * Checks if an existing persistent browser profile or storageState is already authenticated.
   */
  async checkExistingSession(): Promise<BilibiliAuthResult | null> {
    // 1. Check storageState file if present
    if (this.options.storageStatePath && fs.existsSync(this.options.storageStatePath)) {
      const state = JSON.parse(fs.readFileSync(this.options.storageStatePath, "utf8"));
      if (Array.isArray(state.cookies)) {
        const cookieMap: Record<string, string> = {};
        for (const c of state.cookies) {
          cookieMap[c.name] = c.value;
        }
        if (cookieMap["SESSDATA"] && cookieMap["DedeUserID"]) {
          const check = await BilibiliLoginManager.verifySession(cookieMap);
          if (check.valid) {
            const cookieString = Object.entries(cookieMap)
              .map(([k, v]) => `${k}=${v}`)
              .join("; ");
            return {
              success: true,
              uid: check.uid,
              uname: check.uname,
              sessData: cookieMap["SESSDATA"],
              biliJct: cookieMap["bili_jct"],
              cookies: cookieMap,
              cookieString,
              savedPath: this.options.storageStatePath,
              message: "Active authenticated session found in storageState.",
            };
          }
        }
      }
    }

    // 2. Check cookieSavePath if present
    if (this.options.cookieSavePath && fs.existsSync(this.options.cookieSavePath)) {
      const saved = JSON.parse(fs.readFileSync(this.options.cookieSavePath, "utf8"));
      if (saved.cookies?.SESSDATA && (saved.cookies?.DedeUserID || saved.uid)) {
        const check = await BilibiliLoginManager.verifySession(saved.cookies);
        if (check.valid) {
          return {
            success: true,
            uid: check.uid,
            uname: check.uname,
            sessData: saved.cookies.SESSDATA,
            biliJct: saved.cookies.bili_jct,
            cookies: saved.cookies,
            cookieString: saved.cookieString,
            savedPath: this.options.cookieSavePath,
            message: "Active authenticated session found in saved cookies.",
          };
        }
      }
    }

    return null;
  }

  /**
   * Initializes Playwright, loads the Bilibili login page, intercepts the QR code,
   * saves the QR code PNG to disk, formats a terminal ASCII QR code, and returns
   * a handle to monitor scan confirmation.
   */
  async createLoginSession(): Promise<BilibiliLoginSession> {
    ensurePlaywrightEnvironment();

    let capturedKey = "";
    let capturedUrl = "";

    let context: BrowserContext;
    let browser: Browser | undefined = this.options.browser;

    if (this.options.context) {
      context = this.options.context;
    } else if (this.options.userDataDir) {
      const chromium = await loadPlaywrightChromium();
      const profileDir = path.resolve(this.options.userDataDir);
      if (!fs.existsSync(profileDir)) {
        fs.mkdirSync(profileDir, { recursive: true });
      }
      const executablePath = resolveChromeExecutablePath();
      context = await chromium.launchPersistentContext(profileDir, {
        headless: this.options.headless ?? true,
        ...(executablePath ? { executablePath } : {}),
        viewport: { width: 1280, height: 800 },
        locale: "zh-CN",
        userAgent:
          this.options.userAgent ??
          "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        args: [
          "--no-sandbox",
          "--disable-setuid-sandbox",
          "--disable-dev-shm-usage",
          "--disable-gpu",
        ],
      });
    } else {
      if (!browser) {
        const chromium = await loadPlaywrightChromium();
        browser = await chromium.launch({
          headless: this.options.headless ?? true,
          args: [
            "--no-sandbox",
            "--disable-setuid-sandbox",
            "--disable-dev-shm-usage",
            "--disable-gpu",
          ],
        });
      }
      context = await browser.newContext({
        viewport: { width: 1280, height: 800 },
        userAgent:
          this.options.userAgent ??
          "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
      });
    }

    let keyFromPageResponse = false;
    const page = context.pages().length > 0 ? context.pages()[0] : await context.newPage();

    // Listen for Bilibili passport QR code generation API response
    page.on("response", async (res) => {
      const url = res.url();
      if (url.includes("qrcode/generate")) {
        try {
          const json = await res.json();
          if (json?.data) {
            capturedKey = json.data.qrcode_key || capturedKey;
            capturedUrl = json.data.url || capturedUrl;
            if (capturedKey) keyFromPageResponse = true;
          }
        } catch {}
      }
    });

    try {
      await page.goto("https://passport.bilibili.com/login", {
        waitUntil: "networkidle",
        timeout: 30000,
      });
    } catch {
      // In case networkidle times out on background analytics, fallback to domcontentloaded
      await page.goto("https://passport.bilibili.com/login", {
        waitUntil: "domcontentloaded",
        timeout: 15000,
      });
      await page.waitForTimeout(2000);
    }

    // Wait briefly for the QR code image/canvas to render on passport.bilibili.com/login
    await page
      .waitForSelector('img[alt="Scan me!"], .qrcode-login img, [class*="qrcode"] img, canvas', {
        timeout: 8000,
      })
      .catch(() => {});

    // Extract QR code image (data URL or canvas) from the browser page FIRST so Studio always
    // shows the exact QR code hosted by the page (never mismatched with a separately fetched key).
    let qrData = await page.evaluate(() => {
      const img = document.querySelector(
        'img[alt="Scan me!"], .qrcode-login img, [class*="qrcode"] img, [class*="login-scan"] img',
      ) as HTMLImageElement | null;
      if (img && img.src && img.src.startsWith("data:image")) {
        return { dataUrl: img.src };
      }
      const canvas = document.querySelector(
        '[class*="qrcode"] canvas, [class*="login-scan"] canvas, canvas',
      ) as HTMLCanvasElement | null;
      if (canvas) {
        return { dataUrl: canvas.toDataURL("image/png") };
      }
      return null;
    });

    // Fallback: screenshot the QR container element directly if dataUrl wasn't inline
    if (!qrData?.dataUrl) {
      try {
        const qrLocator = page
          .locator('[class*="qrcode-img"], .qrcode-login, [class*="login-scan-box"], canvas')
          .first();
        if (await qrLocator.isVisible({ timeout: 2000 }).catch(() => false)) {
          const buf = await qrLocator.screenshot({ type: "png" });
          qrData = { dataUrl: `data:image/png;base64,${buf.toString("base64")}` };
        }
      } catch {
        // Ignore fallback screenshot error
      }
    }

    // Only fall back to standalone passport qrcode/generate API when neither response interception
    // NOR DOM QR extraction succeeded (avoids generating a second mismatched QR code).
    if ((!capturedKey || !capturedUrl) && !qrData?.dataUrl) {
      try {
        const apiRes = await fetch(
          "https://passport.bilibili.com/x/passport-login/web/qrcode/generate",
          {
            headers: {
              "User-Agent":
                "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
              Referer: "https://passport.bilibili.com/login",
            },
          },
        );
        const apiJson = (await apiRes.json()) as {
          code: number;
          data?: { qrcode_key: string; url: string };
        };
        if (apiJson.code === 0 && apiJson.data) {
          capturedKey = apiJson.data.qrcode_key;
          capturedUrl = apiJson.data.url;
          keyFromPageResponse = true;
        }
      } catch (apiErr) {
        console.error("[BilibiliLoginManager] Failed to fetch qrcode generate API:", apiErr);
      }
    }

    const qrImagePath =
      this.options.outputQrPath ?? path.resolve(process.cwd(), ".bilibili-login-qrcode.png");

    // Save PNG image if base64 dataUrl is present
    if (qrData?.dataUrl) {
      const base64Data = qrData.dataUrl.replace(/^data:image\/\w+;base64,/, "");
      const targetDir = path.dirname(qrImagePath);
      if (!fs.existsSync(targetDir)) {
        fs.mkdirSync(targetDir, { recursive: true, mode: 0o700 });
      }
      fs.writeFileSync(qrImagePath, Buffer.from(base64Data, "base64"), { mode: 0o600 });
    }

    // Format terminal ASCII QR code
    let terminalQr = "";
    if (capturedUrl) {
      try {
        const mod = await import("qrcode-terminal");
        const q = (mod as any).default || mod;
        q.generate(capturedUrl, { small: true }, (qrStr: string) => {
          terminalQr = qrStr;
        });
      } catch {
        terminalQr = capturedUrl;
      }
    }

    const info: BilibiliQrCodeInfo = {
      qrcodeKey: capturedKey,
      qrcodeUrl: capturedUrl,
      qrImagePath,
      qrDataUrl: qrData?.dataUrl,
      terminalQr,
      expiresAt: Date.now() + 180000,
    };

    if (this.options.onQrCode) {
      this.options.onQrCode(info);
    }

    let isClosed = false;
    const close = async () => {
      if (isClosed) return;
      isClosed = true;
      try {
        await page.close().catch(() => {});
        await context.close().catch(() => {});
        if (!this.options.browser && browser) {
          await browser.close().catch(() => {});
        }
      } catch {}
    };

    const waitForScan = async (timeoutMs?: number): Promise<BilibiliAuthResult> => {
      const maxWait = timeoutMs ?? this.options.timeoutMs ?? 180000;
      const pollInterval = this.options.pollIntervalMs ?? 1500;
      const startTime = Date.now();

      while (Date.now() - startTime < maxWait && !isClosed) {
        try {
          let dataCode = 86101;
          let dataMessage = "Waiting for scan";
          let pollSetCookieHeaders: string[] = [];
          let pollRedirectUrl: string | undefined;

          // Authoritative check #1: browser context cookies (works on builtin, native CDP, Playwright)
          // Authoritative check #2: in-page credentialed `/x/web-interface/nav` (works even on
          // PenguinHarness `chrome` / `hub` backends where raw cookie CDP is refused by design).
          const browserCookies = await context.cookies().catch(() => []);
          const hasBrowserSession =
            browserCookies.some((c) => c.name === "SESSDATA" && Boolean(c.value)) &&
            browserCookies.some((c) => c.name === "DedeUserID" && Boolean(c.value));
          const inPageNav = hasBrowserSession
            ? { authenticated: true as const }
            : await checkInPageBilibiliNav(page);

          if (hasBrowserSession || inPageNav.authenticated) {
            dataCode = 0;
            dataMessage = "Login confirmed in browser session";
          } else if (keyFromPageResponse && capturedKey) {
            const pollUrl = `https://passport.bilibili.com/x/passport-login/web/qrcode/poll?qrcode_key=${encodeURIComponent(
              capturedKey,
            )}`;
            const pollRes = await fetch(pollUrl, {
              headers: {
                "User-Agent":
                  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
                Referer: "https://passport.bilibili.com/login",
              },
            });
            const pollJson = (await pollRes.json()) as {
              code: number;
              data?: {
                code: number;
                message: string;
                url?: string;
                refresh_token?: string;
              };
            };

            dataCode = pollJson?.data?.code ?? pollJson.code;
            dataMessage = pollJson?.data?.message || "Unknown";
            pollRedirectUrl = pollJson?.data?.url;
            pollSetCookieHeaders =
              typeof pollRes.headers.getSetCookie === "function"
                ? pollRes.headers.getSetCookie()
                : [];
          } else {
            // Inspect page DOM for scanned / expired states when polling via builtin-browser
            const domState = await page
              .evaluate(() => {
                const txt = (document.body?.innerText || "").slice(0, 2000);
                if (txt.includes("已扫描") || txt.includes("请在手机") || txt.includes("确认登录")) {
                  return "scanned";
                }
                if (txt.includes("二维码已失效") || txt.includes("已过期")) {
                  return "expired";
                }
                return "waiting";
              })
              .catch(() => "waiting");
            if (domState === "scanned") {
              dataCode = 86090;
              dataMessage = "Scanned, waiting for confirmation on phone";
            } else if (domState === "expired") {
              dataCode = 86038;
              dataMessage = "QR code expired";
            }
          }

          let statusType: BilibiliScanStatus["status"] = "unknown";
          if (dataCode === 86101) statusType = "not_scanned";
          else if (dataCode === 86090) statusType = "scanned_waiting_confirm";
          else if (dataCode === 0) statusType = "success";
          else if (dataCode === 86038) statusType = "expired";

          if (this.options.onStatusChange) {
            this.options.onStatusChange({
              code: dataCode,
              status: statusType,
              message: dataMessage,
            });
          }

          if (dataCode === 0) {
            // Login confirmed! Extract cookies from response headers and browser context
            const cookieMap: Record<string, string> = {};

            // 1. Extract from poll response Set-Cookie headers
            for (const sc of pollSetCookieHeaders) {
              const [nv] = sc.split(";");
              if (nv) {
                const [name, ...val] = nv.split("=");
                if (name && val.length > 0) {
                  cookieMap[name.trim()] = val.join("=").trim();
                }
              }
            }

            // 1b. Explicitly inject auth cookies captured from pollRes into the persistent context
            // so `bilibili-profile` holds real logged-in cookies even when poll happened via Node fetch().
            const authCookieEntries = Object.entries(cookieMap).filter(
              ([name, val]) => Boolean(name && val),
            );
            if (authCookieEntries.length > 0) {
              try {
                await context.addCookies(
                  authCookieEntries.map(([name, value]) => ({
                    name,
                    value,
                    domain: ".bilibili.com",
                    path: "/",
                    secure: true,
                    httpOnly: name === "SESSDATA",
                    sameSite: "Lax" as const,
                  })),
                );
              } catch {}
            }

            // 2. If poll response returned cross-domain authentication URL, navigate to settle session
            if (pollRedirectUrl) {
              try {
                await page.goto(pollRedirectUrl, { waitUntil: "domcontentloaded", timeout: 15000 });
              } catch {}
            }

            // 3. Extract cookies from Playwright context and merge
            await page.waitForTimeout(1000);
            try {
              const cookiesList = await context.cookies();
              for (const c of cookiesList) {
                cookieMap[c.name] = c.value;
              }
            } catch {}

            const cookieString = Object.entries(cookieMap)
              .map(([k, v]) => `${k}=${v}`)
              .join("; ");

            const uid = cookieMap["DedeUserID"] || inPageNav.uid;
            const sessData = cookieMap["SESSDATA"];
            const biliJct = cookieMap["bili_jct"];

            // Fetch user display name
            let uname = inPageNav.uname || `User_${uid || "bilibili"}`;
            if (!inPageNav.uname && cookieString) {
              try {
                const userRes = await fetch("https://api.bilibili.com/x/web-interface/nav", {
                  headers: {
                    Cookie: cookieString,
                    "User-Agent":
                      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
                    Referer: "https://www.bilibili.com",
                  },
                });
                const userJson = (await userRes.json()) as {
                  code: number;
                  data?: { uname?: string };
                };
                if (userJson.code === 0 && userJson.data?.uname) {
                  uname = userJson.data.uname;
                }
              } catch {}
            }

            const result: BilibiliAuthResult = {
              success: true,
              uid,
              uname,
              sessData,
              biliJct,
              cookies: cookieMap,
              cookieString,
              message: "Bilibili QR code login succeeded.",
            };

            // Save cookies to disk if configured
            if (this.options.cookieSavePath) {
              const saveDir = path.dirname(this.options.cookieSavePath);
              if (!fs.existsSync(saveDir)) {
                fs.mkdirSync(saveDir, { recursive: true, mode: 0o700 });
              }
              fs.writeFileSync(
                this.options.cookieSavePath,
                JSON.stringify(
                  {
                    uid,
                    uname,
                    authMode: sessData ? "cookies" : "browser_managed",
                    savedAt: new Date().toISOString(),
                    cookies: cookieMap,
                    cookieString,
                  },
                  null,
                  2,
                ),
                { mode: 0o600 },
              );
              result.savedPath = this.options.cookieSavePath;
            }

            // Save standard Playwright storageState if configured
            if (this.options.storageStatePath) {
              const stateDir = path.dirname(this.options.storageStatePath);
              if (!fs.existsSync(stateDir)) {
                fs.mkdirSync(stateDir, { recursive: true });
              }
              try {
                const cookiesToAdd = [];
                for (const [name, value] of Object.entries(cookieMap)) {
                  cookiesToAdd.push({
                    name,
                    value,
                    domain: ".bilibili.com",
                    path: "/",
                  });
                }
                if (cookiesToAdd.length > 0 && typeof context.addCookies === "function") {
                  await context.addCookies(cookiesToAdd).catch(() => {});
                }
                await context.storageState({ path: this.options.storageStatePath });
              } catch {}
            }

            await close();
            return result;
          }

          if (dataCode === 86038) {
            await close();
            return {
              success: false,
              cookies: {},
              cookieString: "",
              message: "QR code expired (86038). Please generate a new code.",
            };
          }
        } catch (err) {
          console.error("[BilibiliLoginManager] Polling check error:", err);
        }

        await new Promise((resolve) => setTimeout(resolve, pollInterval));
      }

      await close();
      return {
        success: false,
        cookies: {},
        cookieString: "",
        message: `Login timed out after ${maxWait}ms.`,
      };
    };

    return {
      browser,
      context,
      page,
      info,
      waitForScan,
      close,
    };
  }

  /**
   * High-level one-step helper: checks for existing session or persistent profile,
   * generates QR code, prints to console, saves file, and waits for scan completion.
   */
  async login(): Promise<BilibiliAuthResult> {
    const existing = await this.checkExistingSession();
    if (existing) {
      console.log("\n==========================================");
      console.log("   Bilibili Login (RFC-0001 - Active)");
      console.log("==========================================");
      console.log("Active authenticated session found!");
      console.log(`Welcome back, ${existing.uname} (UID: ${existing.uid})`);
      return existing;
    }

    const session = await this.createLoginSession();
    console.log("\n==========================================");
    console.log("   Bilibili QR Code Login (RFC-0001)");
    console.log("==========================================");
    console.log(`Scan URL:   ${session.info.qrcodeUrl}`);
    console.log(`Image File: ${session.info.qrImagePath}`);
    console.log("\nScan the QR code below with the Bilibili mobile app:\n");
    console.log(session.info.terminalQr);
    console.log("Waiting for mobile app scan confirmation...");

    return session.waitForScan();
  }

  /**
   * Verifies whether an existing saved cookie file or string is valid and active.
   */
  static async verifySession(
    cookieInput: string | Record<string, string>,
  ): Promise<{ valid: boolean; uid?: string; uname?: string }> {
    const cookieString =
      typeof cookieInput === "string"
        ? cookieInput
        : Object.entries(cookieInput)
            .map(([k, v]) => `${k}=${v}`)
            .join("; ");

    try {
      const res = await fetch("https://api.bilibili.com/x/web-interface/nav", {
        headers: {
          Cookie: cookieString,
          "User-Agent":
            "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
          Referer: "https://www.bilibili.com",
        },
      });
      const data = (await res.json()) as {
        code: number;
        data?: { isLogin: boolean; mid: number; uname: string };
      };

      if (data.code === 0 && data.data?.isLogin) {
        return {
          valid: true,
          uid: String(data.data.mid),
          uname: data.data.uname,
        };
      }
      return { valid: false };
    } catch {
      return { valid: false };
    }
  }

  /**
   * Publishes a feed dynamic post via Playwright browser automation
   * using the persistent browser profile or storageState.
   */
  async publishDynamic(
    text: string,
    options?: Partial<BilibiliPublishDynamicOptions>,
  ): Promise<BilibiliPublishDynamicResult> {
    return publishBilibiliDynamic(text, {
      headless: this.options.headless,
      userDataDir: this.options.userDataDir,
      storageStatePath: this.options.storageStatePath,
      userAgent: this.options.userAgent,
      context: this.options.context,
      ...options,
    });
  }
}

/**
 * Publishes a dynamic post on Bilibili using Playwright browser automation
 * to conform with risk-control and Wbi signing requirements.
 */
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
  let context: BrowserContext;
  let ownsContext = false;

  if (options.context) {
    context = options.context;
  } else if (storageStatePath && fs.existsSync(storageStatePath)) {
    const chromium = await loadPlaywrightChromium();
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
    const chromium = await loadPlaywrightChromium();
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

    page.on("response", async (res) => {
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

    // Install in-page fetch/XHR hook so dynamic publish confirmation also works on
    // request/response HTTP browser backends (e.g. PenguinHarness /api/builtin-browser).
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
            const reqUrl = typeof args[0] === "string" ? args[0] : (args[0]?.url || "");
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
        XMLHttpRequest.prototype.open = function (this: XMLHttpRequest, method: string, url: string | URL, ...rest: any[]) {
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

    // If first-time specification modal appears, confirm it
    const confirmBtn = page.locator(
      ".bili-dyn-specification-popup__btn.bili-button.primary:has-text('确认并发送')",
    );
    if (await confirmBtn.isVisible({ timeout: 2000 }).catch(() => false)) {
      await confirmBtn.click();
    }

    // Wait for submission response or feed update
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

    // Save back updated storage state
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
  /** Headless mode for Playwright browser (default: true) */
  headless?: boolean;
  /** Persistent browser profile directory (default: .bilibili-profile) */
  userDataDir?: string;
  /** Optional keyword to search on search.bilibili.com; when omitted, browses www.bilibili.com home feed */
  keyword?: string;
  /** Maximum number of video cards to extract (default: 10, max: 20) */
  maxItems?: number;
  /** Navigation & render timeout in ms (default: 30000) */
  timeoutMs?: number;
  /** Optional explicit Chromium/Chrome executable path */
  executablePath?: string;
  /** User agent string */
  userAgent?: string;
  /** Optional injected Playwright BrowserContext for testing */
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

function resolveChromeExecutablePath(explicit?: string): string | undefined {
  return resolveSystemChromeExecutablePath(explicit);
}

/**
 * Browses Bilibili home feed or keyword search via a real Playwright Chromium/Chrome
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
      const chromium = await loadPlaywrightChromium();
      const profileDir = path.resolve(options.userDataDir ?? ".bilibili-profile");
      fs.mkdirSync(profileDir, { recursive: true });
      const executablePath = resolveChromeExecutablePath(options.executablePath);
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
    let authenticated = cookies.some((c) => c.name === "SESSDATA" && Boolean(c.value));

    // If persistent profile lacks SESSDATA but sibling bilibili-cookies.json has valid QR-login cookies,
    // hydrate them once into the persistent Chrome profile so personalized recommendations take effect.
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
              authenticated = cookies.some((c) => c.name === "SESSDATA" && Boolean(c.value));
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

      // Wait briefly for client-rendered video cards to hydrate
      await page
        .waitForSelector('a[href*="/video/BV"]', { timeout: Math.min(12_000, timeoutMs) })
        .catch(() => {});
      await page.waitForTimeout(800);

      // Detect human verification / CAPTCHA gate without attempting to bypass it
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

          const titleEl =
            card?.querySelector(".bili-video-card__info--tit, h3, .title") || a;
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

      const items: BilibiliBrowsedVideo[] = rawCards.map((c) => ({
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
