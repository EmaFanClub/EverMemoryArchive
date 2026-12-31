import { loadEmaGlobalConfig, updateEmaWorldConfig, type EmaGlobalConfig } from "@prism-shadow/EverMemoryArchive";
import type { WorldClient } from "../world-client.js";

// Keep dispatch order and both explicit defaults so setup can detect conflicts.
export function worldBindingCandidates(cfg: EmaGlobalConfig, id: string, override?: string) {
  const bindings = cfg.world.bindings;
  return [
    override,
    bindings && Object.hasOwn(bindings, id) ? bindings[id] : undefined,
    id === "qqbot" ? cfg.world.qqbot?.defaultPersona : undefined,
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
  const stored = worldBindingCandidates(cfg, id);
  const saved = stored[0] ?? null;
  const world = client?.mounted.get(id) === mount ? mount : undefined;
  return { id, world, facts, saved, consistent: stored.every(x => x === saved) };
}

export async function bindWorld(configPath: string, client: WorldClient | undefined, id: string, target: string | null) {
  function setDefault(table: unknown, key: string) {
    const next: Record<string, unknown> = table && typeof table === "object" ? { ...table } : {};
    if (target) next[key] = target;
    else delete next[key];
    return next;
  }
  updateEmaWorldConfig(configPath, world => {
    world.bindings = setDefault(world.bindings, id);
    if (id === "qqbot") world.qqbot = setDefault(world.qqbot, "default_persona");
  });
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
