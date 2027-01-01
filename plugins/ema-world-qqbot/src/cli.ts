/** Connections are configured on the server. Offline mode reads project facts only. */
import { loadEmaGlobalConfig } from "@prism-shadow/ema-penguin/project.js";
import {
  resolveEffectiveWorldConfigPath, resolveWorldHubConnection, requestWorldHubEndpoint,
} from "@prism-shadow/ema-penguin/world-connection.js";
import { qqBotConfig } from "./config.js";

export function printQQBotCliUsage(): void {
  console.log(`EMA Official QQ Bot CLI (Headless / Remote-Server Friendly)

Configure the QQ Bot in Penguin Settings > Plugins, then reload the plugin.

Commands:
  ema qqbot status [--config <path>] [--no-probe]
    Check the running QQ Bot. --no-probe shows the local project binding without contacting Penguin or QQ.

  ema qqbot send (--user <openid> | --group <group_openid>) --message <text>
                 [--proactive] [--config <path>]
    Send a message reusing the active 60-minute passive reply window (pass --proactive outside window).
`);
}

export async function runQQBotCli(
  subcommand: string | undefined,
  args: string[] = [],
): Promise<void> {
  if (!subcommand || subcommand === "--help" || subcommand === "-h" || subcommand === "help") {
    printQQBotCliUsage();
    return;
  }
  if (subcommand !== "status" && subcommand !== "send") {
    throw Error("Expected 'ema qqbot status|send'. Configure QQ Bot in Penguin Settings > Plugins.");
  }

  let configPath: string | undefined;
  let noProbe = false;
  let userOpenId = "";
  let groupOpenId = "";
  let message = "";
  let proactive = false;

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if ((a === "--config" || a === "-c") && i + 1 < args.length) configPath = args[++i];
    else if (a === "--no-probe") noProbe = true;
    else if (a === "--user" && i + 1 < args.length) userOpenId = args[++i].trim();
    else if (a === "--group" && i + 1 < args.length) groupOpenId = args[++i].trim();
    else if ((a === "--message" || a === "-m") && i + 1 < args.length) message = args[++i];
    else if (a === "--proactive") proactive = true;
    else throw Error("Unknown QQ Bot option.");
  }

  if (subcommand === "status") {
    const cfg = loadEmaGlobalConfig(resolveEffectiveWorldConfigPath({ configPath }));
    const qqbot = qqBotConfig(cfg);
    let live, probe, probeError;
    if (!noProbe) {
      try {
        const conn = await resolveWorldHubConnection({ configPath });
        live = await requestWorldHubEndpoint(conn, "/world/qqbot/status");
        probe = await requestWorldHubEndpoint(conn, "/world/qqbot/actions/probe", { method: "POST" });
        if (!probe.ok) probeError = probe.error || "QQ gateway probe failed";
      } catch (err) {
        probeError = err instanceof Error ? err.message : String(err);
      }
    }

    console.log(
      JSON.stringify(
        {
          configPath: cfg.configPath,
          configured: live?.configured ?? null,
          appId: live?.appId || null,
          transport: live?.transport,
          sandbox: live?.sandbox,
          defaultPersona: (live ? live.defaultPersona : qqbot.defaultPersona) ?? null,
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
          error: probeError || null,
        },
        null,
        2,
      ),
    );
    if (probeError) {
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
