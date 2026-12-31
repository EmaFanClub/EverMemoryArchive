/** Setup edits the local TOML. Live probes and sends always use the running adapter. */
import fs from "node:fs";
import path from "node:path";
import { ensureEmaGlobalConfig, loadEmaGlobalConfig } from "@prism-shadow/ema-penguin/project.js";
import {
  resolveEffectiveWorldConfigPath, resolveWorldHubConnection, requestWorldHubEndpoint,
} from "@prism-shadow/ema-penguin/world-connection.js";
import { updateEmaWorldSection } from "@prism-shadow/ema-penguin/project-write.js";

import { qqBotConfig, resolveQQBotAppSecret } from "./config.js";

export function printQQBotCliUsage(): void {
  console.log(`EMA Official QQ Bot CLI (Headless / Remote-Server Friendly)

Commands:
  ema qqbot setup --app-id <id> (--app-secret <secret> | --app-secret-file <path>)
                  [--transport websocket|webhook|passive] [--sandbox] [--persona <id>] [--config <path>]
    Configure [world.qqbot] in EMA config.toml (bootstraps config.toml if absent).

  ema qqbot status [--config <path>] [--no-probe]
    Check the running World adapter and its gateway. --no-probe only inspects local configuration.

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

function getQQBotConfigOrThrow(configPath?: string) {
  const cfg = loadConfigForQQBot(configPath);
  return { configPath: cfg.configPath, qqbot: qqBotConfig(cfg) };
}

export async function runQQBotCli(
  subcommand: string | undefined,
  args: string[] = [],
): Promise<void> {
  if (!subcommand || subcommand === "--help" || subcommand === "-h" || subcommand === "help") {
    printQQBotCliUsage();
    return;
  }
  if (!["setup", "status", "send"].includes(subcommand)) {
    throw Error("Expected 'ema qqbot setup|status|send'. UseEma starts the QQ adapter.");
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
    else throw Error("Unknown QQ Bot option.");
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

    let live, probe, probeError;
    if (!noProbe && !secretError) {
      try {
        const conn = await resolveWorldHubConnection({ configPath });
        live = await requestWorldHubEndpoint(conn, "/world/qqbot/status");
        if (live.appId !== qqbot.appId) throw Error("Reload UseEma to apply the saved QQ Bot configuration.");
        probe = await requestWorldHubEndpoint(conn, "/world/qqbot/actions/probe", { method: "POST" });
        if (!probe.ok) probeError = probe.error || "QQ gateway probe failed";
      } catch (err) {
        probeError = err instanceof Error ? err.message : String(err);
      }
    }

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
          channelsCount: live?.channelsCount,
          gatewayState: live?.gatewayState,
          probed: !!probe,
          tokenOk: probe?.ok,
          gatewayUrl: probe?.gatewayUrl,
          observer: live?.observer && {
            configured: live.observer.configured,
            active: live.observer.active,
            pushEndpoint: live.observer.pushEndpoint,
            queryEndpoint: live.observer.queryEndpoint,
            cachedFacesCount: live.observer.cachedFacesCount,
            lastPushAt: live.observer.lastPushAt,
            warning: live.observer.warning,
          },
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
    if ((!userOpenId && !groupOpenId) || (userOpenId && groupOpenId)) {
      throw new Error("Provide exactly one of --user <openid> or --group <group_openid>.");
    }
    if (!message.trim()) {
      throw new Error("Missing --message <text>.");
    }

    const channelId = groupOpenId ? `qqbot:group:${groupOpenId}` : `qqbot:c2c:${userOpenId}`;
    const conn = await resolveWorldHubConnection({ configPath });
    const result = await requestWorldHubEndpoint(conn, "/world/qqbot/actions/message.post", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ channelId, message, proactive }),
    });
    console.log(JSON.stringify(result, null, 2));
  }
}

export default function command(args: string[]): Promise<void> {
  return runQQBotCli(args[1], args.slice(2));
}
