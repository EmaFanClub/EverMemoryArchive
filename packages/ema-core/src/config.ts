import path from "node:path";

/** One configuration snapshot, identified by the file it came from. */
export interface ConfigSource {
  configPath: string;
}

/** Exact route pinned by configuration, independent of any World implementation. */
export interface RouteKey {
  world: string;
  channelId: string;
  scope: string;
}

export function resolveConfigRelativePath(rawPath: string, configPath: string): string {
  const trimmed = rawPath.trim();
  if (trimmed === ":memory:" || path.isAbsolute(trimmed)) return trimmed;
  return path.resolve(path.dirname(path.resolve(configPath)), trimmed);
}

export function requireNonEmptyString(val: unknown, fieldName: string, sourcePath: string): string {
  if (typeof val !== "string" || !val.trim()) {
    throw new Error(
      `[EMA Config Panic] Missing or invalid required string field '${fieldName}' in ${sourcePath}`,
    );
  }
  return val.trim();
}

export function requireStringArray(val: unknown, fieldName: string, sourcePath: string): string[] {
  if (!Array.isArray(val) || val.some((item) => typeof item !== "string")) {
    throw new Error(
      `[EMA Config Panic] Missing or invalid string array field '${fieldName}' in ${sourcePath}`,
    );
  }
  return val.map((item) => item.trim());
}

export function parseStringRecord(val: unknown): Record<string, string> | undefined {
  if (!val || typeof val !== "object" || Array.isArray(val)) return undefined;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
    if (typeof v === "string" && v.trim()) {
      out[k] = v.trim();
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}
