import type { AppState } from "./types.js";

export const state: AppState = {
  step: "use",
  personaSubTab: "create",
  identityMode: "edit",
  createTemplate: "",
  personas: [],
  personasLoaded: false,
  personaCards: [],
  currentId: "",
  persona: null,
  sessionFilter: "all",
  selectedEpochs: 1,
  chat: null,
  chatSending: false,
  models: [],
  loadingPersonaId: null,
  personaRequestSeq: 0,
  personaAbortController: null,
  chatRequestSeq: 0,
  chatAbortController: null,
  personaModelRequestSeq: 0,
  personaModelAbortController: null,
  recommendedModel: null,
  recommendedLight: null,
  selectedModel: null,
  selectedLightModel: null,
  personaModelSource: null,
  personaLightModelSource: null,
  savingModelPersonaIds: new Set<string>(),
  createModel: null,
  createModelPreset: false,
  showOsByDefault: false,
  expandedOsIds: new Set<string>(),
  pendingCreateAvatarDataUrl: null,
  archive: null,
  archivePersonaId: "",
  archiveTab: "memory",
  archiveRequestSeq: 0,
  archiveAbortController: null,
  editingSceneId: null,
  budget: null,
  budgetMode: "allowance",
  activitySummary: null,
};

export function resolveCurrentProjectId(): string {
  const pathname = window.location.pathname || "";
  const m = pathname.match(/\/(?:projects|app)\/([^/]+)/);
  return m && m[1] ? decodeURIComponent(m[1]) : "default_project";
}

export function resolvePluginApiPrefix(): string {
  const pathname = window.location.pathname || "";
  const idx = pathname.indexOf("/projects/");
  const apiBase = idx > 0 ? pathname.slice(0, idx).replace(/\/$/, "") : "/api";
  return `${apiBase}/plugins/@local/ema-beta`;
}

export const CURRENT_PROJECT_ID = resolveCurrentProjectId();
export const PLUGIN_API_PREFIX = resolvePluginApiPrefix();

export function apiUrl(subPath: string): string {
  const clean = subPath.replace(/^\/+/, "");
  return `${PLUGIN_API_PREFIX}/${clean}`;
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

export function clearToast(): void {
  const el = document.getElementById("toast");
  if (!el) return;
  if (toastTimer) {
    clearTimeout(toastTimer);
    toastTimer = null;
  }
  el.classList.remove("show");
  el.classList.remove("toast-error");
}

export function showError(msg: string): void {
  if (!msg) {
    clearToast();
    return;
  }
  const el = document.getElementById("toast");
  if (!el) return;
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

export function fmtRmbApprox(usd: unknown): string {
  const rmb = Number(usd || 0) * 7.25;
  return `≈ ¥${rmb.toFixed(rmb < 0.1 && rmb > 0 ? 3 : 2)}`;
}

export function fmtClock(ms: unknown): string {
  if (!ms) return "—";
  const d = new Date(Number(ms));
  if (Number.isNaN(d.getTime())) return "—";
  const pad = (n: number): string => String(n).padStart(2, "0");
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function fmtMinutesToHHMM(min: unknown): string {
  const m = ((Number(min) || 0) % 1440 + 1440) % 1440;
  const hh = Math.floor(m / 60);
  const mm = m % 60;
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}
