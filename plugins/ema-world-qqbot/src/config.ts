/** QQ's view of the shared TOML snapshot. No gateway, session or database is opened here. */
import fs from "node:fs";
import { pinnedGroup, routePin } from "./pin.mjs";
import path from "node:path";
import { MAX_OBSERVER_CONTEXT_MESSAGES } from "@prism-shadow/ema-cognition/input-xml.js";
import { parseStringRecord, resolveConfigRelativePath } from "@prism-shadow/ema-core/config.js";
import { readRegularFileBounded } from "@prism-shadow/ema-cognition/safe-file-read.js";
import { worldDbPath, worldSection, type WorldSettings } from "@prism-shadow/ema-world/settings.js";
import type { EmaActivitiesConfig } from "@prism-shadow/ema-penguin/activities.js";
import type { SharedRoute } from "@prism-shadow/ema-world/contact.js";

export type QQSettings = WorldSettings & { activities?: EmaActivitiesConfig };

export interface EmaWorldQQBotConfig {
  dbPath: string;
  appId: string;
  appSecret?: string;
  appSecretFile?: string;
  transport: "websocket" | "webhook" | "passive";
  sandbox: boolean;
  defaultPersona?: string;
  personaByOpenId?: Record<string, string>;
  aliases?: Record<string, string>;
  /** Optional local per-app limit on proactive message bubbles per UTC day. Zero disables active sends. */
  proactiveDailyLimit?: number;
  /** Optional Bearer / X-Signature / access_token protecting observer push & WS endpoints. */
  observerToken?: string;
  /** Optional Forward OneBot 11 Universal WebSocket URL (e.g. `ws://127.0.0.1:13001/`). */
  observerWsUrl?: string;
  /** Optional QQ group IDs observed by SnowLuma/OneBot for active `get_group_msg_history` WS lookup. */
  observerGroups?: string[];
  /** Optional explicit map from official `group_openid` (or `qqbot:group:<openid>`) to OneBot numeric `group_id`. */
  observerGroupMap?: Record<string, string>;
  /** Bot's sender ID in OneBot, distinct from the observing account and official app ID. */
  observerBotUserId?: string;
  /** Verified human bindings: official member openid -> OneBot user ID. Never infer from names. */
  observerUserMap?: Record<string, string>;
  /** Max preceding observed group messages attached when @mentioned (0..15, default 6; 0 disables). */
  observerContextMessages?: number;
}

export function parseQQBotChannelId(
  channelId: string,
): { scope: "c2c" | "group"; openId: string } | null {
  for (const scope of ["c2c", "group"] as const) {
    const prefix = `qqbot:${scope}:`;
    if (channelId.startsWith(prefix)) {
      const openId = channelId.slice(prefix.length).trim();
      return openId ? { scope, openId } : null;
    }
  }
  return null;
}

/** The QQ adapter and the host must agree on the override before applying a default. */
export function qqChannelPersona(
  map: Readonly<Record<string, string>> | undefined,
  channelId: string,
): string | undefined {
  if (!map) return undefined;
  if (Object.hasOwn(map, channelId) && map[channelId]) return map[channelId];
  const openId = parseQQBotChannelId(channelId)?.openId;
  return openId && Object.hasOwn(map, openId) ? map[openId] : undefined;
}

const MAX_APP_SECRET_FILE_BYTES = 4096;

export function resolveQQBotAppSecret(
  cfg: Pick<EmaWorldQQBotConfig, "appSecret" | "appSecretFile">,
): string {
  if (cfg.appSecretFile) {
    const resolved = path.resolve(cfg.appSecretFile);
    if (!fs.existsSync(resolved)) {
      throw new Error(`[EMA Config Panic] qqbot.app_secret_file not found: ${resolved}`);
    }
    return readRegularFileBounded(resolved, MAX_APP_SECRET_FILE_BYTES, "qqbot.app_secret_file")
      .toString("utf8")
      .trim();
  }
  return (cfg.appSecret || "").trim();
}

