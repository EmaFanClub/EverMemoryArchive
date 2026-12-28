import {
  CURRENT_PROJECT_ID,
  apiUrl,
  buttonById,
  escapeHtml,
  state,
} from "./state.js";
import { closeEditor, editorSignal } from "./panels.js";
import type { ChatModelOption } from "./types.js";

const follow = "跟随角色";
const savedKey = (id: string) => `ema.selectedModel:${encodeURIComponent(CURRENT_PROJECT_ID)}:${encodeURIComponent(id)}`;
const choices = new Map<string, string>();

export function modelKeyOf(m: Pick<ChatModelOption, "provider" | "modelId"> | null | undefined): string {
  return m && m.provider && m.modelId ? `${m.provider}::${m.modelId}` : "";
}

export function modelForChat() {
  if (!state.currentId || !state.models.length) return null;
  const name = savedKey(state.currentId);
  // Only an explicit choice for this project and companion overrides the actor.
  if (!choices.has(name)) {
    try { choices.set(name, localStorage.getItem(name) ?? ""); }
    catch { return null; }
  }
  const key = choices.get(name);
  return key ? state.models.find(m => modelKeyOf(m) === key) ?? null : null;
}

export function renderModelSelector(): void {
  const id = state.currentId;
  const signal = editorSignal();
  const active = modelForChat();
  state.selectedModel = active;
  const trig = buttonById("model-trigger");
  const labelEl = document.getElementById("model-trigger-label");
  const listEl = document.getElementById("model-dropdown-list");
  if (!trig || !labelEl || !listEl) return;

  const activeKey = modelKeyOf(active);
  trig.disabled = !state.models.length;
  labelEl.textContent = active?.displayName || active?.modelId || follow;
  trig.title = active ? `${labelEl.textContent} (${active.provider})` : "使用角色的模型设置，未指定时使用默认模型";

  listEl.innerHTML = [null, ...state.models]
    .map((m) => {
      const key = modelKeyOf(m);
      const isActive = key === activeKey;
      const name = escapeHtml(m?.displayName || m?.modelId || follow);
      const provider = m ? escapeHtml(m.provider) : "默认";
      return `<button class="model-option${isActive ? " active" : ""}" type="button" role="option" aria-selected="${isActive}" data-model-key="${escapeHtml(key)}">
        <span class="model-option-name">${name}</span>
        <span class="model-option-meta"><span>${provider}</span>${isActive ? '<span class="model-option-check">✓</span>' : ""}</span>
      </button>`;
    })
    .join("");

  listEl.querySelectorAll(".model-option").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (!id || id !== state.currentId || signal?.aborted || btn.isConnected === false) return;
      const key = btn.getAttribute("data-model-key");
      if (key === null) return;
      const name = savedKey(id);
      choices.set(name, key);
      try {
        if (key) localStorage.setItem(name, key);
        else localStorage.removeItem(name);
      } catch {
        // The selection still applies in this tab.
      }
      renderModelSelector();
      closeEditor("model-dropdown");
    });
  });
}

export async function loadAvailableModels() {
  try {
    const res = await fetch(
      apiUrl(`models?projectId=${encodeURIComponent(CURRENT_PROJECT_ID)}`),
    );
    if (!res.ok) return renderModelSelector();
    const data = await res.json();
    state.models = Array.isArray(data.models) ? data.models : [];
  } catch {
    // The catalogue may be unavailable.
  }
  renderModelSelector();
}

