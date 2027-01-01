import type { AppState } from "./types.js";

export const state: AppState & { desk?: Desk | null } = {
  step: "teacher",
  personas: [],
  personasLoaded: false,
  personaCards: [],
  currentId: "",
  persona: null,
  chat: null,
  chatSending: false,
  showOsByDefault: false,
  osToggleIds: new Set<string>(),
  pendingCreateAvatarDataUrl: null,
  budget: null,
  budgetMode: "allowance",
};

export function editing(id?: string) {
  const card = document.getElementById("studio-editor");
  return !!card && !card.hidden && (!id || card.contains(document.getElementById(id)));
}

export function inspecting(id?: string) {
  const dialog = document.querySelector<HTMLDialogElement>("#studio-inspector");
  return !!dialog?.open && (!id || dialog.contains(document.getElementById(id)));
}

export function resolveCurrentProjectId(): string {
  const pathname = window.location.pathname || "";
  const m = pathname.match(/\/(?:projects|app)\/([^/]+)/);
  return m && m[1] ? decodeURIComponent(m[1]) : "default_project";
}

// Editor and Teacher APIs always belong to the workbench that served this page.
const pathname = window.location.pathname;
const mount = pathname.indexOf("/projects/");
const apiBase = mount > 0 ? pathname.slice(0, mount).replace(/\/$/, "") : "/api";
const machine = /\/server\/([^/]+)\/api$/.exec(apiBase);
export const CURRENT_PROJECT_ID = resolveCurrentProjectId();
export const plugin = "/plugins/@penguinharness/use-ema";
export const PLUGIN_API_PREFIX = apiBase + plugin;
export const CURRENT_MACHINE_ID = machine ? decodeURIComponent(machine[1]) : undefined;
export const LOCAL_API_BASE = machine ? apiBase.slice(0, machine.index) + "/api" : apiBase;

export function machineApiBase(machineId: string): string {
  return LOCAL_API_BASE.slice(0, -4) + "/server/" + encodeURIComponent(machineId) + "/api";
}

export type RemotePartner = Readonly<{ machineId: string; alias: string; name: string }>;
export type Desk = ReturnType<typeof chatDesk>;

export function chatKey(id: string, machineId = CURRENT_MACHINE_ID): string {
  return JSON.stringify([machineId, CURRENT_PROJECT_ID, id]);
}

// The roster supplies the machine; neither a draft nor a restored key can supply a URL.
export function chatDesk(id: string, remote?: RemotePartner) {
  const machineId = remote?.machineId ?? CURRENT_MACHINE_ID;
  const project = CURRENT_PROJECT_ID;
  const key = chatKey(id, machineId);
  const name = remote?.name || state.persona?.profile?.displayName || id;
  const chatUrl = personaUrl(id, "/messages", machineId ? machineApiBase(machineId) + plugin : undefined);
  return Object.freeze({ key, machineId, project, id, name, alias: remote?.alias, chatUrl });
}

export function currentDesk(): Desk | undefined {
  return state.step === "use" ? state.desk ?? undefined : undefined;
}

export function apiUrl(subPath: string): string {
  return PLUGIN_API_PREFIX + "/" + subPath.replace(/^\/+/, "");
}

export function personaUrl(id: string, suffix = "", base = PLUGIN_API_PREFIX): string {
  return base + "/personas/" + encodeURIComponent(id) + suffix;
}

export async function localRoomWorkbench(project: string): Promise<string | undefined> {
  try {
    const res = await fetch(`${LOCAL_API_BASE}/projects/${encodeURIComponent(project)}/app-center`);
    if (!res.ok) return;
    // Resolve the installed plugin's owner from Penguin's catalog, not a guessed Agent ID.
    const { shortcuts }: { shortcuts: Record<string, unknown>[] } = await res.json();
    for (const app of shortcuts) {
      if (app.workbenchId === "room" && app.tab === "ema-world-room" && app.plugin === "ema-world-room" &&
          app.packageName === "ema-world-room-workbench" && app.build === "ready" &&
          typeof app.agentId === "string" && /^[a-zA-Z0-9_-]+$/.test(app.agentId)) return app.agentId + "/room";
    }
  } catch { /* The caller keeps the current conversation open if the directory is unavailable. */ }
}

// Only Penguin changes the shell location. Never retarget this frame's API.
function navigatePenguin(to: "/machines" | `/apps?${string}`): void {
  if (window.parent === window) return showError("请在 Penguin 应用中心打开此功能。");
  window.parent.postMessage({ type: "penguin:navigate", to }, location.origin);
}

export function openMachines() {
  navigatePenguin("/machines");
}

export function navigateWorkbench(app: string, at: string): void {
  navigatePenguin(`/apps?${new URLSearchParams({ app, at })}`);
}

export function toErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

let toastTimer: ReturnType<typeof setTimeout> | null = null;

export function showToast(msg: string): void {
  const el = document.getElementById("toast");
  if (!el) return;
  el.textContent = msg;
  el.classList.remove("toast-error");
  el.classList.add("show");
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 3200);
}

export function showError(msg: string): void {
  const el = document.getElementById("toast");
  if (!el) return;
  if (!msg || !msg.trim()) {
    if (toastTimer) {
      clearTimeout(toastTimer);
      toastTimer = null;
    }
    el.classList.remove("show");
    el.classList.remove("toast-error");
    return;
  }
  el.textContent = msg;
  el.classList.add("toast-error");
  el.classList.add("show");
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.classList.remove("show");
    el.classList.remove("toast-error");
  }, 4200);
}

export function escapeHtml(str: unknown): string {
  if (str == null) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function byId<T extends HTMLElement = HTMLElement>(id: string): T | null {
  return document.getElementById(id) as T | null;
}

export function inputById(id: string): HTMLInputElement | null {
  return document.getElementById(id) as HTMLInputElement | null;
}

export function selectById(id: string): HTMLSelectElement | null {
  return document.getElementById(id) as HTMLSelectElement | null;
}

export function textAreaById(id: string): HTMLTextAreaElement | null {
  return document.getElementById(id) as HTMLTextAreaElement | null;
}

export function buttonById(id: string): HTMLButtonElement | null {
  return document.getElementById(id) as HTMLButtonElement | null;
}

export function imgById(id: string): HTMLImageElement | null {
  return document.getElementById(id) as HTMLImageElement | null;
}

export function canvasById(id: string): HTMLCanvasElement | null {
  return document.getElementById(id) as HTMLCanvasElement | null;
}

export function fmtUsd(val: unknown): string {
  const n = Number(val || 0);
  return `$${n.toFixed(n < 0.1 && n > 0 ? 4 : 2)}`;
}

export function fmtClock(ms: unknown): string {
  if (!ms) return "—";
  const d = new Date(Number(ms));
  if (Number.isNaN(d.getTime())) return "—";
  const pad = (n: number): string => String(n).padStart(2, "0");
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
