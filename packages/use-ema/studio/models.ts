import {
  CURRENT_PROJECT_ID,
  apiUrl,
  buttonById,
  escapeHtml,
  state,
} from "./state.js";
import type { ChatModelOption } from "./types.js";

const follow = "跟随角色";
const savedKey = "ema.selectedModel";

export function modelKeyOf(m: Pick<ChatModelOption, "provider" | "modelId"> | null | undefined): string {
  return m && m.provider && m.modelId ? `${m.provider}::${m.modelId}` : "";
}

export function closeModelDropdown() {
  const dd = document.getElementById("model-dropdown");
  const trig = document.getElementById("model-trigger");
  if (dd) dd.style.display = "none";
  if (trig) {
    trig.classList.remove("open");
    trig.setAttribute("aria-expanded", "false");
  }
}

export function renderModelSelector(): void {
  const trig = buttonById("model-trigger");
  const labelEl = document.getElementById("model-trigger-label");
  const listEl = document.getElementById("model-dropdown-list");
  if (!trig || !labelEl || !listEl) return;

  const active = state.selectedModel;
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
      const key = btn.getAttribute("data-model-key");
      state.selectedModel = state.models.find(m => modelKeyOf(m) === key) ?? null;
      try {
        if (state.selectedModel) localStorage.setItem(savedKey, modelKeyOf(state.selectedModel));
        else localStorage.removeItem(savedKey);
      } catch {
        // The selection still applies in this tab.
      }
      renderModelSelector();
      closeModelDropdown();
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
    // A catalogue recommendation is not an override of this actor's model.
    const saved = localStorage.getItem(savedKey);
    state.selectedModel = state.models.find(m => modelKeyOf(m) === saved) ?? null;
  } catch {
    // The catalogue or storage may be unavailable.
  }
  renderModelSelector();
}

