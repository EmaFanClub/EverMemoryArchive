import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  createPenguinBuiltinBrowserLauncher,
  loadChromiumLauncher,
  probePenguinBuiltinBrowser,
} from "../src/cdp-browser.js";
import { BilibiliLoginManager, browseBilibiliFeedViaBrowser } from "../src/login.js";
import { BilibiliWorld } from "../src/world.js";

interface RecordedCall {
  method: string;
  url: string;
  auth?: string;
  body?: any;
}

async function startMockPenguinBrowserServer(options: { available: boolean; backend?: string }) {
  const calls: RecordedCall[] = [];
  let nextTabId = 42;
  const server = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
    const raw = Buffer.concat(chunks).toString("utf8");
    const body = raw ? JSON.parse(raw) : undefined;
    calls.push({
      method: req.method || "GET",
      url: req.url || "/",
      auth: req.headers.authorization,
      body,
    });

    const json = (status: number, payload: unknown) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(payload));
    };

    if (req.method === "GET" && req.url === "/api/builtin-browser/status") {
      return json(200, {
        available: options.available,
        backend: options.backend ?? "builtin",
        backends: [{ backend: options.backend ?? "builtin", available: options.available }],
        tabs: [],
        activeTabId: null,
      });
    }
    if (req.method === "POST" && req.url === "/api/builtin-browser/tabs") {
      const id = nextTabId++;
      return json(200, { tab: { id, url: body?.url ?? "about:blank", title: "", loading: false } });
    }
    if (req.method === "POST" && /^\/api\/builtin-browser\/tabs\/\d+\/viewport$/.test(req.url || "")) {
      return json(200, { width: body?.width ?? 1280, height: body?.height ?? 800, scale: 1 });
    }
    if (req.method === "POST" && /^\/api\/builtin-browser\/tabs\/\d+\/navigate$/.test(req.url || "")) {
      return json(200, { tab: { id: 42, url: body?.url, title: "Bilibili", loading: false } });
    }
    if (req.method === "POST" && /^\/api\/builtin-browser\/tabs\/\d+\/click$/.test(req.url || "")) {
      return json(200, { status: "success", tabId: 42 });
    }
    if (req.method === "POST" && /^\/api\/builtin-browser\/tabs\/\d+\/type$/.test(req.url || "")) {
      return json(200, { status: "success", tabId: 42 });
    }
    if (req.method === "POST" && /^\/api\/builtin-browser\/tabs\/\d+\/screenshot$/.test(req.url || "")) {
      return json(200, {
        mime: "image/png",
        data: Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString("base64"),
      });
    }
    if (req.method === "POST" && /^\/api\/builtin-browser\/tabs\/\d+\/cdp$/.test(req.url || "")) {
      const cdpMethod = String(body?.method || "");
      // Mirror real PenguinHarness backend-runtime.ts: Storage.* is ALWAYS refused (403 cdp_refused)
      if (cdpMethod.startsWith("Storage.")) {
        return json(403, { error: { code: "cdp_refused", message: `${cdpMethod} is refused` } });
      }
      if (cdpMethod === "Runtime.evaluate" && body?.params?.expression === "globalThis") {
        return json(200, { result: { result: { objectId: "global-obj-42" } } });
      }
      if (cdpMethod === "Runtime.callFunctionOn") {
        const decl = String(body?.params?.functionDeclaration || "");
        const arg0 = body?.params?.arguments?.[0]?.value;
        if (decl.includes("title")) {
          return json(200, {
            result: { result: { value: { title: "Demo Video", echo: arg0, ok: true } } },
          });
        }
        return json(200, { result: { result: { value: 1 } } });
      }
      if (cdpMethod === "Page.captureScreenshot") {
        return json(200, {
          result: { data: Buffer.from([0xff, 0xd8, 0xff, 0xe0]).toString("base64") },
        });
      }
      if (cdpMethod === "Network.getAllCookies") {
        return json(200, {
          result: { cookies: [{ name: "SESSDATA", value: "abc", domain: ".bilibili.com", path: "/" }] },
        });
      }
      return json(200, { result: {} });
    }
    if (req.method === "DELETE" && /^\/api\/builtin-browser\/tabs\/\d+$/.test(req.url || "")) {
      res.writeHead(204);
      res.end();
      return;
    }
    return json(404, { error: "not_found" });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    calls,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

