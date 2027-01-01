import { CURRENT_MACHINE_ID, CURRENT_PROJECT_ID, LOCAL_API_BASE, machineApiBase, plugin as emaPlugin } from "./state.js";
import type { PersonaListItem } from "./types.js";
import type { RosterEntry } from "../workbenches/ema/ui/view.js";

type Machine = {
  machineId: string | null; alias: string; local: boolean; member?: boolean;
  installed: object | null; elsewhere?: object; connection: object | null; reconnect?: object;
};

type Roster = { people: RosterEntry[]; notice?: string; disconnected?: boolean };
const options: RequestInit = { mode: "same-origin", redirect: "error", cache: "no-store" };

// Both reads are local. An installed Penguin or a project-wide plugin setting is not
// evidence that any particular machine is a home for EMA.
async function companionHosts(project: string) {
  const init = { ...options, signal: AbortSignal.timeout(5000) };
  const [home, installed] = await Promise.all([
    fetch(`${LOCAL_API_BASE}/plugins/@penguinharness/ema-world-room/status`, {
      ...init, method: "POST", headers: { "x-ema-room": "2", "x-ema-project": project },
    }).then(res => res.ok ? res.json() as Promise<{ machineId: string | null }> : null).catch(() => null),
    fetch(`${LOCAL_API_BASE}/projects/${project}/plugins/installed`, init)
      .then(res => res.ok ? res.json() as Promise<{ plugins: { specifier: string; machines: string[] }[] }> : null)
      .catch(() => null),
  ]);
  const plugin = installed?.plugins?.find(p => p.specifier === "@penguinharness/use-ema");
  const ids = new Set(plugin?.machines);
  if (home?.machineId) ids.add(home.machineId);
  return ids;
}

async function readRoster({ machineId, alias, connection, reconnect }: Machine): Promise<Roster> {
  const label = (typeof alias === "string" && alias !== machineId && alias.trim()) || "远端";
  const unavailable = (reason: string): Roster => ({ people: [], notice: `${label}：${reason}` });
  if (!connection || reconnect || !machineId)
    return { ...unavailable(reconnect ? "等待重新连接" : "尚未连接"), disconnected: true };
  if (typeof machineId !== "string" || !/^[A-Za-z0-9_-]{16}$/.test(machineId))
    return unavailable("机器标识不可用");

  // Older servers also send card images. Give each response its own deadline, not the directory's.
  const signal = AbortSignal.timeout(15_000);
  try {
    const res = await fetch(machineApiBase(machineId) + emaPlugin + "/personas", { ...options, signal });
    if (res.status === 401 || res.status === 403) return { people: [], notice: "无权读取远端伙伴，请检查访问权限" };
    if (res.status === 404) return unavailable("无法访问 EMA，请确认已启用");
    if (!res.ok) return unavailable("伙伴列表读取失败");
    const data: { personas: PersonaListItem[] } = await res.json();
    const people = data.personas.flatMap(p => {
      if (typeof p?.id !== "string" || !/^[a-zA-Z0-9][\w-]{0,63}$/.test(p.id) || typeof p.name !== "string") return [];
      const name = (typeof p.displayName === "string" && p.displayName) || p.name || p.id;
      return [{ id: p.id, name, label: name, current: false, source: { machineId, label } }];
    });
    return people.length ? { people } : unavailable("未找到可用伙伴");
  } catch {
    return unavailable(signal.aborted ? "伙伴列表读取超时" : "伙伴列表读取失败");
  }
}

export async function remotePersonas(onReady?: (people: RosterEntry[]) => void): Promise<Roster> {
  if (CURRENT_MACHINE_ID || CURRENT_PROJECT_ID !== "default_project") return { people: [] };
  const peers = new Map<string, Machine>();
  try {
    const hosts = await companionHosts(CURRENT_PROJECT_ID);
    if (!hosts.size) return { people: [] };
    const res = await fetch(`${LOCAL_API_BASE}/projects/${CURRENT_PROJECT_ID}/machines`,
      { ...options, signal: AbortSignal.timeout(5000) });
    if ([401, 403, 404].includes(res.status)) return { people: [] };
    if (!res.ok) return { people: [], notice: "无法读取项目机器，请检查访问权限" };
    const data: { machines: Machine[] } = await res.json();
    // Like Penguin's App Center: installed is scoped to this Project; elsewhere is not.
    for (const m of data.machines) {
      if (!m?.machineId || !hosts.has(m.machineId) || m.local !== false || m.member === false || !m.installed || m.elsewhere) continue;
      if (!peers.has(m.machineId) || (m.connection && !m.reconnect)) peers.set(m.machineId, m);
    }
  } catch {
    return { people: [], notice: "项目机器列表读取失败" };
  }
  // A slow peer must not hold up conversations already available elsewhere.
  const people: RosterEntry[] = [];
  const results = await Promise.all(Array.from(peers.values(), async peer => {
    const result = await readRoster(peer);
    people.push(...result.people);
    if (peers.size > 1 && result.people.length) onReady?.([...people]);
    return result;
  }));
  const notices = results.flatMap(r => r.notice ? [r.notice] : []);
  return {
    people,
    notice: notices.length > 1 ? `有 ${notices.length} 台机器未能列出伙伴，请检查连接和 EMA 状态` : notices[0],
    disconnected: results.some(r => r.disconnected),
  };
}
