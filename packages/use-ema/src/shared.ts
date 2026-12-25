import { createRequire } from "node:module";
import * as fs from "node:fs";
import * as path from "node:path";
import {
  ensureEmaGlobalConfig,
  type EmaGlobalConfig,
} from "@prism-shadow/EverMemoryArchive";
import type { WorldClient } from "./world-client.js";
import type { BuiltinPersonaEntry } from "./persona-contract.js";
import type { EmaWorldContribution } from "./world-contract.js";

export const USE_EMA_SERVICE = "@penguinharness/use-ema";
export const USE_EMA_VERSION: string = createRequire(import.meta.url)("../package.json").version;

export interface WorkbenchHost {
  listAgents?: () => Array<{ agentId: string }>;
  createSession?: (options?: { agentId?: string }) => Promise<{ sessionId: string }>;
  run?: (
    sessionId: string,
    inputs: Array<{ text: string }>,
  ) => Promise<{ sessionId: string; queued: boolean }>;
  sessionStatus?: (sessionId: string) => string;
  sessionTitle?: (sessionId: string) => null | string;
  sessionResult?: (
    sessionId: string,
  ) => Promise<{ status: "running" | "completed" | "failed"; text: string; error: null | string }>;
  subscribe?: (sessionId: string, listener: (record: unknown) => void) => () => void;
  getState?: () => unknown;
  setState?: (state: unknown) => Promise<void>;
  log?: (text: string) => void;
}

export interface WorkbenchRequest {
  method: string;
  path: string;
  query?: Record<string, string>;
  headers?: Record<string, string>;
  body?: unknown;
  bytes?: Uint8Array;
}

export interface WorkbenchResponse {
  status?: number;
  headers?: Record<string, string>;
  body?: unknown;
  bytes?: Uint8Array;
}

export interface UseEmaRuntimeOptions {
  life?: Pick<import("./services/life-host.js").LifeHost, "space" | "status">;
  /** Penguin server data root (e.g. Paths.root). */
  dataRoot?: string;
  /** Explicit path to global EMA config.toml. */
  configPath?: string;
  /** Explicit personas directory override. */
  personasDir?: string;
  /** Explicit Penguin project app data dir override. */
  appDataDir?: string;
  /** Built-in persona cards contributed via `UseEmaPlugin.personas`. */
  builtinPersonas?: readonly BuiltinPersonaEntry[];
  /** Horizontal world plugins contributed via `UseEmaPlugin.worlds`. */
  worldPlugins?: readonly EmaWorldContribution[];
  /** Parent routes and the port of the single owned World child. */
  worldClient?: WorldClient;
}

export const SAFE_SEGMENT_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;
export const EMA_WORLD_SKILL_NAME = "ema-world";

let personasDirOverride: string | null = null;
let dataRootOverride: string | null = null;

export function setPersonasDirOverride(dir: string | null): void {
  personasDirOverride = dir ? path.resolve(dir) : null;
}

export function setDataRootOverride(dir: string | null): void {
  dataRootOverride = dir ? path.resolve(dir) : null;
}

export function getDataRootOverride(): string | null {
  return dataRootOverride;
}

export function assertSafeId(value: string, label: string): string {
  const trimmed = value.trim();
  if (!SAFE_SEGMENT_RE.test(trimmed)) {
    throw new Error(`Invalid ${label}: '${value}'`);
  }
  return trimmed;
}

export function resolveEmaConfig(runtime?: UseEmaRuntimeOptions): EmaGlobalConfig {
  const cfg = ensureEmaGlobalConfig({
    dataRoot: runtime?.dataRoot ?? dataRootOverride ?? undefined,
    configPath: runtime?.configPath,
    appDataDir: runtime?.appDataDir,
    personasDir: runtime?.personasDir ?? personasDirOverride ?? undefined,
  });
  if (runtime?.personasDir || personasDirOverride) {
    const dir = path.resolve(runtime?.personasDir ?? personasDirOverride!);
    fs.mkdirSync(dir, { recursive: true });
    return { ...cfg, personasDir: dir };
  }
  return cfg;
}

export function getPersonasDir(runtime?: UseEmaRuntimeOptions): string {
  if (runtime?.personasDir) {
    const dir = path.resolve(runtime.personasDir);
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }
  if (personasDirOverride) {
    fs.mkdirSync(personasDirOverride, { recursive: true });
    return personasDirOverride;
  }
  return resolveEmaConfig(runtime).personasDir;
}

/** In dispatch order. Setup must see conflicting explicit defaults, not silently replace one. */
export function worldBindingCandidates(cfg: EmaGlobalConfig, world: string) {
  const bindings = cfg.world.bindings;
  return [
    bindings && Object.hasOwn(bindings, world) ? bindings[world] : undefined,
    world === "qqbot" ? cfg.world.qqbot?.defaultPersona : undefined,
  ];
}

export function toAgentId(personaId: string): string {
  return personaId.replace(/-/g, "_");
}

export function getAgentStateDir(personaId: string, cfg: EmaGlobalConfig): string {
  return path.join(cfg.appDataDir, "agents", toAgentId(personaId), "agent_state");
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
