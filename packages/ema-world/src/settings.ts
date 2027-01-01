import path from "node:path";
import {
  type ConfigSource, type RouteKey, parseStringRecord, requireNonEmptyString, requireStringArray, resolveConfigRelativePath,
} from "@prism-shadow/ema-core/config.js";

const privateRoutes = { studio:"studio:chat", webui:"webui:chat", hd0:"hd0:room" } as const;
type Origin = keyof typeof privateRoutes;

export function isPrivateWorld(world: unknown): world is Origin {
  return typeof world === "string" && Object.hasOwn(privateRoutes, world);
}

/** Source of a local conversation, not the grant that owns its archive.
 * Studio records predate the distinction: never infer a room or a device. */
export function privateOrigin(world: unknown, channel: unknown): Origin | undefined {
  return isPrivateWorld(world) && privateRoutes[world] === channel ? world : undefined;
}

/** A pin names only its exact route. Other audiences need a qualified channel. */
export function audienceScope(world: string, channel: string, pin?: RouteKey): string | undefined {
  if (!world || !channel) return;
  if (isPrivateWorld(world)) return privateOrigin(world, channel) ? privateRoutes.studio : undefined;
  if (pin?.world === world && pin.channelId === channel)
    return pin.scope && pin.scope !== privateRoutes.studio ? pin.scope : undefined;
  return channel.startsWith(world + ":") && channel !== pin?.scope ? channel : undefined;
}

/** The World snapshot and its source for diagnostics, independent of the host. */
export interface WorldSettings extends ConfigSource {
  world: {
    dataDir: string;
    /** TOML snapshot. Installed Worlds own validation and defaults for their own table. */
    sections?: Readonly<Record<string, unknown>>;
    /** Resolved `db_path` overrides for any horizontally contributed `[world.<id>]` tables. */
    customDbPaths?: Record<string, string>;
    /** Explicit per-world companion bindings (`[world.bindings]`). */
    bindings?: Record<string, string>;
    /** Configured installations, including legacy per-companion entries. Not a live mount list. */
    installed?: string[];
  };
}

// Keep dispatch order and both explicit defaults so setup can detect conflicts.
export function worldBindingCandidates<C extends WorldSettings>(
  cfg: C, id: string, override?: string, client?: { local?(id: string): { settings?: { binding?(cfg: C): string | undefined } } | undefined },
) {
  const bindings = cfg.world.bindings;
  return [
    override,
    bindings && Object.hasOwn(bindings, id) ? bindings[id] : undefined,
    client?.local?.(id)?.settings?.binding?.(cfg),
  ].filter((value): value is string => typeof value === "string" && !!value.trim());
}

export function splitList(val: unknown): string[] {
  if (Array.isArray(val)) return val.map((x) => String(x).trim()).filter(Boolean);
  if (typeof val === "string") {
    return val
      .split(/[,，\n\s]+/)
      .map((x) => x.trim())
      .filter(Boolean);
  }
  return [];
}

/** Inspect only the selected World's settings, from the same bytes as its bindings. */
export function worldSection<C extends WorldSettings>(cfg: C, id: string): Readonly<Record<string, unknown>> {
  const sections = cfg.world.sections;
  const raw = sections && Object.hasOwn(sections, id) ? sections[id] : undefined;
  if (raw === undefined) return {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw))
    throw Error(`[EMA Config Panic] Invalid [world.${id}] in ${cfg.configPath}`);
  return raw as Record<string, unknown>;
}

export function worldStringList<C extends WorldSettings>(cfg: C, id: string, field: string, defaults: string[] = []) {
  const raw = worldSection(cfg, id)[field];
  return raw === undefined ? defaults : requireStringArray(raw, `world.${id}.${field}`, cfg.configPath);
}

export function worldDbPath<C extends WorldSettings>(cfg: C, id: string) {
  const custom = cfg.world.customDbPaths;
  return custom && Object.hasOwn(custom, id) ? custom[id] : path.join(cfg.world.dataDir, id + "-world.sqlite");
}

function installedWorlds(installed: unknown, legacy: unknown) {
  const ids = new Set(Array.isArray(installed) ? installed.map(String).filter(Boolean) : []);
  if (legacy && typeof legacy === "object") {
    for (const list of Object.values(legacy)) {
      if (!Array.isArray(list)) continue;
      for (const id of list) if (typeof id === "string" && id.trim()) ids.add(id.trim());
    }
  }
  return ids;
}

/** Merge into the locked document, not a snapshot taken before an asynchronous probe. */
export function setWorldInstalled(world: Record<string, unknown>, id: string, enabled: boolean) {
  const legacy = world.installed_by_persona;
  const ids = installedWorlds(world.installed, legacy);
  if (enabled) ids.add(id);
  else {
    ids.delete(id);
    if (legacy && typeof legacy === "object") {
      for (const [key, list] of Object.entries(legacy)) {
        if (Array.isArray(list)) (legacy as Record<string, unknown>)[key] = list.filter(x => typeof x !== "string" || x.trim() !== id);
      }
    }
  }
  world.installed = [...ids];
}

/** Resolve the [world] envelope only. Each installed World interprets its table. */
export function parseWorldSettings(raw: unknown, sourcePath: string): WorldSettings["world"] {
  if (!raw || typeof raw !== "object") {
    throw new Error(`[EMA Config Panic] Missing [world] section in ${sourcePath}`);
  }
  const { data_dir, bindings: bound, installed, installed_by_persona, ...sections } = raw as Record<string, unknown>;
  const dataDir = requireNonEmptyString(data_dir, "world.data_dir", sourcePath);
  const customDbPaths: Record<string, string> = Object.create(null);
  for (const [id, table] of Object.entries(sections)) {
    if (!table || typeof table !== "object" || Array.isArray(table) || !("db_path" in table)) continue;
    const file = table.db_path;
    if (typeof file === "string" && file.trim()) customDbPaths[id] = resolveConfigRelativePath(file, sourcePath);
  }
  const bindings = parseStringRecord(bound);
  return { dataDir, sections, customDbPaths, installed: [...installedWorlds(installed, installed_by_persona)], ...(bindings ? { bindings } : {}) };
}

export function parseAgentWorlds(raw: unknown, sourcePath: string): Record<string, { channelId: string }> {
  const worlds: Record<string, { channelId: string }> = Object.create(null);
  for (const [id, table] of Object.entries(raw ?? {})) {
    if (table && typeof table === "object" && "channel_id" in table) {
      worlds[id] = { channelId: requireNonEmptyString(table.channel_id, `world.${id}.channel_id`, sourcePath) };
    }
  }
  return worlds;
}

export function parseRouteKey(entry: Record<string, unknown>, personaId: string, sourcePath: string): RouteKey {
  const field = `activities.personas.${personaId}`;
  const world = requireNonEmptyString(entry.world, field + ".world", sourcePath);
  const channelId = requireNonEmptyString(entry.channel_id, field + ".channel_id", sourcePath);
  if (entry.scope !== undefined && typeof entry.scope !== "string") {
    throw new Error(`[EMA Config Panic] ${field}.scope must be a string in ${sourcePath}`);
  }
  return { world, channelId, scope: entry.scope?.trim() || channelId };
}
