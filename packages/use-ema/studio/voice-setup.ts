import { editFetch } from "./changes.js";
import { editorSignal, finishEdit } from "./panels.js";
import { apiUrl } from "./state.js";

export function openVoiceSetup(): () => void {
  const scope = editorSignal();
  const panel = document.querySelector<HTMLFormElement>("#voice-service")!;
  const key = panel.querySelector<HTMLInputElement>("input")!;
  const message = panel.querySelector<HTMLElement>("[role=status]")!;
  const save = panel.querySelector<HTMLButtonElement>("#voice-link")!;
  const remove = panel.querySelector<HTMLButtonElement>("#voice-unlink")!;
  let revision: string | undefined;
  const confirm = panel.querySelector<HTMLButtonElement>("#voice-confirm")!;
  const controller = new AbortController(), { signal } = controller;
  const update = async (action?: "link" | "unlink") => {
    const body = action && JSON.stringify({ action, revision, key: action === "link" ? key.value.trim() : undefined });
    key.value = "";
    key.hidden = save.hidden = remove.hidden = confirm.hidden = true;
    message.textContent = action ? "正在保存…" : "正在检查…";
    try {
      if (!window.isSecureContext) throw Error("请从本机 Penguin 或 HTTPS 打开。");
      const response = await (action ? editFetch : fetch)(apiUrl("settings/voice"), {
        method: action ? "POST" : "GET", redirect: "error", cache: "no-store",
        headers: { "Content-Type": "application/json" }, body, signal,
      });
      if (signal.aborted) return;
      if (response.status === 403) throw Error("请用 Penguin 管理员账号打开。");
      if (response.status === 409) throw Error("设置已经变化，请关闭后重新打开。");
      if (response.status === 400) {
        key.hidden = save.hidden = false;
        throw Error("密钥格式有误，请检查后重新填写。");
      }
      if (!response.ok) throw Error("暂时无法读取或保存语音设置。");
      const result = await response.json();
      if (signal.aborted) return;
      const { service } = result;
      if (action && service !== (action === "link" ? "linked" : "missing"))
        throw Error("未能核实语音设置，请关闭后重新打开。");
      revision = result.revision;
      if (service === "missing") {
        message.textContent = action ? "已移除密钥。" : "请在下方填写 MiniMax API Key，不要发到聊天里。";
        key.hidden = save.hidden = false;
      } else if (service === "linked") {
        message.textContent = "密钥已保存，未试音。可在「修改 → 调整音色」里选择伙伴的音色。";
        remove.hidden = false;
      } else {
        message.textContent = "已有独立语音配置，不能在这里替换。";
      }
      if (action) finishEdit(scope, true);
    } catch (e) {
      if (!signal.aborted) message.textContent = e instanceof Error ? e.message : "请稍后再试。";
    }
  };
  panel.addEventListener("submit", e => {
    e.preventDefault();
    if (!save.hidden && key.reportValidity()) void update("link");
  }, { signal });
  remove.addEventListener("click", () => {
    remove.hidden = true;
    confirm.hidden = false;
    message.textContent = "移除后，使用这份密钥的伙伴将无法合成语音。";
  }, { signal });
  confirm.addEventListener("click", () => { if (!confirm.hidden) void update("unlink"); }, { signal });
  void update();
  return () => {
    controller.abort();
    key.value = message.textContent = "";
    key.hidden = save.hidden = remove.hidden = confirm.hidden = true;
  };
}
