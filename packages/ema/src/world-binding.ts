import { loadEmaGlobalConfig, type EmaGlobalConfig } from "@prism-shadow/ema-penguin/project.js";
import { updateEmaWorldConfig } from "@prism-shadow/ema-penguin/project-write.js";
import type { WorldClient } from "./world/world-client.js";

// Keep dispatch order and both explicit defaults so setup can detect conflicts.
export function worldBindingCandidates(cfg: EmaGlobalConfig, id: string, override?: string, client?: Pick<WorldClient, "local">) {
  const bindings = cfg.world.bindings;
  return [
    override,
    bindings && Object.hasOwn(bindings, id) ? bindings[id] : undefined,
    client?.local?.(id)?.settings?.binding?.(cfg),
  ].filter((value): value is string => typeof value === "string" && !!value.trim());
}

// Inventory can share a snapshot. After a write, reread the file after IPC.
export async function inspectWorld(config: EmaGlobalConfig | string, client: WorldClient | undefined, id: string) {
  const mount = client?.mounted.get(id);
  let facts;
  if (client && mount) {
    try { facts = await client.inspect(id); }
    catch { facts = null; }
  }
  const cfg = typeof config === "string" ? loadEmaGlobalConfig(config) : config;
  const stored = worldBindingCandidates(cfg, id, undefined, client);
  const saved = stored[0] ?? null;
  const world = client?.mounted.get(id) === mount ? mount : undefined;
  return { id, world, facts, saved, consistent: stored.every(x => x === saved) };
}

export function setWorldBinding(world: Record<string, unknown>, id: string, target: string | null, client?: Pick<WorldClient, "local">) {
  const bindings: Record<string, unknown> = world.bindings && typeof world.bindings === "object" ? { ...world.bindings } : {};
  if (target) bindings[id] = target;
  else delete bindings[id];
  world.bindings = bindings;
  client?.local?.(id)?.settings?.setBinding?.(world, target);
}

export async function bindWorld(configPath: string, client: WorldClient | undefined, id: string, target: string | null) {
  updateEmaWorldConfig(configPath, world => setWorldBinding(world, id, target, client));
  if (client?.mounted.get(id)?.binding) {
    try { await client.bind(id, target); }
    catch { /* The write committed. Inspect the World rather than retrying the setter. */ }
  }
  const after = await inspectWorld(configPath, client, id);
  const saved = after.consistent && after.saved === target;
  const applied = saved && !!after.world && after.facts?.configured === true &&
    after.facts.connection === "ready" && after.facts.defaultBinding?.personaId === target;
  return { after, saved, applied };
}