describe("PenguinHarness /api/builtin-browser zero-dep Runtime.callFunctionOn adapter", () => {
  const origApiUrl = process.env.PENGUIN_API_URL;
  const origApiToken = process.env.PENGUIN_API_TOKEN;

  afterEach(() => {
    if (origApiUrl === undefined) delete process.env.PENGUIN_API_URL;
    else process.env.PENGUIN_API_URL = origApiUrl;
    if (origApiToken === undefined) delete process.env.PENGUIN_API_TOKEN;
    else process.env.PENGUIN_API_TOKEN = origApiToken;
  });

  it("drives tabs via standard CDP Runtime.callFunctionOn (structured args, zero /exec, rejects raw strings)", async () => {
    const mock = await startMockPenguinBrowserServer({ available: true, backend: "builtin" });
    try {
      const conn = { baseUrl: mock.baseUrl, token: "test-token-xyz" };
      const probe = await probePenguinBuiltinBrowser(conn);
      expect(probe.available).toBe(true);
      expect(probe.backend).toBe("builtin");

      const launcher = createPenguinBuiltinBrowserLauncher(conn);
      const ctx = await launcher.launchPersistentContext("/unused-profile", {
        viewport: { width: 1280, height: 800 },
      });
      expect(ctx.pages().length).toBe(1);
      const page = ctx.pages()[0];

      await page.goto("https://www.bilibili.com/video/BV1test", { waitUntil: "domcontentloaded" });

      // Structured argument containing injection-like characters must stay purely in CDP params.arguments
      const trickyPayload = { raw: "0); alert(1); (0" };
      const evalRes = await page.evaluate(
        (p: { raw: string }) => ({ title: document.title, echo: p, ok: true }),
        trickyPayload,
      );
      expect(evalRes).toEqual({ title: "Demo Video", echo: trickyPayload, ok: true });

      // Raw string evaluation must be rejected at runtime
      await expect((page as any).evaluate("0); alert(1); (0")).rejects.toThrow(TypeError);

      await page.locator(".play-btn").click();
      await page.keyboard.type("hello");

      const png = await page.screenshot({ type: "png" });
      expect(png.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))).toBe(true);

      const jpeg = await page.screenshot({ type: "jpeg", quality: 70 });
      expect(jpeg.subarray(0, 2).equals(Buffer.from([0xff, 0xd8]))).toBe(true);

      const cookies = await ctx.cookies();
      expect(cookies).toHaveLength(1);
      expect(cookies[0].name).toBe("SESSDATA");

      await ctx.close();

      // Verify zero /exec calls, zero Storage.* calls, and structured Runtime.callFunctionOn args
      expect(mock.calls.some((c) => c.url.endsWith("/exec"))).toBe(false);
      expect(
        mock.calls.some(
          (c) => c.url.endsWith("/cdp") && String(c.body?.method || "").startsWith("Storage."),
        ),
      ).toBe(false);
      const callFnReq = mock.calls.find(
        (c) => c.url.endsWith("/cdp") && c.body?.method === "Runtime.callFunctionOn",
      );
      expect(callFnReq).toBeDefined();
      expect(callFnReq?.body?.params?.arguments).toEqual([{ value: trickyPayload }]);
      expect(String(callFnReq?.body?.params?.functionDeclaration || "")).not.toContain("alert(1)");
      expect(mock.calls.some((c) => c.method === "DELETE" && c.url === "/api/builtin-browser/tabs/42")).toBe(true);
      expect(mock.calls.every((c) => c.auth === "Bearer test-token-xyz")).toBe(true);
    } finally {
      await mock.close();
    }
  });

  it("prioritizes Penguin /api/builtin-browser in loadChromiumLauncher() when available", async () => {
    const mock = await startMockPenguinBrowserServer({ available: true, backend: "chrome" });
    try {
      process.env.PENGUIN_API_URL = mock.baseUrl;
      process.env.PENGUIN_API_TOKEN = "bearer-abc";

      const launcher = await loadChromiumLauncher();
      const ctx = await launcher.launchPersistentContext("/unused");
      await ctx.pages()[0].goto("https://www.bilibili.com");
      await ctx.close();

      expect(mock.calls.some((c) => c.url === "/api/builtin-browser/status")).toBe(true);
      expect(mock.calls.some((c) => c.url === "/api/builtin-browser/tabs")).toBe(true);
      expect(mock.calls.some((c) => c.method === "DELETE" && c.url === "/api/builtin-browser/tabs/42")).toBe(true);
    } finally {
      await mock.close();
    }
  });

  it("returns available=false cleanly when Penguin /api/builtin-browser is unavailable", async () => {
    const mock = await startMockPenguinBrowserServer({ available: false, backend: "chrome" });
    try {
      const probe = await probePenguinBuiltinBrowser({ baseUrl: mock.baseUrl, token: "t" });
      expect(probe.available).toBe(false);
    } finally {
      await mock.close();
    }
  });

  it("completes BilibiliLoginManager QR login via /api/builtin-browser without page.on('response')", async () => {
    let cookiePollCount = 0;
    const statuses: string[] = [];
    const server = http.createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
      const raw = Buffer.concat(chunks).toString("utf8");
      const body = raw ? JSON.parse(raw) : undefined;
      const json = (status: number, payload: unknown) => {
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify(payload));
      };
      if (req.method === "GET" && req.url === "/api/builtin-browser/status") {
        return json(200, { available: true, backend: "builtin", backends: [], tabs: [], activeTabId: null });
      }
      if (req.method === "POST" && req.url === "/api/builtin-browser/tabs") {
        return json(200, { tab: { id: 99, url: "about:blank", title: "", loading: false } });
      }
      if (req.method === "POST" && req.url === "/api/builtin-browser/tabs/99/viewport") {
        return json(200, { width: 1280, height: 800, scale: 1 });
      }
      if (req.method === "POST" && req.url === "/api/builtin-browser/tabs/99/navigate") {
        return json(200, { tab: { id: 99, url: body?.url, title: "Login", loading: false } });
      }
      if (req.method === "POST" && req.url === "/api/builtin-browser/tabs/99/cdp") {
        const m = String(body?.method || "");
        if (m.startsWith("Storage.")) {
          return json(403, { error: { code: "cdp_refused", message: "Storage.* refused on builtin" } });
        }
        if (m === "Runtime.evaluate" && body?.params?.expression === "globalThis") {
          return json(200, { result: { result: { objectId: "global-99" } } });
        }
        if (m === "Runtime.callFunctionOn") {
          const decl = String(body?.params?.functionDeclaration || "");
          if (decl.includes("toDataURL")) {
            return json(200, {
              result: { result: { value: { dataUrl: "data:image/png;base64,iVBORw0KGgo=" } } },
            });
          }
          if (decl.includes("已扫描")) {
            return json(200, { result: { result: { value: "scanned" } } });
          }
          if (decl.includes("/x/web-interface/nav")) {
            return json(200, { result: { result: { value: { code: 0, data: { isLogin: false } } } } });
          }
          return json(200, {
            result: { result: { value: { visible: true, x: 0, y: 0, width: 100, height: 100 } } },
          });
        }
        if (m === "Network.getAllCookies") {
          cookiePollCount++;
          if (cookiePollCount >= 2) {
            return json(200, {
              result: {
                cookies: [
                  { name: "SESSDATA", value: "mock-sess", domain: ".bilibili.com", path: "/" },
                  { name: "DedeUserID", value: "10001", domain: ".bilibili.com", path: "/" },
                  { name: "bili_jct", value: "mock-csrf", domain: ".bilibili.com", path: "/" },
                ],
              },
            });
          }
          return json(200, { result: { cookies: [] } });
        }
        return json(200, { result: {} });
      }
      if (req.method === "DELETE" && req.url === "/api/builtin-browser/tabs/99") {
        res.writeHead(204);
        res.end();
        return;
      }
      return json(404, { error: "not_found" });
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const addr = server.address();
    const port = typeof addr === "object" && addr ? addr.port : 0;
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ema-bili-login-test-"));
    try {
      process.env.PENGUIN_API_URL = `http://127.0.0.1:${port}`;
      process.env.PENGUIN_API_TOKEN = "mock-token";

      const mgr = new BilibiliLoginManager({
        userDataDir: path.join(tmpDir, "profile"),
        cookieSavePath: path.join(tmpDir, "cookies.json"),
        storageStatePath: path.join(tmpDir, "state.json"),
        outputQrPath: path.join(tmpDir, "qr.png"),
        pollIntervalMs: 50,
        timeoutMs: 5000,
        onStatusChange: (st) => statuses.push(st.status),
      });

      const session = await mgr.createLoginSession();
      expect(session.info.qrDataUrl).toBe("data:image/png;base64,iVBORw0KGgo=");
      const result = await session.waitForScan(5000);
      await session.close();

      expect(result.success).toBe(true);
      expect(result.uid).toBe("10001");
      expect(result.sessData).toBe("mock-sess");
      expect(statuses).toContain("scanned_waiting_confirm");
      expect(statuses).toContain("success");
      expect(fs.existsSync(path.join(tmpDir, "cookies.json"))).toBe(true);
      expect(fs.existsSync(path.join(tmpDir, "state.json"))).toBe(true);
      expect(session.info.qrcodeKey).toBe("");
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }, 15_000);

  it(
    "completes BilibiliWorld.startQrLoginForWorkbench() and persists browser_managed auth across restart under chrome/hub 403 cdp_refused",
    async () => {
      let navPollCount = 0;
      const server = http.createServer(async (req, res) => {
        const chunks: Buffer[] = [];
        for await (const c of req) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
        const raw = Buffer.concat(chunks).toString("utf8");
        const body = raw ? JSON.parse(raw) : undefined;
        const json = (status: number, payload: unknown) => {
          res.writeHead(status, { "Content-Type": "application/json" });
          res.end(JSON.stringify(payload));
        };
        if (req.method === "GET" && req.url === "/api/builtin-browser/status") {
          return json(200, { available: true, backend: "chrome", backends: [], tabs: [], activeTabId: null });
        }
        if (req.method === "POST" && req.url === "/api/builtin-browser/tabs") {
          return json(200, { tab: { id: 77, url: "about:blank", title: "", loading: false } });
        }
        if (req.method === "POST" && req.url === "/api/builtin-browser/tabs/77/viewport") {
          return json(200, { width: 1280, height: 800, scale: 1 });
        }
        if (req.method === "POST" && req.url === "/api/builtin-browser/tabs/77/navigate") {
          return json(200, { tab: { id: 77, url: body?.url, title: "Login", loading: false } });
        }
        if (req.method === "POST" && req.url === "/api/builtin-browser/tabs/77/cdp") {
          const m = String(body?.method || "");
          if (m === "Runtime.evaluate" && body?.params?.expression === "globalThis") {
            return json(200, { result: { result: { objectId: "global-77" } } });
          }
          if (m === "Runtime.callFunctionOn") {
            const decl = String(body?.params?.functionDeclaration || "");
            if (decl.includes("toDataURL")) {
              return json(200, {
                result: { result: { value: { dataUrl: "data:image/png;base64,iVBORw0KGgo=" } } },
              });
            }
            if (decl.includes("/x/web-interface/nav")) {
              navPollCount++;
              if (navPollCount >= 2) {
                return json(200, {
                  result: {
                    result: { value: { code: 0, data: { isLogin: true, mid: 20002, uname: "ChromeUser" } } },
                  },
                });
              }
              return json(200, { result: { result: { value: { code: 0, data: { isLogin: false } } } } });
            }
            if (decl.includes("getBoundingClientRect")) {
              return json(200, {
                result: { result: { value: { visible: true, x: 0, y: 0, width: 100, height: 100 } } },
              });
            }
            return json(200, { result: { result: { value: "waiting" } } });
          }
          // Real PenguinHarness chrome/hub backend refuses ALL cookie CDP calls with 403 cdp_refused!
          return json(403, { error: { code: "cdp_refused", message: "Cookies stay in Chrome." } });
        }
        if (req.method === "DELETE" && req.url === "/api/builtin-browser/tabs/77") {
          res.writeHead(204);
          res.end();
          return;
        }
        return json(404, { error: "not_found" });
      });

      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
      const addr = server.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ema-bili-chrome-403-test-"));
      let serverClosed = false;
      let world1: BilibiliWorld | undefined, restartedWorld: BilibiliWorld | undefined;
      try {
        process.env.PENGUIN_API_URL = `http://127.0.0.1:${port}`;
        process.env.PENGUIN_API_TOKEN = "mock-token";

        const profileDir = path.join(tmpDir, "bilibili-profile");
        world1 = new BilibiliWorld({
          userDataDir: profileDir,
          dbPath: path.join(tmpDir, "bili-1.sqlite"),
          passive: true,
        });

        const initial = await world1.startQrLoginForWorkbench();
        expect(initial.qr.qrDataUrl).toBe("data:image/png;base64,iVBORw0KGgo=");

        const deadline = Date.now() + 8000;
        while (Date.now() < deadline) {
          const st = world1.getAuthStatus();
          if (st.qr.state === "success" && st.authenticated) break;
          await new Promise((r) => setTimeout(r, 150));
        }
        const afterLogin = world1.getAuthStatus();
        expect(afterLogin.authenticated).toBe(true);
        expect(afterLogin.uid).toBe("20002");
        expect(afterLogin.uname).toBe("ChromeUser");

        const persistedPath = path.join(tmpDir, "bilibili-cookies.json");
        expect(fs.existsSync(persistedPath)).toBe(true);
        const savedDisk = JSON.parse(fs.readFileSync(persistedPath, "utf8"));
        expect(savedDisk.authMode).toBe("browser_managed");

        await new Promise<void>((resolve) => server.close(() => resolve()));
        serverClosed = true;

        restartedWorld = new BilibiliWorld({
          userDataDir: profileDir,
          dbPath: path.join(tmpDir, "bili-2.sqlite"),
          passive: true,
        });
        const statusAfterRestart = restartedWorld.getAuthStatus();
        expect(statusAfterRestart.authenticated).toBe(true);
        expect(statusAfterRestart.uid).toBe("20002");
        expect(statusAfterRestart.uname).toBe("ChromeUser");
      } finally {
        // Windows cannot remove a live SQLite database and its WAL.
        restartedWorld?.dispose();
        world1?.dispose();
        if (!serverClosed) {
          await new Promise<void>((resolve) => server.close(() => resolve()));
        }
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    },
    12_000,
  );

  it("reuses a single tab (no blank tab leak) and detects in-page nav auth during browseBilibiliFeedViaBrowser under chrome 403", async () => {
    let tabsOpened = 0;
    let tabsClosed = 0;
    const server = http.createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
      const raw = Buffer.concat(chunks).toString("utf8");
      const body = raw ? JSON.parse(raw) : undefined;
      const json = (status: number, payload: unknown) => {
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify(payload));
      };
      if (req.method === "GET" && req.url === "/api/builtin-browser/status") {
        return json(200, { available: true, backend: "chrome", backends: [], tabs: [], activeTabId: null });
      }
      if (req.method === "POST" && req.url === "/api/builtin-browser/tabs") {
        tabsOpened++;
        return json(200, { tab: { id: 55, url: "about:blank", title: "", loading: false } });
      }
      if (req.method === "POST" && req.url === "/api/builtin-browser/tabs/55/viewport") {
        return json(200, { width: 1280, height: 900, scale: 1 });
      }
      if (req.method === "POST" && req.url === "/api/builtin-browser/tabs/55/navigate") {
        return json(200, { tab: { id: 55, url: body?.url, title: "Bilibili", loading: false } });
      }
      if (req.method === "POST" && req.url === "/api/builtin-browser/tabs/55/cdp") {
        const m = String(body?.method || "");
        if (m === "Runtime.evaluate" && body?.params?.expression === "globalThis") {
          return json(200, { result: { result: { objectId: "global-55" } } });
        }
        if (m === "Runtime.callFunctionOn") {
          const decl = String(body?.params?.functionDeclaration || "");
          if (decl.includes("/x/web-interface/nav")) {
            return json(200, {
              result: {
                result: { value: { code: 0, data: { isLogin: true, mid: 30003, uname: "FeedUser" } } },
              },
            });
          }
          if (decl.includes("getBoundingClientRect")) {
            return json(200, {
              result: { result: { value: { visible: true, x: 0, y: 0, width: 200, height: 120 } } },
            });
          }
          if (decl.includes("geetest")) {
            return json(200, { result: { result: { value: false } } });
          }
          return json(200, {
            result: {
              result: {
                value: [
                  {
                    bvid: "BV1MockTest01",
                    title: "Mock Single Tab Video",
                    url: "https://www.bilibili.com/video/BV1MockTest01",
                    author: "MockUP",
                    stats: "1.2万",
                  },
                ],
              },
            },
          });
        }
        return json(403, { error: { code: "cdp_refused", message: "Cookies stay in Chrome." } });
      }
      if (req.method === "DELETE" && req.url === "/api/builtin-browser/tabs/55") {
        tabsClosed++;
        res.writeHead(204);
        res.end();
        return;
      }
      return json(404, { error: "not_found" });
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const addr = server.address();
    const port = typeof addr === "object" && addr ? addr.port : 0;
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ema-bili-single-tab-"));
    try {
      process.env.PENGUIN_API_URL = `http://127.0.0.1:${port}`;
      process.env.PENGUIN_API_TOKEN = "mock-token";

      const res = await browseBilibiliFeedViaBrowser({
        userDataDir: path.join(tmpDir, "profile"),
        maxItems: 5,
        timeoutMs: 5000,
      });

      expect(res.success).toBe(true);
      expect(res.authenticated).toBe(true);
      expect(res.items).toHaveLength(1);
      expect(res.items[0].bvid).toBe("BV1MockTest01");
      expect(tabsOpened).toBe(1);
      expect(tabsClosed).toBe(1);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }, 15_000);
});
