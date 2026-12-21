import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  BilibiliLoginManager,
  ensurePlaywrightEnvironment,
  BilibiliWorld,
  type BilibiliQrCodeInfo,
  resolveSystemChromeExecutablePath,
  type BilibiliScanStatus,
} from "../src/index.js";

// Simulated poll results must never open a real login page or reuse a profile.
// Only the explicitly opted-in integration test launches a browser.
const liveQr = process.env.EMA_LIVE_TEST === "1" && Boolean(resolveSystemChromeExecutablePath());
function offlineLogin() {
  let response: (r: unknown) => Promise<void>;
  const page = {
    on: (_: string, listener: typeof response) => { response = listener; },
    goto: async () => response({
      url: () => "https://example.invalid/qrcode/generate",
      json: async () => ({ data: { qrcode_key: "fixture", url: "https://example.invalid/scan" } }),
    }),
    evaluate: async () => null,
    waitForSelector: async () => undefined,
    waitForTimeout: async () => undefined,
    close: async () => undefined,
  };
  return {
    pages: () => [page], cookies: async () => [], close: async () => undefined,
    addCookies: async () => undefined, storageState: async () => ({ cookies: [], origins: [] }),
  } as unknown as NonNullable<ConstructorParameters<typeof BilibiliLoginManager>[0]>["context"];
}

