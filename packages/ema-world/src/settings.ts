import path from "node:path";
import {
  type ConfigSource, type RouteKey, parseStringRecord, requireNonEmptyString, resolveConfigRelativePath,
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
    /** Per-World project policies, not connection credentials. */
    sections?: Readonly<Record<string, unknown>>;
    /** Resolved `db_path` overrides for any horizontally contributed `[world.<id>]` tables. */
    customDbPaths?: Record<string, string>;
    /** Explicit per-world companion bindings (`[world.bindings]`). */
    bindings?: Record<string, string>;
  };
}

// Contact-specific routing precedes the project default; callers can verify both.
export function worldBindingCandidates(cfg: WorldSettings, id: string, override?: string) {
  const bindings = cfg.world.bindings;
  const bound = bindings && Object.hasOwn(bindings, id) ? bindings[id] : undefined;
  return [override, bound].filter((value): value is string => typeof value === "string" && !!value.trim());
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

export function worldDbPath<C extends WorldSettings>(cfg: C, id: string) {
  const custom = cfg.world.customDbPaths;
  return custom && Object.hasOwn(custom, id) ? custom[id] : path.join(cfg.world.dataDir, id + "-world.sqlite");
}

export function parseWorldSettings(raw: unknown, sourcePath: string): WorldSettings["world"] {
  if (!raw || typeof raw !== "object") {
    throw new Error(`[EMA Config Panic] Missing [world] section in ${sourcePath}`);
  }
  const { data_dir, bindings: bound, ...sections } = raw as Record<string, unknown>;
  const dataDir = requireNonEmptyString(data_dir, "world.data_dir", sourcePath);
  const customDbPaths: Record<string, string> = Object.create(null);
  for (const [id, table] of Object.entries(sections)) {
    if (!table || typeof table !== "object" || Array.isArray(table) || !("db_path" in table)) continue;
    const file = table.db_path;
    if (typeof file === "string" && file.trim()) customDbPaths[id] = resolveConfigRelativePath(file, sourcePath);
  }
  const bindings = parseStringRecord(bound);
  return { dataDir, sections, customDbPaths, ...(bindings ? { bindings } : {}) };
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
