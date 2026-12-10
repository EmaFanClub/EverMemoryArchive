/**
 * @prism-shadow/ema - Bilibili Playwright QR Code Login Manager
 *
 * Implements automated Bilibili QR code generation, Playwright browser-assisted
 * scan polling, cookie extraction, and session persistence per RFC-0001.
 */

import fs from "node:fs";
import path from "node:path";
type Browser = any;
type BrowserContext = any;
type Page = any;
import {
  checkInPageBilibiliNav,
  ensurePlaywrightEnvironment,
  publishBilibiliDynamic,
  type BilibiliPublishDynamicOptions,
  type BilibiliPublishDynamicResult,
} from "./browser-actions.js";
import { loadChromiumLauncher, resolveSystemChromeExecutablePath } from "./cdp-browser.js";

export {
  browseBilibiliFeedViaBrowser,
  checkInPageBilibiliNav,
  ensurePlaywrightEnvironment,
  publishBilibiliDynamic,
  type BilibiliBrowseFeedOptions,
  type BilibiliBrowseFeedResult,
  type BilibiliBrowsedVideo,
  type BilibiliPublishDynamicOptions,
  type BilibiliPublishDynamicResult,
} from "./browser-actions.js";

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
      let state: any = null;
      try {
        state = JSON.parse(fs.readFileSync(this.options.storageStatePath, "utf8"));
      } catch {
        state = null;
      }
      if (state && Array.isArray(state.cookies)) {
        const cookieMap: Record<string, string> = {};
        for (const c of state.cookies) {
          if (c && typeof c.name === "string" && typeof c.value === "string") {
            cookieMap[c.name] = c.value;
          }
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
      let saved: any = null;
      try {
        saved = JSON.parse(fs.readFileSync(this.options.cookieSavePath, "utf8"));
      } catch {
        saved = null;
      }
      if (saved?.cookies?.SESSDATA && (saved?.cookies?.DedeUserID || saved?.uid)) {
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
    let ownsContext = false;
    let ownsBrowser = false;

    try {
      if (this.options.context) {
        context = this.options.context;
      } else if (this.options.userDataDir) {
        const chromium = await loadChromiumLauncher();
        const profileDir = path.resolve(this.options.userDataDir);
        if (!fs.existsSync(profileDir)) {
          fs.mkdirSync(profileDir, { recursive: true, mode: 0o700 });
        }
        const executablePath = resolveSystemChromeExecutablePath();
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
        ownsContext = true;
      } else {
        if (!browser) {
          const chromium = await loadChromiumLauncher();
          browser = await chromium.launch({
            headless: this.options.headless ?? true,
            args: [
              "--no-sandbox",
              "--disable-setuid-sandbox",
              "--disable-dev-shm-usage",
              "--disable-gpu",
            ],
          });
          ownsBrowser = true;
        }
        context = await browser.newContext({
          viewport: { width: 1280, height: 800 },
          userAgent:
            this.options.userAgent ??
            "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        });
        ownsContext = true;
      }
    } catch (err) {
      if (ownsBrowser && browser) await browser.close().catch(() => {});
      throw err;
    }

    let keyFromPageResponse = false;
    let page: any = null;
    let qrData: { dataUrl: string } | null = null;
    try {
      page = context.pages().length > 0 ? context.pages()[0] : await context.newPage();

      // Listen for Bilibili passport QR code generation API response
      page.on("response", async (res: any) => {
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
      qrData = await page.evaluate(() => {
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
    } catch (err) {
      if (page) await page.close().catch(() => {});
      if (ownsContext) await context.close().catch(() => {});
      if (ownsBrowser && browser) await browser.close().catch(() => {});
      throw err;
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
        const qrModuleName = "qrcode-terminal";
        const mod: any = await import(qrModuleName);
        const q = mod.default || mod;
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
            browserCookies.some((c: any) => c.name === "SESSDATA" && Boolean(c.value)) &&
            browserCookies.some((c: any) => c.name === "DedeUserID" && Boolean(c.value));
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
              if (process.platform !== "win32") {
                try {
                  fs.chmodSync(this.options.cookieSavePath, 0o600);
                } catch {}
              }
              result.savedPath = this.options.cookieSavePath;
            }

            // Save standard Playwright storageState if configured
            if (this.options.storageStatePath) {
              const stateDir = path.dirname(this.options.storageStatePath);
              if (!fs.existsSync(stateDir)) {
                fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
              }
              try {
                const cookiesToAdd = Object.entries(cookieMap)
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
                if (cookiesToAdd.length > 0 && typeof context.addCookies === "function") {
                  await context.addCookies(cookiesToAdd).catch(() => {});
                }
                await context.storageState({ path: this.options.storageStatePath });
                if (process.platform !== "win32") {
                  try {
                    fs.chmodSync(this.options.storageStatePath, 0o600);
                  } catch {}
                }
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