describe("BilibiliLoginManager - Playwright QR Code Login", () => {
  let root: string, testQrPath: string, testCookiePath: string, testStatePath: string;
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "ema-qr-test-"));
    testQrPath = path.join(root, "qr.png");
    testCookiePath = path.join(root, "cookies.json");
    testStatePath = path.join(root, "storage-state.json");
  });
  afterEach(() => {
    fs.rmSync(root, {recursive:true, force:true});
  });

  it("sets up Playwright environment variables correctly", () => {
    const tmpLibs = fs.mkdtempSync(path.join(os.tmpdir(), "ema-playwright-libs-"));
    const prevLibs = process.env.PLAYWRIGHT_LIBS_DIR;
    const prevLd = process.env.LD_LIBRARY_PATH;
    const prevFont = process.env.FONTCONFIG_PATH;
    try {
      fs.mkdirSync(path.join(tmpLibs, "usr", "lib", "x86_64-linux-gnu"), { recursive: true });
      fs.mkdirSync(path.join(tmpLibs, "etc", "fonts"), { recursive: true });
      process.env.PLAYWRIGHT_LIBS_DIR = tmpLibs;
      delete process.env.LD_LIBRARY_PATH;
      delete process.env.FONTCONFIG_PATH;

      ensurePlaywrightEnvironment();
      expect(process.env.LD_LIBRARY_PATH).toContain("x86_64-linux-gnu");
      expect(process.env.FONTCONFIG_PATH).toContain("fonts");
    } finally {
      if (prevLibs === undefined) delete process.env.PLAYWRIGHT_LIBS_DIR;
      else process.env.PLAYWRIGHT_LIBS_DIR = prevLibs;
      if (prevLd === undefined) delete process.env.LD_LIBRARY_PATH;
      else process.env.LD_LIBRARY_PATH = prevLd;
      if (prevFont === undefined) delete process.env.FONTCONFIG_PATH;
      else process.env.FONTCONFIG_PATH = prevFont;
      fs.rmSync(tmpLibs, { recursive: true, force: true });
    }
  });

  it.skipIf(!liveQr)(
    "generates QR code image, terminal ASCII QR, and login session using Playwright",
    async () => {
    const manager = new BilibiliLoginManager({
      headless: true,
      outputQrPath: testQrPath,
      cookieSavePath: testCookiePath,
      storageStatePath: testStatePath,
    });

    let reportedInfo: BilibiliQrCodeInfo | null = null;
    manager["options"].onQrCode = (info) => {
      reportedInfo = info;
    };

    const session = await manager.createLoginSession();

    expect(session).toBeDefined();
    expect(session.info).toBeDefined();
    expect(session.info.qrcodeKey).toBeTruthy();
    expect(session.info.qrcodeUrl).toContain("bilibili.com");
    expect(session.info.qrImagePath).toBe(testQrPath);
    expect(session.info.terminalQr.length).toBeGreaterThan(0);

    // Verify QR code PNG was written to disk
    expect(fs.existsSync(testQrPath)).toBe(true);
    const stat = fs.statSync(testQrPath);
    expect(stat.size).toBeGreaterThan(100);

    // Verify callback
    expect(reportedInfo).not.toBeNull();
    expect(reportedInfo?.qrcodeKey).toBe(session.info.qrcodeKey);

    await session.close();
  }, 45000);

  it(
    "handles status transitions and handles expired QR code (86038)",
    async () => {
    const manager = new BilibiliLoginManager({
      headless: true,
      outputQrPath: testQrPath,
      cookieSavePath: testCookiePath,
      storageStatePath: testStatePath,
      context: offlineLogin(),
      pollIntervalMs: 100,
    });

    const statusUpdates: BilibiliScanStatus[] = [];
    manager["options"].onStatusChange = (status) => {
      statusUpdates.push(status);
    };

    const session = await manager.createLoginSession();

    // Mock global fetch for qrcode/poll to simulate status progression: 86101 -> 86090 -> 86038
    let callCount = 0;
    const originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn().mockImplementation(async (url: string, init?: any) => {
      if (typeof url === "string" && url.includes("qrcode/poll")) {
        callCount++;
        if (callCount === 1) {
          return new Response(
            JSON.stringify({
              code: 0,
              data: { code: 86101, message: "未扫码" },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        } else if (callCount === 2) {
          return new Response(
            JSON.stringify({
              code: 0,
              data: { code: 86090, message: "扫码未确认" },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        } else {
          return new Response(
            JSON.stringify({
              code: 0,
              data: { code: 86038, message: "二维码已失效" },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
      }
      throw new Error("Unexpected request in offline QR test");
    });

    try {
      const result = await session.waitForScan(5000);
      expect(result.success).toBe(false);
      expect(result.message).toContain("86038");

      expect(statusUpdates.length).toBeGreaterThanOrEqual(3);
      expect(statusUpdates.some((s) => s.status === "not_scanned")).toBe(true);
      expect(statusUpdates.some((s) => s.status === "scanned_waiting_confirm")).toBe(true);
      expect(statusUpdates.some((s) => s.status === "expired")).toBe(true);
    } finally {
      globalThis.fetch = originalFetch;
      await session.close();
    }
  }, 45000);

  it(
    "handles successful scan, extracts cookies, and persists credentials",
    async () => {
    const manager = new BilibiliLoginManager({
      headless: true,
      outputQrPath: testQrPath,
      cookieSavePath: testCookiePath,
      storageStatePath: testStatePath,
      context: offlineLogin(),
      pollIntervalMs: 50,
    });

    const session = await manager.createLoginSession();

    // Mock cookies on context
    vi.spyOn(session.context, "cookies").mockResolvedValue([
      { name: "SESSDATA", value: "sess-test-token-123", domain: ".bilibili.com", path: "/" } as any,
      { name: "bili_jct", value: "csrf-token-abc", domain: ".bilibili.com", path: "/" } as any,
      { name: "DedeUserID", value: "888777666", domain: ".bilibili.com", path: "/" } as any,
    ]);

    const originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn().mockImplementation(async (url: string, init?: any) => {
      if (typeof url === "string" && url.includes("qrcode/poll")) {
        return new Response(
          JSON.stringify({
            code: 0,
            data: { code: 0, message: "登录成功" },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (typeof url === "string" && url.includes("web-interface/nav")) {
        return new Response(
          JSON.stringify({
            code: 0,
            data: { isLogin: true, mid: 888777666, uname: "EmaTestMaster" },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      throw new Error("Unexpected request in offline QR test");
    });

    try {
      const result = await session.waitForScan(5000);
      expect(result.success).toBe(true);
      expect(result.uid).toBe("888777666");
      expect(result.uname).toBe("EmaTestMaster");
      expect(result.sessData).toBe("sess-test-token-123");
      expect(result.biliJct).toBe("csrf-token-abc");
      expect(result.cookieString).toContain("SESSDATA=sess-test-token-123");

      // Verify cookies JSON file saved to disk
      expect(fs.existsSync(testCookiePath)).toBe(true);
      const savedContent = JSON.parse(fs.readFileSync(testCookiePath, "utf8"));
      expect(savedContent.uid).toBe("888777666");
      expect(savedContent.uname).toBe("EmaTestMaster");
      expect(savedContent.cookies.SESSDATA).toBe("sess-test-token-123");
    } finally {
      globalThis.fetch = originalFetch;
      await session.close();
    }
  }, 45000);

  it("verifies saved session cookies via BilibiliLoginManager.verifySession", async () => {
    const originalFetch = globalThis.fetch;

    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          code: 0,
          data: { isLogin: true, mid: 12345678, uname: "ActiveUser" },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    const validCheck = await BilibiliLoginManager.verifySession("SESSDATA=valid_token");
    expect(validCheck.valid).toBe(true);
    expect(validCheck.uid).toBe("12345678");
    expect(validCheck.uname).toBe("ActiveUser");

    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          code: -101,
          data: { isLogin: false },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    const invalidCheck = await BilibiliLoginManager.verifySession("SESSDATA=expired");
    expect(invalidCheck.valid).toBe(false);

    globalThis.fetch = originalFetch;
  });

  it("detects existing authenticated session from storageState without requiring QR code", async () => {
    const testStatePath = "/tmp/test-bilibili-storage-state.json";
    fs.writeFileSync(
      testStatePath,
      JSON.stringify({
        cookies: [
          { name: "SESSDATA", value: "active-sess-token" },
          { name: "bili_jct", value: "active-csrf-token" },
          { name: "DedeUserID", value: "99887766" },
        ],
        origins: [],
      }),
    );

    const originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn().mockImplementation(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            code: 0,
            data: { isLogin: true, mid: 99887766, uname: "PersistentEmaUser" },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      ),
    );

    try {
      const manager = new BilibiliLoginManager({
        storageStatePath: testStatePath,
      });

      const existing = await manager.checkExistingSession();
      expect(existing).not.toBeNull();
      expect(existing?.success).toBe(true);
      expect(existing?.uid).toBe("99887766");
      expect(existing?.uname).toBe("PersistentEmaUser");
      expect(existing?.sessData).toBe("active-sess-token");

      // Calling login() directly returns active session without scanning
      const loginResult = await manager.login();
      expect(loginResult.success).toBe(true);
      expect(loginResult.uname).toBe("PersistentEmaUser");
    } finally {
      globalThis.fetch = originalFetch;
      if (fs.existsSync(testStatePath)) fs.unlinkSync(testStatePath);
    }
  });

  it("exposes static login helper on BilibiliWorld", () => {
    expect(typeof BilibiliWorld.login).toBe("function");
    expect(typeof BilibiliWorld.createLoginSession).toBe("function");
  });

  describe("Bilibili Dynamic Publishing via Playwright", () => {
    it("rejects empty or whitespace dynamic text", async () => {
      const manager = new BilibiliLoginManager();
      const res = await manager.publishDynamic("   ");
      expect(res.success).toBe(false);
      expect(res.message).toContain("cannot be empty");
    });

    it("exposes publishDynamic method on BilibiliLoginManager", () => {
      const manager = new BilibiliLoginManager();
      expect(typeof manager.publishDynamic).toBe("function");
    });
  });
});
