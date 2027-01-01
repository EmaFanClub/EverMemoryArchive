import { createRequire } from "node:module";
import * as fs from "node:fs";
import * as path from "node:path";
import {
  ensureEmaGlobalConfig,
  type EmaGlobalConfig,
} from "@prism-shadow/ema-penguin/project.js";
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

// Per-call values, not part of the wire request or the public SDK.
export interface WorkbenchContext extends WorkbenchRequest {
  query: Record<string, string>;
  personasDir: string;
  globalCfg: EmaGlobalConfig;
  runtime: UseEmaRuntimeOptions;
  host?: WorkbenchHost;
  studio?: import("./services/studio-receipts.js").StudioScope;
  studioEdit?: import("./routes/studio-edits.js").ApplyStudioEdit;
  onMotion?: (motion: object) => void;
  getTtsSynthesizer?: () => import("@prism-shadow/ema-cognition/senses/index.js").EmaTtsSynthesizer | null;
}

type Operation = (ctx: WorkbenchContext) => WorkbenchResponse | Promise<WorkbenchResponse>;
export interface WorkbenchOperation {
  handle: Operation;
  access?: "admin" | "scope" | "project";
  edit?: boolean;
  json?: boolean;
  studioOnly?: boolean;
  motion?: boolean;
  maxBytes?: number;
}
export type WorkbenchRoutes = Record<string, Operation | WorkbenchOperation>;

export interface UseEmaRuntimeOptions {
  actors?: import("./services/actor-host.js").Actors;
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

export function jsonRes(body: unknown, status = 200, noStore = false): Response {
  return Response.json(body, { status, headers: noStore ? { "cache-control": "no-store" } : undefined });
}
