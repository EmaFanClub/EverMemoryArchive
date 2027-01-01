import { SAFE_SEGMENT_RE } from "@prism-shadow/ema-core/config.js";
import { ActorReader, ActorStoreError } from "@prism-shadow/ema-transcript/reader.js";
import os from "node:os";
import path from "node:path";

export const DEFAULT_PENGUIN_PROJECT_ID = "default_project";
export const PENGUIN_SYSTEM_AGENT_ID = "system_agent";
export const EMA_APP_ID = "ema";

/**
 * Resolves the Penguin PRFC-0032 / PRFC-0034 / PRFC-0036 compliant plugin data folder
 * for EMA inside a Penguin data root:
 * `<dataRoot>/projects/<projectId>/agents/system_agent/app/data/ema`
 */
export function resolveEmaPluginDataDir(
  dataRoot: string = path.join(os.homedir(), ".penguin", "data"),
  projectId: string = DEFAULT_PENGUIN_PROJECT_ID,
): string {
  return path.join(
    path.resolve(dataRoot),
    "projects",
    projectId,
    "agents",
    PENGUIN_SYSTEM_AGENT_ID,
    "app",
    "data",
    EMA_APP_ID,
  );
}

export const DEFAULT_GLOBAL_CONFIG_PATH = path.join(
  resolveEmaPluginDataDir(),
  "config.toml",
);

export function toAgentId(personaId: string): string {
  return personaId.replace(/-/g, "_");
}

// a-b and a_b compete for one Penguin agent only within this installation.
export const actorQueueKey = (directory: string) => path.resolve(path.dirname(directory), toAgentId(path.basename(directory)));

export function getAgentStateDir(personaId: string, cfg: { appDataDir: string }): string {
  return path.join(cfg.appDataDir, "agents", toAgentId(personaId), "agent_state");
}

// Preferences and autonomous activity belong to a published creation, not to a reusable folder name.
export function publishedInstance(personasDir: string, id: string): string | undefined {
  if (!SAFE_SEGMENT_RE.test(id)) return;
  try { return new ActorReader(path.join(personasDir, id)).instance || undefined; }
  catch (err) {
    if (err instanceof ActorStoreError && err.code === "changed") return;
    throw err;
  }
}
