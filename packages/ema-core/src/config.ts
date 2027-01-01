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
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(asRecord(val))) {
    if (typeof v === "string" && v.trim()) {
      out[k] = v.trim();
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export const SAFE_SEGMENT_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;

export function assertSafeId(value: string, label: string): string {
  const trimmed = value.trim();
  if (!SAFE_SEGMENT_RE.test(trimmed)) {
    throw new Error(`Invalid ${label}: '${value}'`);
  }
  return trimmed;
}

export function sanitizeSingleLineText(value: string, fallback = ""): string {
  const cleaned = String(value ?? "")
    .replace(/[\s\u0000-\u001f\u007f\u0085]+/g, " ")
    .trim();
  return cleaned || fallback;
}

export function toErrorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function warnNonFatal(scope: string, err: unknown): void {
  if (process.env.EMA_DEBUG_NONFATAL === "1") {
    console.warn(`[use-ema:${scope}] ${toErrorMessage(err)}`);
  }
}
