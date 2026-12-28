import { editFetch } from "./changes.js";
import { editFields, editScope, finishEdit } from "./panels.js";
import {
  CURRENT_PROJECT_ID, apiUrl, buttonById, escapeHtml, showError, showToast, state, toErrorMessage,
} from "./state.js";
import type { ChatModelOption } from "./types.js";

const follow = "跟随角色";
let revision = 0;

function showSelection(model: ChatModelOption | null | undefined) {
  const label = document.getElementById("model-trigger-label");
  const trigger = buttonById("model-trigger");
  const description = model === undefined ? "未能读取模型选择" : follow;
  if (label) label.textContent = model?.displayName || model?.modelId || description;
  if (trigger) trigger.title = model ? `${model.modelId} (${model.provider})` : description;
}

function options(id: string, active: ChatModelOption | null, signal: AbortSignal) {
  const list = document.getElementById("model-dropdown-list");
  const save = buttonById("btn-save-model");
  if (!list || !save) return;
  const draft = editFields();
  const choices = [null, ...state.models];
  const same = (m: ChatModelOption | null, provider: unknown, model: unknown) =>
    (m?.provider ?? "") === provider && (m?.modelId ?? "") === model;
  const current = choices.findIndex(m => same(m, active?.provider ?? "", active?.modelId ?? ""));
  const suggested = draft.provider !== undefined || draft.model !== undefined;
  let selected = suggested ? choices.findIndex(m => same(m, draft.provider, draft.model)) : current;
  if (suggested && selected < 0) showError("建议的模型不在当前项目中，请手动选择。");

  let saving = false;
  const paint = () => {
    save.disabled = selected < 0 || selected === current;
    list.innerHTML = choices.map((m, i) =>
      `<button class="model-option${i === selected ? " active" : ""}" type="button" role="option" aria-selected="${i === selected}">
        <span class="model-option-name">${escapeHtml(m?.displayName || m?.modelId || follow)}</span>
        <span class="model-option-meta"><span>${escapeHtml(m?.provider ?? "默认")}</span>${i === selected ? '<span class="model-option-check">✓</span>' : ""}</span>
      </button>`).join("");
    list.querySelectorAll<HTMLButtonElement>(".model-option").forEach((btn, i) => {
      btn.onclick = () => {
        if (signal.aborted || state.currentId !== id || saving) return;
        selected = i;
        paint();
      };
    });
  };
  paint();
  save.onclick = async () => {
    if (signal.aborted || state.currentId !== id || save.disabled) return;
    saving = save.disabled = true;
    const choice = choices[selected];
    try {
      const res = await editFetch(apiUrl("persona/model"), {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, projectId: CURRENT_PROJECT_ID, provider: choice?.provider ?? "", model: choice?.modelId ?? "" }),
      });
      const data = await res.json();
      if (signal.aborted || state.currentId !== id) return;
      if (!res.ok || !data.ok || data.id !== id || !same(data.model, choice?.provider ?? "", choice?.modelId ?? ""))
        throw Error(data.error || "未收到模型保存结果。");
      showSelection(choice);
      if (!data.changed) return showToast("已在使用此模型。");
      finishEdit(signal);
    } catch (err) {
      if (!signal.aborted) showError(toErrorMessage(err));
    } finally {
      if (!signal.aborted) saving = save.disabled = false;
    }
  };
}

async function refresh() {
  const seq = ++revision, id = state.currentId;
  const scope = editScope();
  const editing = scope?.action === "model" && scope.persona === id;
  if (!id) return showSelection(null);
  if (editing) {
    const save = buttonById("btn-save-model");
    if (save) save.disabled = true;
    document.getElementById("model-dropdown-list")?.replaceChildren();
  }
  try {
    const query = new URLSearchParams({ projectId: CURRENT_PROJECT_ID, id });
    const res = await fetch(apiUrl("persona/model?" + query), { cache: "no-store" });
    const data = await res.json();
    if (seq !== revision || id !== state.currentId) return;
    if (!res.ok || !data.ok || data.id !== id) throw Error(data.error || "未能读取模型选择。");
    const active = state.models.find(m => m.provider === data.model?.provider && m.modelId === data.model?.modelId) ?? data.model;
    showSelection(active);
    if (editing && !scope.signal.aborted) options(id, active, scope.signal);
  } catch (err) {
    if (seq !== revision || id !== state.currentId) return;
    showSelection(undefined);
    if (editing && !scope.signal.aborted) showError(toErrorMessage(err));
  }
}

export function renderModelSelector() {
  void refresh();
}

export async function loadAvailableModels() {
  try {
    const res = await fetch(apiUrl(`models?projectId=${encodeURIComponent(CURRENT_PROJECT_ID)}`));
    const data = await res.json();
    state.models = res.ok && Array.isArray(data.models) ? data.models : [];
  } catch {
    state.models = [];
  }
  await refresh();
}

