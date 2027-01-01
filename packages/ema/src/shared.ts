import * as path from "node:path";
import type { EmaGlobalConfig } from "@prism-shadow/ema-penguin/project.js";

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
    .replace(/[\r\n\u0000-\u001f\u007f\u0085\u2028\u2029]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned || fallback;
}

export function toAgentId(personaId: string): string {
  return personaId.replace(/-/g, "_");
}

// a-b and a_b compete for one Penguin agent only within this installation.
export const actorQueueKey = (directory: string) => path.resolve(path.dirname(directory), toAgentId(path.basename(directory)));

export function getAgentStateDir(personaId: string, cfg: EmaGlobalConfig): string {
  return path.join(cfg.appDataDir, "agents", toAgentId(personaId), "agent_state");
}

export function toErrorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export function getErrorCode(err: unknown): string | undefined {
  if (err && typeof err === "object" && "code" in err) {
    const code = (err as { code?: unknown }).code;
    return typeof code === "string" ? code : undefined;
  }
  return undefined;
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
