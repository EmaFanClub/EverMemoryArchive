import {
  CURRENT_PROJECT_ID,
  apiUrl,
  buttonById,
  escapeHtml,
  state,
} from "./state.js";
import type { ChatModelOption } from "./types.js";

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

  if (!state.models.length) {
    labelEl.textContent = "未配置模型";
    trig.disabled = true;
    listEl.innerHTML = "";
    return;
  }

  trig.disabled = false;
  const currentKey = modelKeyOf(state.selectedModel);
  let activeModel = state.models.find((m) => modelKeyOf(m) === currentKey);
  if (!activeModel) {
    activeModel = state.models[0];
    state.selectedModel = {
      provider: activeModel.provider,
      modelId: activeModel.modelId,
    };
  }

  labelEl.textContent = activeModel.displayName || activeModel.modelId;
  trig.title = `${activeModel.displayName || activeModel.modelId} (${activeModel.provider})`;

  const activeKey = modelKeyOf(state.selectedModel);
  listEl.innerHTML = state.models
    .map((m) => {
      const key = modelKeyOf(m);
      const isActive = key === activeKey;
      const name = escapeHtml(m.displayName || m.modelId);
      const provider = escapeHtml(m.provider);
      return `<button class="model-option${isActive ? " active" : ""}" type="button" role="option" aria-selected="${isActive}" data-model-key="${escapeHtml(key)}">
        <span class="model-option-name">${name}</span>
        <span class="model-option-meta"><span>${provider}</span>${isActive ? '<span class="model-option-check">✓</span>' : ""}</span>
      </button>`;
    })
    .join("");

  listEl.querySelectorAll(".model-option").forEach((btn) => {
    btn.addEventListener("click", () => {
      const val = String(btn.getAttribute("data-model-key") || "");
      const idx = val.indexOf("::");
      if (idx > 0) {
        state.selectedModel = { provider: val.slice(0, idx), modelId: val.slice(idx + 2) };
        try {
          localStorage.setItem("ema.selectedModel", val);
        } catch {
          // Ignore storage errors
        }
        renderModelSelector();
      }
      closeModelDropdown();
    });
  });
}

export async function loadAvailableModels() {
  try {
    const res = await fetch(
      apiUrl(`models?projectId=${encodeURIComponent(CURRENT_PROJECT_ID)}`),
    );
    if (!res.ok) return;
    const data = await res.json();
    state.models = Array.isArray(data.models) ? data.models : [];
    const saved = (() => {
      try {
        return localStorage.getItem("ema.selectedModel") || "";
      } catch {
        return "";
      }
    })();
    const matchedSaved = saved
      ? state.models.find((m) => modelKeyOf(m) === saved)
      : null;
    const pick = matchedSaved || data.recommended || state.models[0] || null;
    state.selectedModel = pick ? { provider: pick.provider, modelId: pick.modelId } : null;
    renderModelSelector();
  } catch {
    renderModelSelector();
  }
}

