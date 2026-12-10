/**
 * @penguinharness/ema-world-qqbot - Headless / Remote-Server CLI (`runQQBotCli`)
 *
 * Designed for SSH / headless Linux servers with zero UI or browser requirement:
 * - `setup`:  writes `[world.qqbot]` into `config.toml` (supports `--app-secret-file` and 0600 perms)
 * - `status`: verifies OAuth2 token exchange & `/gateway` reachability, printing masked JSON
 * - `run`:    connects WebSocket Gateway (zero public domain) or starts Webhook HTTP server
 * - `send`:   sends a C2C or Group message reusing the 60m passive reply window (or `--proactive`)
 */

import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const MAX_WEBHOOK_BODY_BYTES = 1024 * 1024;
import {
  ensureEmaGlobalConfig,
  loadEmaGlobalConfig,
  resolveEffectiveWorldConfigPath,
  resolveQQBotAppSecret,
  SimpleEmaInputBatcher,
  SimpleEmaRouter,
  SqliteWorldStore,
  updateEmaWorldSection,
  type EmaCtx,
  type EmaWorldQQBotConfig,
} from "@prism-shadow/EverMemoryArchive/world-sdk";
import { createQQBotTokenManager } from "./auth.js";
import { createQQBotRestClient } from "./rest.js";
import { createQQBotWorld } from "./world.js";
import {
  QQBOT_OBSERVER_WAITING_NOTE,
  QQBOT_OFFICIAL_FACE_LIMIT_WARNING,
} from "./observer.js";

export function printQQBotCliUsage(): void {
  console.log(`EMA Official QQ Bot CLI (Headless / Remote-Server Friendly)

Commands:
  ema qqbot setup --app-id <id> (--app-secret <secret> | --app-secret-file <path>)
                  [--transport websocket|webhook|passive] [--sandbox] [--persona <id>] [--config <path>]
    Configure [world.qqbot] in EMA config.toml (bootstraps config.toml if absent).

  ema qqbot status [--config <path>] [--no-probe]
    Verify OAuth2 token exchange and official /gateway connectivity (appSecret is never printed).

  ema qqbot run [--config <path>] [--persona <id>] [--session <penguinSessionId>]
                [--webhook-host 127.0.0.1] [--webhook-port 18080]
    Run the official QQ Bot bridge in foreground (WebSocket Gateway by default; HTTP server if transport=webhook).

  ema qqbot send (--user <openid> | --group <group_openid>) --message <text>
                 [--proactive] [--config <path>]
    Send a message reusing the active 60-minute passive reply window (pass --proactive outside window).
`);
}

function loadConfigForQQBot(configPath?: string, bootstrap = false) {
  const effectivePath = resolveEffectiveWorldConfigPath({ configPath });
  return bootstrap
    ? ensureEmaGlobalConfig({ configPath: effectivePath })
    : loadEmaGlobalConfig(effectivePath);
}

function getQQBotConfigOrThrow(configPath?: string): {
  configPath: string;
  qqbot: EmaWorldQQBotConfig;
} {
  const cfg = loadConfigForQQBot(configPath, false);
  const qqbot = cfg.world.qqbot ?? {
    dbPath: path.join(cfg.world.dataDir, "qqbot-world.sqlite"),
    appId: "",
    transport: "websocket" as const,
    sandbox: false,
  };
  return { configPath: cfg.configPath, qqbot };
}

