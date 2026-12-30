import { CURRENT_MACHINE_ID, CURRENT_PROJECT_ID, LOCAL_API_BASE, machineApiBase } from "./state.js";
import type { PersonaListItem } from "./types.js";

export type RemotePersonaSource = {
  machineId: string;
  alias: string;
  personas: Pick<PersonaListItem, "id" | "name">[];
};

type Machine = {
  machineId: string | null; alias: string; local: boolean; member?: boolean;
  installed: object | null; connection: object | null; reconnect?: object;
};

// Penguin authorizes the administrator and the Project membership. Do not probe or connect hosts.
async function connectedMachines(options: RequestInit) {
  const machines = new Map<string, string>();
  const res = await fetch(`${LOCAL_API_BASE}/projects/${CURRENT_PROJECT_ID}/machines`, options);
  if (!res.ok) return machines;
  const data: { machines: Machine[] } = await res.json();
  for (const m of data.machines) {
    if (m?.local !== false || m.member !== true || !m.installed || !m.connection || m.reconnect) continue;
    if (typeof m.machineId !== "string" || !/^[\w-]{16}$/.test(m.machineId)) continue;
    const alias = typeof m.alias === "string" ? m.alias.trim() : "";
    machines.set(m.machineId, alias && alias !== m.machineId ? alias : "远端");
  }
  return machines;
}

export async function remotePersonas(): Promise<RemotePersonaSource[]> {
  if (CURRENT_MACHINE_ID || CURRENT_PROJECT_ID !== "default_project") return [];
  const options: RequestInit = {
    mode: "same-origin", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(5000),
  };
  const machines = await connectedMachines(options).catch(() => null);
  if (!machines) return [];
  const results = await Promise.allSettled(Array.from(machines, async ([machineId, alias]) => {
    const res = await fetch(`${machineApiBase(machineId)}/plugins/@penguinharness/use-ema/personas`, options);
    if (!res.ok) return null;
    // Keep names only: the original cards, paths and images belong to the other Studio.
    const data: { personas: PersonaListItem[] } = await res.json();
    const personas = data.personas.flatMap(p =>
      typeof p?.id === "string" && /^[a-zA-Z0-9][\w-]{0,63}$/.test(p.id) && typeof p.name === "string"
        ? [{ id: p.id, name: (typeof p.displayName === "string" && p.displayName) || p.name || p.id }] : []);
    return personas.length ? { machineId, alias, personas } : null;
  }));
  return results.flatMap(r => r.status === "fulfilled" && r.value ? [r.value] : []);
}
