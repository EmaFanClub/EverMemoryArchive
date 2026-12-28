import { editFetch } from "./changes.js";
import { editFields, editScope, finishEdit } from "./panels.js";
import { apiUrl } from "./state.js";

const activity = { online: "正在运行", starting: "正在启动", paused: "已暂停", offline: "当前离线" };
const publicId = (id: string) => /^[a-zA-Z0-9][a-zA-Z0-9_. ()-]{0,127}$/.test(id) && !/^(sk[-_]|bearer )/i.test(id);

// A manual edit and a suggestion share the same controls. A suggestion only
// supplies draft fields; the target and current revision come from Studio.
export function openCompanionSettings(action: "tone" | "activity", id: string) {
  const scope = editScope();
  if (!scope || scope.action !== action || scope.persona !== id) throw Error("请重新选择伙伴。");
  const { signal } = scope, draft = editFields();
  const url = apiUrl("persona/" + action);
  const form = document.querySelector<HTMLFormElement>("#companion-" + action)!;
  const current = form.querySelector<HTMLElement>("[data-current]")!;
  const status = form.querySelector<HTMLElement>("[role=status]")!;
  const submit = form.querySelector<HTMLButtonElement>("button[type=submit]")!;
  const input = form.querySelector<HTMLInputElement>("[name=voice_id]");
  const inherit = form.querySelector<HTMLInputElement>("[name=inherit]");
  const enabled = form.querySelector<HTMLSelectElement>("[name=enabled]");
  let revision = "", selected = "", canSelect = false;
  let state: keyof typeof activity | undefined;

  function lock() {
    submit.disabled = true;
    for (const control of [input, inherit, enabled]) if (control) control.disabled = true;
  }
  function update() {
    if (!revision || signal.aborted) return;
    if (input && inherit) {
      const value = input.value.trim();
      inherit.disabled = !selected;
      input.disabled = inherit.checked || !canSelect;
      submit.disabled = inherit.checked ? !selected : !canSelect || !publicId(value) || selected === value;
      status.textContent = !canSelect && !inherit.checked ? "选择新音色前，请先在「修改 → 设置语音」中接入 MiniMax。" :
        value && !inherit.checked && !publicId(value) ? "请填写公开音色 ID，不要填写密钥或链接。" : "";
    } else if (enabled) {
      const resume = enabled.value === "true";
      const same = resume ? state === "online" || state === "starting" : state === "paused";
      submit.disabled = !enabled.value || same;
      submit.textContent = !enabled.value ? "确认更改自主活动" : resume ? "确认恢复自主活动" : "确认暂停自主活动";
      status.textContent = enabled.value && same ? "当前已是这一状态。" : "";
    }
  }

  async function load() {
    try {
      const response = await fetch(url + "?id=" + encodeURIComponent(id), {
        cache: "no-store", mode: "same-origin", redirect: "error", signal,
      });
      const data = await response.json();
      if (signal.aborted) return;
      if (!response.ok || !data.ok || data.id !== id || typeof data.revision !== "string" || !data.revision) {
        status.textContent = response.status === 403 ? "请用 Penguin 管理员账号打开。" :
          data.stage === "unmanaged" ? "这位伙伴尚未接入此设置。" : "暂时无法读取设置，请稍后重新打开。";
        return;
      }
      if (input && inherit) {
        selected = data.selected ?? "";
        canSelect = data.canSelectVoice === true;
        current.textContent = "当前：" + (selected || "跟随默认音色") + (data.configured ? "" : "（语音暂不可用）");
        inherit.checked = draft.inherit === true && !!selected;
        input.value = typeof draft.voice_id === "string" && publicId(draft.voice_id) ? draft.voice_id : selected;
      } else if (enabled && Object.hasOwn(activity, data.state)) {
        state = data.state as keyof typeof activity;
        current.textContent = "当前：" + activity[state];
        enabled.value = typeof draft.enabled === "boolean" ? String(draft.enabled) : "";
        enabled.disabled = false;
      } else throw Error();
      revision = data.revision;
      update();
    } catch {
      if (!signal.aborted) status.textContent = "暂时无法读取设置，请重新打开。";
    }
  }

  async function save(event: SubmitEvent) {
    event.preventDefault();
    if (signal.aborted || submit.disabled || !revision || editScope() !== scope) return;
    const change = enabled ? { enabled: enabled.value === "true" } :
      inherit?.checked ? { inherit: true } : { voice_id: input!.value.trim() };
    const expected = enabled ? enabled.value === "true" ? ["online", "starting"] : ["paused"] :
      [inherit?.checked ? "inherited" : "selected"];
    const body = JSON.stringify({ id, revision, confirm: true, ...change });
    revision = "";
    lock();
    status.textContent = "正在保存…";
    try {
      const response = await editFetch(url, {
        method: "POST", headers: { "Content-Type": "application/json" }, signal, body,
      });
      const data = await response.json();
      if (signal.aborted) return;
      if (response.ok && data.ok && data.id === id && expected.includes(data.stage)) {
        finishEdit(signal);
        return;
      }
      status.textContent = data.stage === "unchanged" ? "设置没有变化。" :
        data.stage === "stale" ? "此设置已变化，请重新打开核对。" :
        data.stage === "invalid_voice" ? "音色 ID 无效，请重新打开并填写公开 ID。" :
        "未能确认更改，请重新打开核对当前状态。";
    } catch {
      if (!signal.aborted) status.textContent = "未能确认更改，请重新打开核对当前状态。";
    }
  }

  form.reset();
  lock();
  if (enabled) submit.textContent = "确认更改自主活动";
  current.textContent = "";
  status.textContent = "正在读取设置…";
  form.addEventListener("submit", save, { signal });
  form.addEventListener("input", update, { signal });
  form.addEventListener("change", update, { signal });
  void load();
  return () => {
    form.reset();
    lock();
    current.textContent = status.textContent = "";
  };
}