export async function runQQBotCli(
  subcommand: string | undefined,
  args: string[] = [],
): Promise<void> {
  if (!subcommand || subcommand === "--help" || subcommand === "-h" || subcommand === "help") {
    printQQBotCliUsage();
    return;
  }

  let configPath: string | undefined;
  let appId = "";
  let appSecret = "";
  let appSecretFile = "";
  let transport: "websocket" | "webhook" | "passive" | undefined;
  let sandbox: boolean | undefined;
  let defaultPersona = "";
  let noProbe = false;
  let userOpenId = "";
  let groupOpenId = "";
  let message = "";
  let proactive = false;
  let sessionId = "";
  let webhookHost = "127.0.0.1";
  let webhookPort = 18080;
  let observerToken = "";

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if ((a === "--config" || a === "-c") && i + 1 < args.length) configPath = args[++i];
    else if (a === "--app-id" && i + 1 < args.length) appId = args[++i].trim();
    else if (a === "--app-secret" && i + 1 < args.length) appSecret = args[++i].trim();
    else if (a === "--app-secret-file" && i + 1 < args.length) appSecretFile = path.resolve(args[++i]);
    else if (a === "--observer-token" && i + 1 < args.length) observerToken = args[++i].trim();
    else if (a === "--transport" && i + 1 < args.length) {
      const v = args[++i].trim();
      if (v !== "websocket" && v !== "webhook" && v !== "passive") {
        throw new Error(`Invalid --transport '${v}'. Expected websocket, webhook, or passive.`);
      }
      transport = v;
    } else if (a === "--sandbox") sandbox = true;
    else if (a === "--prod") sandbox = false;
    else if ((a === "--persona" || a === "--default-persona") && i + 1 < args.length)
      defaultPersona = args[++i].trim();
    else if (a === "--no-probe") noProbe = true;
    else if (a === "--user" && i + 1 < args.length) userOpenId = args[++i].trim();
    else if (a === "--group" && i + 1 < args.length) groupOpenId = args[++i].trim();
    else if ((a === "--message" || a === "-m") && i + 1 < args.length) message = args[++i];
    else if (a === "--proactive") proactive = true;
    else if (a === "--session" && i + 1 < args.length) sessionId = args[++i].trim();
    else if (a === "--webhook-host" && i + 1 < args.length) webhookHost = args[++i].trim();
    else if (a === "--webhook-port" && i + 1 < args.length) {
      const parsedPort = Number(args[++i]);
      if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
        throw new Error(`Invalid --webhook-port '${args[i]}'. Expected integer in 1..65535.`);
      }
      webhookPort = parsedPort;
    }
  }

  if (subcommand === "setup") {
    if (!appId) {
      throw new Error("Missing --app-id <id>. Example: ema qqbot setup --app-id 102000000 --app-secret-file ~/.config/qqbot.secret");
    }
    if (!appSecret && !appSecretFile) {
      throw new Error("Missing --app-secret <secret> or --app-secret-file <path>.");
    }
    if (appSecretFile && !fs.existsSync(appSecretFile)) {
      throw new Error(`Secret file not found: ${appSecretFile}`);
    }

    const cfg = loadConfigForQQBot(configPath, true);
    const next = updateEmaWorldSection(
      cfg.configPath,
      "qqbot",
      (prev) => {
        const updated: Record<string, unknown> = {
          ...prev,
          db_path: prev.db_path || path.join(cfg.world.dataDir, "qqbot-world.sqlite"),
          app_id: appId,
          transport: transport ?? prev.transport ?? "websocket",
          sandbox: sandbox ?? Boolean(prev.sandbox),
        };
        if (appSecretFile) {
          updated.app_secret_file = appSecretFile;
          delete updated.app_secret;
        } else if (appSecret) {
          updated.app_secret = appSecret;
          delete updated.app_secret_file;
        }
        if (defaultPersona) {
          updated.default_persona = defaultPersona;
        }
        if (observerToken) {
          updated.observer_token = observerToken;
        }
        return updated;
      },
      { chmod0600: Boolean(appSecret || observerToken) },
    );

    console.log(
      JSON.stringify(
        {
          ok: true,
          configPath: cfg.configPath,
          appId,
          secretMode: appSecretFile ? "file" : "inline",
          transport: next.transport,
          sandbox: next.sandbox,
          defaultPersona: next.default_persona || null,
        },
        null,
        2,
      ),
    );
    return;
  }

  if (subcommand === "status") {
    const { configPath: resolvedCfg, qqbot } = getQQBotConfigOrThrow(configPath);
    let secret = "";
    let secretError: string | undefined;
    try {
      secret = resolveQQBotAppSecret(qqbot);
    } catch (err) {
      secretError = err instanceof Error ? err.message : String(err);
    }

    let tokenOk = false;
    let gatewayUrl: string | null = null;
    let probeError: string | undefined;

    if (!noProbe && qqbot.appId && secret) {
      try {
        const auth = createQQBotTokenManager({ appId: qqbot.appId, appSecret: secret });
        const rest = createQQBotRestClient({ auth, sandbox: qqbot.sandbox });
        await auth.getAccessToken();
        tokenOk = true;
        gatewayUrl = await rest.getGatewayUrl();
      } catch (err) {
        probeError = err instanceof Error ? err.message : String(err);
      }
    }

    const store = SqliteWorldStore.open(qqbot.dbPath, "qqbot");
    let channelsCount = 0;
    let observerStats = { cachedFacesCount: 0, lastPushAt: null as number | null };
    try {
      channelsCount = store.listChannels().length;
      observerStats = store.getObserverStats();
    } finally {
      store.close();
    }

    const observerConfigured = Boolean(qqbot.observerToken);
    const observerActive = observerStats.lastPushAt !== null;
    const observerWarning = observerActive
      ? null
      : observerConfigured
        ? QQBOT_OBSERVER_WAITING_NOTE
        : QQBOT_OFFICIAL_FACE_LIMIT_WARNING;

    console.log(
      JSON.stringify(
        {
          configPath: resolvedCfg,
          configured: Boolean(qqbot.appId && secret),
          appId: qqbot.appId || null,
          hasSecret: Boolean(secret),
          secretSource: qqbot.appSecretFile ? "file" : qqbot.appSecret ? "inline" : "none",
          transport: qqbot.transport,
          sandbox: qqbot.sandbox,
          defaultPersona: qqbot.defaultPersona || null,
          dbPath: qqbot.dbPath,
          channelsCount,
          probed: !noProbe,
          tokenOk,
          gatewayUrl,
          observer: {
            configured: observerConfigured,
            active: observerActive,
            pushEndpoint: "/world/qqbot/observer/push",
            queryEndpoint: "/world/qqbot/observer/faces",
            cachedFacesCount: observerStats.cachedFacesCount,
            lastPushAt: observerStats.lastPushAt,
            warning: observerWarning,
          },
          warnings: observerWarning ? [observerWarning] : [],
          error: secretError || probeError || null,
        },
        null,
        2,
      ),
    );
    if (secretError || probeError) {
      process.exitCode = 1;
    }
    return;
  }

  if (subcommand === "send") {
    const { qqbot } = getQQBotConfigOrThrow(configPath);
    const secret = resolveQQBotAppSecret(qqbot);
    if (!qqbot.appId || !secret) {
      throw new Error("QQ Bot is not configured. Run `ema qqbot setup --app-id ... --app-secret-file ...` first.");
    }
    if ((!userOpenId && !groupOpenId) || (userOpenId && groupOpenId)) {
      throw new Error("Provide exactly one of --user <openid> or --group <group_openid>.");
    }
    if (!message.trim()) {
      throw new Error("Missing --message <text>.");
    }

    const channelId = groupOpenId ? `qqbot:group:${groupOpenId}` : `qqbot:c2c:${userOpenId}`;
    const store = SqliteWorldStore.open(qqbot.dbPath, "qqbot");
    try {
      const auth = createQQBotTokenManager({ appId: qqbot.appId, appSecret: secret });
      const rest = createQQBotRestClient({ auth, sandbox: qqbot.sandbox });
      const world = createQQBotWorld({
        config: { ...qqbot, transport: "passive" },
        store,
        auth,
        rest,
      });
      const res = await world.replyToChannel(channelId, message, { proactive });
      console.log(JSON.stringify({ ok: true, channelId, ...res }, null, 2));
    } finally {
      store.close();
    }
    return;
  }

  if (subcommand === "run") {
    const { configPath: resolvedCfg, qqbot } = getQQBotConfigOrThrow(configPath);
    const effectiveCfg: EmaWorldQQBotConfig = {
      ...qqbot,
      transport: transport ?? qqbot.transport,
      sandbox: sandbox ?? qqbot.sandbox,
      defaultPersona: defaultPersona || qqbot.defaultPersona,
    };
    const secret = resolveQQBotAppSecret(effectiveCfg);
    if (!effectiveCfg.appId || !secret) {
      throw new Error("QQ Bot is not configured. Run `ema qqbot setup --app-id ... --app-secret-file ...` first.");
    }

    const store = SqliteWorldStore.open(effectiveCfg.dbPath, "qqbot");
    const auth = createQQBotTokenManager({ appId: effectiveCfg.appId, appSecret: secret });
    const rest = createQQBotRestClient({ auth, sandbox: effectiveCfg.sandbox });
    const router = new SimpleEmaRouter();
    const batcher = new SimpleEmaInputBatcher({ debounceMs: 300, maxWaitMs: 1200 });

    const world = createQQBotWorld({
      config: effectiveCfg,
      store,
      auth,
      rest,
      onInbound: async (input) => {
        console.log(
          JSON.stringify({
            event: "inbound",
            channelId: input.partId,
            sender: input.sender.name,
            content: input.content,
            attachments: input.attachments?.length ?? 0,
            timestamp: input.timestamp,
          }),
        );
        if (sessionId) {
          try {
            const { stdout } = await execFileAsync(
              "penguin",
              [
                "run",
                "--session",
                sessionId,
                "-m",
                `[QQBot ${input.partId}] ${input.sender.name}: ${input.content}`,
                "--approve",
                "deny-all",
              ],
              {
                encoding: "utf8",
                env: process.env,
                maxBuffer: 4 * 1024 * 1024,
                timeout: 120_000,
              },
            );
            const reply = stdout.trim();
            if (reply) {
              // Bind the auto-reply strictly to its triggering message's passive reply window.
              await world.replyToChannel(input.partId, reply, { replyToMsgId: input.id });
            }
          } catch (err) {
            console.error(
              "[EMA QQBot] Session dispatch failed:",
              err instanceof Error ? err.message : String(err),
            );
          }
        }
      },
    });

    const ctx: EmaCtx = {
      router,
      inputBatcher: batcher,
      registry: { register: () => ({ dispose: () => {} }), get: () => undefined, list: () => [] },
    };
    const handle = world.start(ctx);

    let webhookServer: http.Server | null = null;
    if (effectiveCfg.transport === "webhook") {
      webhookServer = http.createServer(async (req, res) => {
        try {
          // Match exact request-target pathname without URL normalization or host interpolation
          // (supports IPv6 bind hosts like ::1 and rejects non-canonical paths like /world/qqbot/../qqbot/webhook).
          const rawTarget = req.url || "/";
          const qIdx = rawTarget.indexOf("?");
          const rawPath = qIdx >= 0 ? rawTarget.slice(0, qIdx) : rawTarget;
          if (rawPath !== "/world/qqbot/webhook") {
            res.statusCode = 404;
            res.setHeader("content-type", "application/json");
            res.end(JSON.stringify({ error: "Not found" }));
            return;
          }
          if (req.method !== "POST") {
            res.statusCode = 405;
            res.setHeader("content-type", "application/json");
            res.end(JSON.stringify({ error: "Method not allowed" }));
            return;
          }
          const chunks: Buffer[] = [];
          let totalBytes = 0;
          for await (const chunk of req) {
            const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
            totalBytes += buf.length;
            if (totalBytes > MAX_WEBHOOK_BODY_BYTES) {
              res.statusCode = 413;
              res.end("Payload Too Large");
              return;
            }
            chunks.push(buf);
          }
          const rawBytes = Buffer.concat(chunks);
          const headers = new Headers();
          for (const [k, v] of Object.entries(req.headers)) {
            if (typeof v === "string") headers.set(k, v);
            else if (Array.isArray(v)) headers.set(k, v.join(", "));
          }
          const response = await world.handleWebhookRequest(headers, rawBytes);
          res.statusCode = response.status;
          response.headers.forEach((v, k) => res.setHeader(k, v));
          res.end(Buffer.from(await response.arrayBuffer()));
        } catch (err) {
          res.statusCode = 500;
          res.end(err instanceof Error ? err.message : String(err));
        }
      });
      await new Promise<void>((resolve, reject) => {
        webhookServer!.once("error", reject);
        webhookServer!.listen(webhookPort, webhookHost, resolve);
      });
    }

    const formattedHost = webhookHost.includes(":") && !webhookHost.startsWith("[")
      ? `[${webhookHost}]`
      : webhookHost;
    console.log(
      JSON.stringify({
        event: "started",
        configPath: resolvedCfg,
        appId: effectiveCfg.appId,
        transport: effectiveCfg.transport,
        sandbox: effectiveCfg.sandbox,
        webhookUrl: webhookServer ? `http://${formattedHost}:${webhookPort}/world/qqbot/webhook` : null,
        session: sessionId || null,
      }),
    );

    const shutdown = () => {
      handle.dispose();
      webhookServer?.close();
      store.close();
      process.exit(0);
    };
    process.on("SIGINT", shutdown);
    process.on("SIGTERM", shutdown);
    return;
  }

  printQQBotCliUsage();
  process.exitCode = 1;
}
