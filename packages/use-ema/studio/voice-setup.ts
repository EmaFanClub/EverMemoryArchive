import { apiUrl } from "./state.js";

export function bindVoiceSetup() {
  const panel = document.querySelector<HTMLDialogElement>("#voice-service")!;
  const key = panel.querySelector<HTMLInputElement>("input")!;
  const message = panel.querySelector<HTMLElement>("[role=status]")!;
  const save = panel.querySelector<HTMLButtonElement>("#voice-link")!;
  const remove = panel.querySelector<HTMLButtonElement>("#voice-unlink")!;
  let revision: string | undefined;
  let seq = 0;
  const update = async (action?: "link" | "unlink") => {
    const token = ++seq;
    const body = action && JSON.stringify({ action, revision, key: action === "link" ? key.value.trim() : undefined });
    key.value = "";
    key.hidden = save.hidden = remove.hidden = true;
    message.textContent = action ? "正在保存…" : "正在检查…";
    try {
      if (!window.isSecureContext) throw Error("请从本机 Penguin 或 HTTPS 打开。");
      const response = await fetch(apiUrl("settings/voice"), {
        method: action ? "POST" : "GET", redirect: "error", cache: "no-store",
        headers: { "Content-Type": "application/json" }, body,
      });
      if (token !== seq) return;
      if (response.status === 403) throw Error("请用 Penguin 管理员账号打开。");
      if (response.status === 409) throw Error("设置已经变化，请关闭后重新打开。");
      if (response.status === 400) {
        key.hidden = save.hidden = false;
        throw Error("密钥格式有误，请检查后重新填写。");
      }
      if (!response.ok) throw Error("暂时无法读取或保存语音设置。");
      const result = await response.json();
      if (token !== seq) return;
      const { service } = result;
      revision = result.revision;
      if (service === "missing") {
        message.textContent = action ? "已移除密钥。" : "填入 MiniMax API Key 后，可请 Teacher 为伙伴选择音色。";
        key.hidden = save.hidden = false;
        key.focus();
      } else if (service === "linked") {
        message.textContent = "密钥已保存，未试音。告诉 Teacher 伙伴名字和公开音色 ID 即可。";
        remove.hidden = false;
      } else {
        message.textContent = "已有独立语音配置。请让 Teacher 查看伙伴的音色状态。";
      }
    } catch (e) {
      if (token === seq) message.textContent = e instanceof Error ? e.message : "请稍后再试。";
    }
  };
  document.getElementById("voice-settings")!.onclick = () => { panel.showModal(); void update(); };
  panel.querySelector<HTMLButtonElement>("#voice-close")!.onclick = () => panel.close();
  panel.onclose = () => { seq++; key.value = ""; };
  save.onclick = () => { if (key.reportValidity()) void update("link"); };
  remove.onclick = () => {
    remove.hidden = true;
    const confirm = panel.querySelector<HTMLButtonElement>("#voice-confirm")!;
    confirm.hidden = false;
    message.textContent = "移除后，使用这份密钥的伙伴将无法合成语音。";
    confirm.onclick = () => { confirm.hidden = true; void update("unlink"); };
    panel.addEventListener("close", () => { confirm.hidden = true; }, { once: true });
  };
}
