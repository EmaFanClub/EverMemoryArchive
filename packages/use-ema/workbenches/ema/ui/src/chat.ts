import {
  CURRENT_PROJECT_ID,
  apiUrl,
  buttonById,
  escapeHtml,
  inputById,
  selectById,
  showError,
  showToast,
  state,
  toErrorMessage,
} from "./state.js";

import {
  beginStudioReply,
  connectStage,
  leaveStage,
  showStudioComment,
  voiceButton,
} from "./sound-stage.js";

let chatLoadSeq = 0;

export async function loadChatSession(personaId: string): Promise<void> {
  const seq = ++chatLoadSeq;
  try {
    const res = await fetch(apiUrl(`persona/chat?id=${encodeURIComponent(personaId)}`));
    const data = await res.json();
    if (seq !== chatLoadSeq || personaId !== state.currentId) return;
    if (res.ok && data.chat) {
      state.chat = data.chat;
      renderUseChatStream();
    }
  } catch {
    // Non-fatal
  }
}

export function renderUseChatStream() {
  const stream = document.getElementById("use-messages-stream");
  if (!stream) return;
  const messages = state.chat?.messages || [];
  const charName = state.persona?.profile?.displayName || state.currentId;
  const avatarUrl = state.persona?.avatarDataUrl || "./icon.svg";

  stream.innerHTML = messages
    .map((m) => {
      if (m.role === "user") {
        return `
          <div class="msg-row user">
            <div class="msg-content">
              <div class="msg-bubble">${escapeHtml(m.text)}</div>
            </div>
          </div>
        `;
      }
      const msgId = m.id || "";
      const hasOs = Boolean(m.os && m.os.trim());
      // Historical acknowledgement at send time. Never narrate it as speech.
      const receipt = m.role === "companion" && m.speaker === state.currentId ? m.worldReceipt : undefined;
      const tag = receipt?.label && typeof receipt.label === "string"
        ? (receipt.stage === "cancelled" ? "已停下" :
           (receipt.stage === "started" ? "已开始" : receipt.stage === "completed" ? "已完成" :
             receipt.stage === "rejected" ? "未执行" : "未确认") + " · " + receipt.label) : "";
      const showOs = state.showOsByDefault || (Boolean(msgId) && state.expandedOsIds.has(msgId));
      return `
        <div class="msg-row companion">
          <img class="msg-avatar" src="${escapeHtml(avatarUrl)}" alt="">
          <div class="msg-content">
            <div class="msg-meta">
              <span class="msg-speaker">${escapeHtml(charName)}</span>
              ${m.role === "companion" && msgId && m.speaker === state.currentId && m.text?.trim() ? voiceButton(msgId) : ""}
              ${
                hasOs
                  ? `<button class="msg-os-toggle" data-toggle-os="${escapeHtml(m.id)}" type="button">${
                      showOs ? "收起独白" : "内心独白"
                    }</button>`
                  : ""
              }
            </div>
            ${hasOs && showOs ? `<div class="msg-os-box">${escapeHtml(m.os)}</div>` : ""}
            <div class="msg-bubble">${escapeHtml(m.text)}</div>
            ${tag ? `<small class="msg-meta">${escapeHtml(tag)}</small>` : ""}
          </div>
        </div>
      `;
    })
    .join("");

  stream.querySelectorAll("[data-toggle-os]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.getAttribute("data-toggle-os");
      if (!id) return;
      if (state.expandedOsIds.has(id)) {
        state.expandedOsIds.delete(id);
      } else {
        state.expandedOsIds.add(id);
      }
      renderUseChatStream();
    });
  });

  connectStage(stream);
  stream.scrollTop = stream.scrollHeight;
}

export async function sendChatMessage(rawText: string): Promise<void> {
  const text = (rawText || "").trim();
  if (!text || state.chatSending) return;
  state.chatSending = true;
  const narrate = beginStudioReply();
  const undoComment = showStudioComment(text);

  const useBtn = buttonById("btn-use-send");
  if (useBtn) {
    useBtn.disabled = true;
    useBtn.textContent = "思考中...";
  }

  // Optimistic append
  if (state.chat && Array.isArray(state.chat.messages)) {
    state.chat.messages.push({
      id: `temp_${Date.now()}`,
      role: "user",
      speaker: "player",
      text,
      at: new Date().toISOString(),
    });
    renderUseChatStream();
  }

  const targetId = state.currentId;
  try {
    const res = await fetch(apiUrl("persona/chat"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: targetId,
        message: text,
        projectId: CURRENT_PROJECT_ID,
        ...(state.selectedModel
          ? {
              provider: state.selectedModel.provider,
              modelId: state.selectedModel.modelId,
            }
          : {}),
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    if (targetId !== state.currentId) return;
    state.chat = data.chat;
    renderUseChatStream();
    narrate?.(data.reply);
  } catch (err) {
    if (targetId !== state.currentId) return;
    narrate?.();
    undoComment?.();
    showError(`对话请求失败: ${toErrorMessage(err)}`);
    await loadChatSession(targetId);
  } finally {
    state.chatSending = false;
    if (useBtn) {
      useBtn.disabled = false;
      useBtn.textContent = "发送";
    }
  }
}

export async function resetChatSession() {
  leaveStage();
  const targetId = state.currentId;
  try {
    const res = await fetch(apiUrl("persona/chat"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: targetId, reset: true }),
    });
    const data = await res.json();
    if (targetId !== state.currentId) return;
    if (res.ok && data.chat) {
      state.chat = data.chat;
      renderUseChatStream();
      showToast("会话已重置");
    }
  } catch (err) {
    if (targetId !== state.currentId) return;
    showError(toErrorMessage(err));
  }
}

export function renderWorkspaceBar(): void {
  const ws = state.persona?.workspace || { mode: "gallery", path: "~/work/ema-gallery" };
  const modeLabel = document.getElementById("workspace-mode-label");
  const pathLabel = document.getElementById("workspace-path-label");
  const modeSelect = selectById("workspace-mode-select");
  const pathInput = inputById("workspace-path-input");

  if (modeLabel) modeLabel.textContent = ws.mode === "repo" ? "代码仓库协作" : "日常交付目录";
  if (pathLabel) pathLabel.textContent = ws.path || "";
  if (modeSelect) modeSelect.value = ws.mode || "gallery";
  if (pathInput) pathInput.value = ws.path || "";
}

export async function saveWorkspaceConfig(): Promise<void> {
  const mode = selectById("workspace-mode-select")?.value || "gallery";
  const pathVal = (inputById("workspace-path-input")?.value || "").trim();
  try {
    const res = await fetch(apiUrl("persona/memory"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: state.currentId,
        action: "workspace",
        workspaceMode: mode,
        workspacePath: pathVal,
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    if (state.persona) state.persona.workspace = data.workspace;
    renderWorkspaceBar();
    const editorEl = document.getElementById("workspace-editor");
    if (editorEl) editorEl.style.display = "none";
    showToast("工作区配置已更新");
  } catch (err) {
    showError(toErrorMessage(err));
  }
}
