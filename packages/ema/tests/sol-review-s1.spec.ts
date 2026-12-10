import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { stringify as stringifyToml } from "smol-toml";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  EMA_ROUTER_MAX_BODY_BYTES,
  EmaMediaScratchpad,
  buildLinuxBwrapWhitelistArgs,
  buildMacosSeatbeltWhitelistProfile,
  buildWindowsWslBwrapWhitelistArgs,
  ensureSharedWorldServer,
  loadEmaAgentConfig,
  loadEmaGlobalConfig,
  resolveQQBotAppSecret,
} from "../src/index.js";

describe("Sol-Review Wave S1 Security Regressions (packages/ema)", () => {
  let tmpDir = "";
  let globalConfigPath = "";
  let appDataDir = "";

  beforeAll(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ema-s1-sec-"));
    appDataDir = path.join(tmpDir, "app-data");
    const worldsDir = path.join(tmpDir, "worlds");
    const agentStateDir = path.join(appDataDir, "agents", "sakana_kawaii", "agent_state");
    fs.mkdirSync(worldsDir, { recursive: true });
    fs.mkdirSync(agentStateDir, { recursive: true });

    globalConfigPath = path.join(tmpDir, "config.toml");
    fs.writeFileSync(
      globalConfigPath,
      stringifyToml({
        app_data_dir: appDataDir,
        personas_dir: path.join(tmpDir, "personas"),
        world: {
          host: "127.0.0.1",
          port: 17497,
          url: "http://127.0.0.1:17497",
          data_dir: worldsDir,
          web: { db_path: path.join(worldsDir, "web.sqlite"), initial_sessions: ["default"] },
          qq: {
            db_path: path.join(worldsDir, "qq.sqlite"),
            self_id: "1",
            gateway_url: "http://localhost:13000",
            groups: [],
            private_users: [],
          },
          bilibili: {
            db_path: path.join(worldsDir, "bili.sqlite"),
            rooms: [],
            video_targets: [],
            dm_targets: [],
          },
          channel: { db_path: path.join(worldsDir, "ch.sqlite"), channels: ["default"] },
          qqbot: { app_id: "1001", app_secret: "SUPER_SECRET_APP_KEY", observer_token: "OBS_SECRET" },
        },
        sandbox: {
          owner: "rei",
          allowed_bins: ["sh", "bash", "node"],
          ema_agents: ["sakana_kawaii"],
        },
      }),
      "utf8",
    );

    fs.writeFileSync(
      path.join(agentStateDir, "config.toml"),
      `[agent]\nid = "sakana_kawaii"\nname = "Sakana"\nowner = "rei"\n[world]\nurl = "http://127.0.0.1:17497"\n[world.web]\nchannel_id = "web:chatroom:default"\n[sandbox]\nowner_approved_bins = []\n`,
      "utf8",
    );
  });

  afterAll(() => {
    if (tmpDir && fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("P0-8: Linux bwrap unshares pid/ipc/uts/session and neither Linux nor macOS exposes global config.toml", () => {
    const globalCfg = loadEmaGlobalConfig(globalConfigPath);
    const agentCfg = loadEmaAgentConfig("sakana_kawaii", globalCfg.appDataDir);

    const linuxArgs = buildLinuxBwrapWhitelistArgs({
      workspaceRoot: "/home/rei/work/ws",
      scratchpadDir: "/home/rei/work/scratch",
      globalCfg,
      agentCfg,
      homeDir: "/home/rei",
      resolveHostBin: (b) => `/usr/bin/${b}`,
    });
    expect(linuxArgs).toContain("--unshare-pid");
    expect(linuxArgs).toContain("--unshare-ipc");
    expect(linuxArgs).toContain("--unshare-uts");
    expect(linuxArgs).toContain("--new-session");
    expect(linuxArgs).not.toContain(globalCfg.configPath);

    const macProfile = buildMacosSeatbeltWhitelistProfile({
      workspaceRoot: "/Users/rei/work/ws",
      scratchpadDir: "/Users/rei/work/scratch",
      globalCfg,
      agentCfg,
      homeDir: "/Users/rei",
      resolveHostBin: (b) => `/usr/bin/${b}`,
    });
    expect(macProfile).not.toContain(globalCfg.configPath);
  });

  it("P0-9: Windows WSL2 bwrap mounts --tmpfs /mnt BEFORE /mnt agentCfg mounts and avoids invalid --remount-ro /mnt/c/Users/*", () => {
    const globalCfg = loadEmaGlobalConfig(globalConfigPath);
    const winAgentCfg = {
      ...loadEmaAgentConfig("sakana_kawaii", globalCfg.appDataDir),
      configPath: "C:\\Users\\rei\\.penguin\\data\\agents\\sakana_kawaii\\agent_state\\config.toml",
    };

    const args = buildWindowsWslBwrapWhitelistArgs({
      workspaceRoot: "C:\\Users\\rei\\work\\ema",
      scratchpadDir: "C:\\Users\\rei\\.penguin\\scratch\\s1",
      distro: "penguin-sandbox",
      homeDir: "C:\\Users\\rei",
      globalCfg,
      agentCfg: winAgentCfg,
      resolveHostBin: (b) => `/usr/bin/${b}`,
    });

    const tmpfsMntIdx = args.findIndex((a, i) => a === "--tmpfs" && args[i + 1] === "/mnt");
    const agentBindIdx = args.indexOf(
      "/mnt/c/Users/rei/.penguin/data/agents/sakana_kawaii/agent_state/config.toml",
    );
    const remountMntIdx = args.findIndex((a, i) => a === "--remount-ro" && args[i + 1] === "/mnt");

    expect(tmpfsMntIdx).toBeGreaterThanOrEqual(0);
    expect(agentBindIdx).toBeGreaterThan(tmpfsMntIdx);
    expect(remountMntIdx).toBeGreaterThan(agentBindIdx);
    expect(args.join(" ")).not.toContain("--remount-ro /mnt/c/Users/rei");
    expect(args.join(" ")).toContain("--tmpfs /home");
    expect(args.join(" ")).toContain("--remount-ro /home");
  });

  it("P0-10: standalone world HTTP server rejects bodies exceeding EMA_ROUTER_MAX_BODY_BYTES with 413", async () => {
    const hub = await ensureSharedWorldServer({ configPath: globalConfigPath, extraWorlds: [] });
    try {
      const addr = hub.httpServer?.address();
      const port = typeof addr === "object" && addr ? addr.port : hub.port;

      const status = await new Promise<number>((resolve, reject) => {
        const req = http.request(
          {
            hostname: "127.0.0.1",
            port,
            path: "/world/channel/parts",
            method: "POST",
            headers: {
              "content-type": "application/json",
              "content-length": String(EMA_ROUTER_MAX_BODY_BYTES + 1024),
            },
          },
          (res) => {
            res.resume();
            resolve(res.statusCode ?? 0);
          },
        );
        req.on("error", () => {
          // Socket may be destroyed after 413 response; ignore ECONNRESET if response already received
        });
        req.write(Buffer.alloc(1024, 0x61));
        req.end();
        setTimeout(() => reject(new Error("timeout waiting for 413")), 5000).unref();
      });
      expect(status).toBe(413);
    } finally {
      hub.dispose();
    }
  });

  it("P0-11: EmaMediaScratchpad blocks localPath outside allowedLocalRoots, symlinks, and oversized files", async () => {
    const padDir = path.join(tmpDir, "scratchpad");
    const secretFile = path.join(tmpDir, "outside-secret.png");
    fs.writeFileSync(secretFile, Buffer.from("SECRET_HOST_BYTES"));

    const pad = new EmaMediaScratchpad({ dir: padDir, maxDownloadBytes: 64 });
    try {
      // 1. Outside allowedLocalRoots -> rejected
      await expect(
        pad.ingestAttachment({ kind: "image", localPath: secretFile, mimeType: "image/png" }),
      ).rejects.toThrow(/outside allowed media scratchpad roots/i);

      // 2. Symlink inside allowedLocalRoots pointing outside -> rejected
      const linkInside = path.join(padDir, "evil-link.png");
      fs.symlinkSync(secretFile, linkInside);
      await expect(
        pad.ingestAttachment({ kind: "image", localPath: linkInside, mimeType: "image/png" }),
      ).rejects.toThrow(/outside allowed|symlink/i);

      // 3. Symlink inside allowedLocalRoots pointing to regular file inside -> rejected via O_NOFOLLOW
      const regularInside = path.join(padDir, "ok.png");
      fs.writeFileSync(regularInside, Buffer.from("12345678"));
      const internalLink = path.join(padDir, "internal-link.png");
      fs.symlinkSync(regularInside, internalLink);
      await expect(
        pad.ingestAttachment({ kind: "image", localPath: internalLink, mimeType: "image/png" }),
      ).rejects.toThrow(/symlink/i);

      // 4. Oversized regular file inside allowedLocalRoots -> rejected
      const bigInside = path.join(padDir, "big.png");
      fs.writeFileSync(bigInside, Buffer.alloc(128, 0x42));
      await expect(
        pad.ingestAttachment({ kind: "image", localPath: bigInside, mimeType: "image/png" }),
      ).rejects.toThrow(/exceeds maximum allowed size/i);

      // 5. Valid small regular file inside allowedLocalRoots -> succeeds
      const entry = await pad.ingestAttachment(
        { kind: "image", localPath: regularInside, mimeType: "image/png" },
        { generatePreview: false },
      );
      expect(entry?.origBytes).toBe(8);
    } finally {
      pad.dispose();
    }
  });

  it("P0-5 core helper: resolveQQBotAppSecret blocks symlinks and oversized secret files", () => {
    const secretFile = path.join(tmpDir, "qq.secret");
    fs.writeFileSync(secretFile, "valid-secret-value\n", "utf8");
    expect(resolveQQBotAppSecret({ appSecretFile: secretFile })).toBe("valid-secret-value");

    const symSecret = path.join(tmpDir, "qq-link.secret");
    fs.symlinkSync(secretFile, symSecret);
    expect(() => resolveQQBotAppSecret({ appSecretFile: symSecret })).toThrow(/symlink/i);

    const bigSecret = path.join(tmpDir, "qq-big.secret");
    fs.writeFileSync(bigSecret, "x".repeat(5000), "utf8");
    expect(() => resolveQQBotAppSecret({ appSecretFile: bigSecret })).toThrow(/exceeds maximum/i);
  });
});