export function qqBotConfig(cfg: QQSettings, dbPath = worldDbPath(cfg, "qqbot")): EmaWorldQQBotConfig {
  const obj = worldSection(cfg, "qqbot"), sourcePath = cfg.configPath;
  for (const [personaId, pin] of Object.entries(cfg.activities?.personas ?? {})) {
    if (pin.world === "qqbot" && !parseQQBotChannelId(pin.channelId)) {
      throw new Error(
        `[EMA Config Panic] activities.personas.${personaId}.channel_id for world='qqbot' must start with 'qqbot:c2c:' or 'qqbot:group:' (got '${pin.channelId}') in ${sourcePath}`,
      );
    }
  }
  const observerBotUserId = obj.observer_bot_user_id;
  if (observerBotUserId !== undefined &&
      (typeof observerBotUserId !== "string" || !/^\d{1,64}$/.test(observerBotUserId.trim()))) {
    throw new Error(`[EMA Config Panic] Invalid world.qqbot.observer_bot_user_id in ${sourcePath}`);
  }
  const userMap = obj.observer_user_map;
  let observerUserMap: Record<string, string> | undefined;
  if (userMap !== undefined) {
    const entries = userMap && typeof userMap === "object" && !Array.isArray(userMap)
      ? Object.entries(userMap) : [];
    if (!entries.length || entries.some(([id, uid]) => !/^[A-Za-z0-9_-]{1,128}$/.test(id) ||
        typeof uid !== "string" || !/^\d{1,64}$/.test(uid) || uid === String(observerBotUserId ?? "").trim()) ||
        new Set(entries.map(([, uid]) => uid)).size !== entries.length) {
      throw new Error('[EMA Config Panic] Invalid world.qqbot.observer_user_map in ' + sourcePath);
    }
    observerUserMap = Object.fromEntries(entries);
  }
  const limit = obj.proactive_daily_limit;
  if (limit !== undefined && (typeof limit !== "number" || !Number.isSafeInteger(limit) || limit < 0)) {
    throw new Error(`[EMA Config Panic] Invalid world.qqbot.proactive_daily_limit in ${sourcePath}`);
  }
  const rawTransport = typeof obj.transport === "string" ? obj.transport.trim() : "websocket";
  if (rawTransport !== "websocket" && rawTransport !== "webhook" && rawTransport !== "passive") {
    throw new Error(
      `[EMA Config Panic] Invalid world.qqbot.transport '${rawTransport}' in ${sourcePath} (expected websocket | webhook | passive)`,
    );
  }
  return {
    dbPath,
    appId: typeof obj.app_id === "string" ? obj.app_id.trim() : "",
    appSecret:
      typeof obj.app_secret === "string" && obj.app_secret.trim()
        ? obj.app_secret.trim()
        : undefined,
    appSecretFile:
      typeof obj.app_secret_file === "string" && obj.app_secret_file.trim()
        ? resolveConfigRelativePath(obj.app_secret_file, sourcePath)
        : undefined,
    transport: rawTransport,
    sandbox: Boolean(obj.sandbox),
    defaultPersona:
      typeof obj.default_persona === "string" && obj.default_persona.trim()
        ? obj.default_persona.trim()
        : undefined,
    personaByOpenId: parseStringRecord(obj.persona_by_openid),
    aliases: parseStringRecord(obj.aliases),
    ...(limit !== undefined ? { proactiveDailyLimit: limit } : {}),
    observerToken:
      typeof obj.observer_token === "string" && obj.observer_token.trim()
        ? obj.observer_token.trim()
        : undefined,
    observerWsUrl:
      typeof obj.observer_ws_url === "string" && obj.observer_ws_url.trim()
        ? obj.observer_ws_url.trim()
        : undefined,
    observerGroups: Array.isArray(obj.observer_groups)
      ? obj.observer_groups.map((g) => String(g ?? "").trim()).filter(Boolean)
      : undefined,
    observerGroupMap: parseStringRecord(obj.observer_group_map),
    ...(observerUserMap ? { observerUserMap } : {}),
    ...(observerBotUserId ? { observerBotUserId: observerBotUserId.trim() } : {}),
    observerContextMessages:
      obj.observer_context_messages === undefined
        ? undefined
        : typeof obj.observer_context_messages === "number" &&
            Number.isInteger(obj.observer_context_messages) &&
            obj.observer_context_messages >= 0 &&
            obj.observer_context_messages <= MAX_OBSERVER_CONTEXT_MESSAGES
          ? obj.observer_context_messages
          : (() => {
              throw new Error(
                `[EMA Config Panic] Invalid world.qqbot.observer_context_messages in ${sourcePath} (expected integer 0..${MAX_OBSERVER_CONTEXT_MESSAGES})`,
              );
            })(),
  };
}

export function qqDefaultPersona(cfg: QQSettings, qq = qqBotConfig(cfg)) {
  return cfg.world.bindings?.qqbot?.trim() || qq.defaultPersona;
}

// Called inside the host's locked update, together with [world.bindings].
export function setQQDefaultPersona(world: Record<string, unknown>, target: string | null) {
  const table: Record<string, unknown> = world.qqbot && typeof world.qqbot === "object" ? { ...world.qqbot } : {};
  if (target) table.default_persona = target;
  else delete table.default_persona;
  world.qqbot = table;
}

/** The official and observer IDs must identify one peer on one pinned route. */
export function contactFor(world: string, channel: string, persona: string, config?: QQSettings):
    (SharedRoute & { device: { account: string; pin: string } }) | undefined {
  if (world !== "qqbot" || !config) return;
  const target = config.activities?.personas?.[persona];
  if (target?.channelId !== channel) return;
  const pin = pinnedGroup(persona, config.world.bindings?.[world], target.world, channel,
    target.allowRouteDrift, worldSection(config, world));
  if (!pin) return;
  const {appId, group} = pin;
  const q = qqBotConfig(config);
  const people = Object.entries(q.observerUserMap ?? {}).filter(([, id]) => String(id) !== String(q.observerBotUserId));
  if (people.length !== 1) return;
  const [official, observer] = people[0]!;
  if (!official || !observer || official.startsWith("obs:") || official.startsWith("bot:")) return;
  return { world, channel, account: JSON.stringify([appId, group]), people: [official, "obs:" + observer],
    device: { account: appId, pin: routePin(persona, appId, channel, group) } };
}
