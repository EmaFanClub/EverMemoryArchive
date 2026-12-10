import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { SimpleEmaRouter } from "@prism-shadow/EverMemoryArchive";
import { BilibiliWorld } from "../src/index.js";

const tmpDirs: string[] = [];

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup errors
    }
  }
});

describe("BilibiliWorld Workbench QR Login Flow (bilibili-profile)", () => {
  it("supports QR start, lock exclusion during scan, secret-free auth status, completion, cancel, and logout", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ema-bili-qr-"));
    tmpDirs.push(tmpDir);
    const profileDir = path.join(tmpDir, "bilibili-profile");

    let resolveScan!: (res: any) => void;
    let closeCalls = 0;
    let statusCb: ((s: any) => void) | undefined;

    const router = new SimpleEmaRouter();
    const world = new BilibiliWorld({
      dbPath: ":memory:",
      userDataDir: profileDir,
      passive: true,
      loginSessionFactory: async (opts) => {
        expect(opts.storageStatePath).toBe(path.join(tmpDir, "bilibili-storage-state.json"));
        expect(opts.cookieSavePath).toBe(path.join(tmpDir, "bilibili-cookies.json"));
        statusCb = opts.onStatusChange;
        return {
          context: {} as any,
          page: {} as any,
          info: {
            qrcodeKey: "qr_test_key",
            qrcodeUrl: "https://passport.bilibili.com/h5-app/passport/login/scan?navhide=1",
            qrImagePath: path.join(tmpDir, ".qr.png"),
            qrDataUrl: "data:image/png;base64,iVBORw0KGgo=",
            terminalQr: "[QR]",
            expiresAt: Date.now() + 180_000,
          },
          waitForScan: () =>
            new Promise((resolve) => {
              resolveScan = resolve;
            }),
          close: async () => {
            closeCalls += 1;
          },
        };
      },
      feedBrowser: async () => ({
        success: true,
        authenticated: true,
        source: "home",
        items: [],
      }),
    });

    const dummyRegistry = {
      register: () => ({ dispose: () => {} }),
      get: () => undefined,
      list: () => [],
    };
    const handle = world.start({
      router,
      inputBatcher: { push: () => {}, onBatch: () => ({ dispose: () => {} }) },
      registry: dummyRegistry as any,
    });

    try {
      // 1. Initial status is idle and unauthenticated
      const initStatus = await router.read<any>("/world/bilibili/auth/status");
      expect(initStatus.ok).toBe(true);
      expect(initStatus.authenticated).toBe(false);
      expect(initStatus.qr.state).toBe("idle");

      // 2. Start QR login -> returns base64 PNG dataUrl and locks profile against concurrent browse
      const started = await router.read<any>("/world/bilibili/auth/qr/start", { method: "POST" });
      expect(started.ok).toBe(true);
      expect(started.qr.active).toBe(true);
      expect(started.qr.state).toBe("not_scanned");
      expect(started.qr.qrDataUrl).toBe("data:image/png;base64,iVBORw0KGgo=");

      // Concurrent browser browse must politely back off instead of colliding on Chrome SingletonLock
      const lockedBrowse = await world.browseFeedViaBrowser({ maxItems: 3 });
      expect(lockedBrowse.success).toBe(false);
      expect(lockedBrowse.message).toContain("QR login");

      // Simulate scanned_waiting_confirm
      statusCb?.({ code: 86090, status: "scanned_waiting_confirm", message: "scanned" });
      const midStatus = await router.read<any>("/world/bilibili/auth/status");
      expect(midStatus.qr.state).toBe("scanned_waiting_confirm");

      // Complete scan -> must close browser context, persist auth summary, and NEVER leak SESSDATA/cookies
      resolveScan({
        success: true,
        uid: "10000001",
        uname: "DemoCreator",
        sessData: "SUPER_SECRET_SESSDATA",
        biliJct: "SUPER_SECRET_JCT",
        cookies: { SESSDATA: "SUPER_SECRET_SESSDATA", DedeUserID: "10000001" },
        cookieString: "SESSDATA=SUPER_SECRET_SESSDATA",
      });
      await new Promise((r) => setTimeout(r, 30));

      const doneStatus = await router.read<any>("/world/bilibili/auth/status");
      expect(doneStatus.authenticated).toBe(true);
      expect(doneStatus.uid).toBe("10000001");
      expect(doneStatus.uname).toBe("DemoCreator");
      expect(doneStatus.qr.state).toBe("success");
      expect(closeCalls).toBe(1);

      const serialized = JSON.stringify(doneStatus);
      expect(serialized).not.toContain("SUPER_SECRET_SESSDATA");
      expect(serialized).not.toContain("SUPER_SECRET_JCT");

      // Also verify /world/bilibili/status exposes authenticated & uname cleanly
      const worldStatus = await router.read<any>("/world/bilibili/status");
      expect(worldStatus.authenticated).toBe(true);
      expect(worldStatus.uname).toBe("DemoCreator");

      // 3. Logout resets auth status cleanly
      const loggedOut = await router.read<any>("/world/bilibili/auth/logout", { method: "POST" });
      expect(loggedOut.authenticated).toBe(false);
      expect(loggedOut.uid).toBeNull();
      expect(loggedOut.uname).toBeNull();

      // 4. Start & cancel closes Playwright session cleanly
      await router.read<any>("/world/bilibili/auth/qr/start", { method: "POST" });
      const cancelled = await router.read<any>("/world/bilibili/auth/qr/cancel", { method: "POST" });
      expect(cancelled.qr.active).toBe(false);
      expect(closeCalls).toBe(2);
    } finally {
      handle.dispose();
    }
  });

  it("honors custom options.cookiePath consistently across hydration, QR login, and logout", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ema-bili-cookie-path-"));
    tmpDirs.push(tmpDir);
    const customCookiePath = path.join(tmpDir, "nested", "custom-bili-cookies.json");
    const customStatePath = path.join(tmpDir, "nested", "custom-state.json");
    fs.mkdirSync(path.dirname(customCookiePath), { recursive: true });
    fs.writeFileSync(
      customCookiePath,
      JSON.stringify({
        uid: "777888",
        uname: "CustomPathUser",
        authMode: "browser_managed",
      }),
      "utf8",
    );

    let capturedCookieSavePath: string | undefined;
    const world = new BilibiliWorld({
      passive: true,
      dbPath: path.join(tmpDir, "bili.sqlite"),
      userDataDir: path.join(tmpDir, "bilibili-profile"),
      cookiePath: customCookiePath,
      storageStatePath: customStatePath,
      loginSessionFactory: async (opts) => {
        capturedCookieSavePath = opts.cookieSavePath;
        return {
          info: {
            qrDataUrl: "data:image/png;base64,iVBORw0KGgo=",
            expiresAt: Date.now() + 60_000,
          },
          waitForScan: async () => ({ success: false, message: "cancelled" }),
          close: async () => {},
        };
      },
    });

    try {
      const hydrated = world.getAuthStatus();
      expect(hydrated.authenticated).toBe(true);
      expect(hydrated.uid).toBe("777888");
      expect(hydrated.uname).toBe("CustomPathUser");

      await world.startQrLoginForWorkbench();
      expect(capturedCookieSavePath).toBe(customCookiePath);

      const afterLogout = await world.logoutWorkbenchAuth();
      expect(afterLogout.authenticated).toBe(false);
      expect(fs.existsSync(customCookiePath)).toBe(false);
    } finally {
      world.dispose();
    }
  });
});
