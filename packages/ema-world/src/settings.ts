import path from "node:path";

export interface RouteKey {
  world: string;
  channelId: string;
  scope: string;
}

/** The World snapshot and its source for diagnostics, independent of the host. */
export interface WorldSettings {
  configPath: string;
  world: {
    dataDir: string;
    /** TOML snapshot. Installed Worlds own validation and defaults for their own table. */
    sections?: Readonly<Record<string, unknown>>;
    /** Resolved `db_path` overrides for any horizontally contributed `[world.<id>]` tables. */
    customDbPaths?: Record<string, string>;
    /** Explicit per-world companion bindings (`[world.bindings]`). */
    bindings?: Record<string, string>;
  };
}

export function requireStringArray(val: unknown, fieldName: string, sourcePath: string): string[] {
  if (!Array.isArray(val) || val.some((item) => typeof item !== "string")) {
    throw new Error(
      `[EMA Config Panic] Missing or invalid string array field '${fieldName}' in ${sourcePath}`,
    );
  }
  return val.map((item) => item.trim());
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
