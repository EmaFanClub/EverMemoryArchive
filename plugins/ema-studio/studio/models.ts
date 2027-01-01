import { editFetch } from "./changes.js";
import { editFields, editScope, finishEdit } from "./panels.js";
import { CURRENT_PROJECT_ID, apiUrl, buttonById, showError, showToast, state, toErrorMessage } from "./state.js";

type Model = { provider: string; modelId: string; label?: string };
const follow = "跟随角色";
const same = (a: Model | null, b: Model | null) =>
  a === b || !!(a && b && a.provider === b.provider && a.modelId === b.modelId);
const name = (m: Model | null) => m ? (m.label || m.modelId) + " · " + m.provider : follow;
let reading = 0;

function showSelection(model: Model | null | undefined) {
  const label = document.getElementById("model-trigger-label");
  const trigger = buttonById("model-trigger");
  const description = model === undefined ? "未能读取模型选择" : name(model);
  if (label) label.textContent = model?.label || model?.modelId || description;
  if (trigger) trigger.title = description;
}

export async function renderModelSelector() {
  const seq = ++reading, id = state.currentId, scope = editScope();
  if (!id) return showSelection(null);
  const signal = scope?.action === "model" && scope.persona === id ? scope.signal : undefined;
  const live = () => seq === reading && state.currentId === id && !signal?.aborted;
  const choose = buttonById("btn-choose-model")!, reset = buttonById("btn-follow-model")!;
  const library = buttonById("btn-model-library")!, save = buttonById("btn-save-model")!;
  const preview = document.getElementById("model-choice")!;
  if (signal) {
    library.disabled = choose.disabled = reset.disabled = save.disabled = true;
    preview.textContent = "正在读取…";
  }
  const query = new URLSearchParams({ id, projectId: CURRENT_PROJECT_ID });
  const url = apiUrl("persona/model");
  try {
    const res = await fetch(url + "?" + query, { cache: "no-store", signal });
    const data = await res.json();
    if (!live()) return;
    if (!res.ok || !data.ok || data.id !== id)
      throw Error(data.error || "未能读取模型选择。");
    const current: Model | null = data.model;
    showSelection(current);
    if (!signal) return;
    let selected = current;
    const paint = (busy = false) => {
      const changed = !same(current, selected);
      preview.textContent = "当前：" + name(current) + (changed ? "　待保存：" + name(selected) : "");
      library.disabled = choose.disabled = busy;
      reset.disabled = busy || !selected;
      save.disabled = busy || !changed;
    };
    async function native(action: "choose" | "settings" | Model) {
      if (!live()) return;
      paint(true);
      try {
        const sdk = await import(new URL("../sdk/workbench.js", document.baseURI).href);
        if (!live()) return;
        if (action === "settings") return await sdk.openModelSettings();
        const model: Model | null = action === "choose"
          ? await sdk.chooseChatModel(selected) : await sdk.getChatModel(action);
        if (action !== "choose" && !same(model, action)) throw Error("建议的模型不在当前项目中，请手动选择。");
        if (model && live()) selected = model; // Dismissal is not a request to clear.
      } catch (err) {
        if (live()) showError(err instanceof TypeError || (err instanceof Error && err.name === "WorkbenchHostUnavailable")
          ? "请在支持模型选择的 Penguin 中打开工坊。" : toErrorMessage(err));
      } finally {
        if (live()) paint();
      }
    }
    choose.onclick = () => native("choose");
    library.onclick = () => native("settings");
    reset.onclick = () => { selected = null; paint(); };
    save.onclick = async () => {
      if (save.disabled || !live()) return;
      paint(true);
      try {
        const res = await editFetch(url, {
          method: "POST", headers: { "Content-Type": "application/json" }, signal,
          body: JSON.stringify({ id, projectId: CURRENT_PROJECT_ID,
            provider: selected?.provider ?? "", model: selected?.modelId ?? "" }),
        });
        const result = await res.json();
        if (!live()) return;
        if (!res.ok || !result.ok || result.id !== id || !same(result.model, selected))
          throw Error(result.error || "未收到模型保存结果，请重新打开核对。");
        showSelection(selected);
        if (!result.changed) return showToast("已在使用此模型。");
        finishEdit(signal);
      } catch (err) {
        if (live()) showError(toErrorMessage(err));
      } finally {
        if (live()) paint();
      }
    };
    const { provider, model } = editFields();
    if (typeof provider === "string" && provider && typeof model === "string" && model)
      await native({ provider, modelId: model });
    else paint();
  } catch (err) {
    if (!live()) return;
    showSelection(undefined);
    if (signal) preview.textContent = toErrorMessage(err);
  }
}
