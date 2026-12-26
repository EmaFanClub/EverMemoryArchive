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
  textAreaById,
} from "./state.js";

import { refreshCurrentSpending } from "./budget.js";
import {
  beginStudioReply,
  connectStage,
  leaveStage,
  showStudioComment,
  voiceButton,
} from "./sound-stage.js";

let chatLoadSeq = 0;
const pending = new Set<string>();
const drafts = new Map<string,string>();
type ChatRequest = { id: string; projectId: string; turnId: string; message: string; provider?: string; modelId?: string };
// Only the last unresolved send in this tab is eligible for explicit retry.
const retryable = new Map<string, ChatRequest>();

function refreshSend(id: string) {
  state.chatSending = pending.has(id);
  buttonById("btn-use-retry")?.remove();
  const button = buttonById("btn-use-send");
  if (button) {
    button.disabled = state.chatSending;
    button.textContent = state.chatSending ? "正在回复…" : "发送";
    const request = retryable.get(id);
    if (request && !state.chatSending) {
      const retry = document.createElement("button");
      retry.type = "button";
      retry.id = "btn-use-retry";
      retry.className = "btn btn-secondary btn-sm";
      retry.textContent = "核对并重试上条";
      retry.onclick = () => {
        if (retryable.get(id) === request) void submit(request, true);
      };
      button.before(retry);
    }
  }
}

// Keep unsent text in this tab only. A late reply cannot change the other composer's state.
export function switchComposer(next: string) {
  ++chatLoadSeq;
  const input = textAreaById("use-chat-input");
  if (input) {
    if (state.currentId) drafts.set(state.currentId, input.value);
    input.value = drafts.get(next) ?? "";
    drafts.delete(next);
  }
  refreshSend(next);
}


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
      const spoken = !!m.text?.trim();
      if (!spoken && !tag && !hasOs) return "";
      const showOs = state.showOsByDefault || (Boolean(msgId) && state.expandedOsIds.has(msgId));
      return `
        <div class="msg-row companion">
          <img class="msg-avatar" src="${escapeHtml(avatarUrl)}" alt="">
          <div class="msg-content">
            <div class="msg-meta">
              <span class="msg-speaker">${escapeHtml(charName)}</span>
              ${m.role === "companion" && msgId && m.speaker === state.currentId && spoken ? voiceButton(msgId) : ""}
              ${
                hasOs
                  ? `<button class="msg-os-toggle" data-toggle-os="${escapeHtml(m.id)}" type="button">${
                      showOs ? "收起独白" : "内心独白"
                    }</button>`
                  : ""
              }
            </div>
            ${hasOs && showOs ? `<div class="msg-os-box">${escapeHtml(m.os)}</div>` : ""}
            ${spoken ? `<div class="msg-bubble">${escapeHtml(m.text)}</div>` : ""}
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

function restoreDraft(id: string, text: string) {
  if (id !== state.currentId) {
    if (!drafts.get(id)) drafts.set(id, text);
    return;
  }
  const input = textAreaById("use-chat-input");
  if (input && !input.value) input.value = text;
}

function newTurnId() {
  if (typeof globalThis.crypto?.randomUUID === "function") return crypto.randomUUID();
  // A workbench served over HTTP can have getRandomValues but no randomUUID.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  return Array.from(bytes, (v, i) =>
    ([4, 6, 8, 10].includes(i) ? "-" : "") + v.toString(16).padStart(2, "0")).join("");
}

export async function sendChatMessage(rawText: string): Promise<void> {
  const text = (rawText || "").trim();
  if (!text || !state.currentId) return;
  let turnId: string;
  try { turnId = newTurnId(); }
  catch {
    restoreDraft(state.currentId, text);
    return showError("无法生成消息编号，未发送。请换用支持安全随机数的浏览器。");
  }
  return submit({
    id: state.currentId, projectId: CURRENT_PROJECT_ID, message: text, turnId,
    provider: state.selectedModel?.provider, modelId: state.selectedModel?.modelId,
  }, false);
}

async function submit(request: ChatRequest, retry: boolean) {
  const { id: targetId, message: text } = request;
  if (targetId !== state.currentId || state.step !== "use" || pending.has(targetId)) return;
  ++chatLoadSeq;
  retryable.delete(targetId);
  pending.add(targetId);
  refreshSend(targetId);
  const narrate = retry ? undefined : beginStudioReply();
  const undoComment = retry ? undefined : showStudioComment(text);
  const temporary = "temp_" + request.turnId;

  // Optimistic append
  if (!retry && state.chat && Array.isArray(state.chat.messages)) {
    state.chat.messages.push({
      id: temporary,
      role: "user",
      speaker: "player",
      text,
      at: new Date().toISOString(),
    });
    renderUseChatStream();
  }

  let unresolved = true;
  try {
    const res = await fetch(apiUrl("persona/chat"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(request),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      unresolved = data.state === "working" || data.state === "uncertain" || (!data.state && res.status >= 500);
      if (!retry && [400, 403, 404, 413, 422].includes(res.status)) restoreDraft(targetId, text);
      throw new Error(data.error || (data.state === "retired" ? "这条消息已随会话重置。" :
        data.state === "invalid" ? "消息格式不正确，未发送。" : "未取得完整回执，请先核对对话记录。"));
    }
    if (!data.success || !data.chat) throw new Error("未收到有效回执。");
    unresolved = false;
    if (targetId !== state.currentId) return;
    ++chatLoadSeq;
    state.chat = data.chat;
    renderUseChatStream();
    if (state.step === "use") narrate?.(!data.recovered && data.reply?.text?.trim() ? data.reply : undefined);
    refreshCurrentSpending();
  } catch (err) {
    if (unresolved) retryable.set(targetId, request);
    if (targetId !== state.currentId) return;
    narrate?.();
    undoComment?.();
    if (state.chat) state.chat.messages = state.chat.messages.filter(m => m.id !== temporary);
    renderUseChatStream();
    showError(unresolved ? "尚未确认上条消息。可核对并重试；直接发送将作为新消息。" : toErrorMessage(err));
    void loadChatSession(targetId);
  } finally {
    pending.delete(targetId);
    if (state.currentId === targetId) refreshSend(targetId);
  }
}

export async function resetChatSession() {
  if (state.chatSending) return showError("请等当前回复结束再重置。");
  leaveStage();
  const targetId = state.currentId;
  ++chatLoadSeq;
  retryable.delete(targetId);
  pending.add(targetId);
  refreshSend(targetId);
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
  } finally {
    pending.delete(targetId);
    if (state.currentId === targetId) refreshSend(targetId);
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
