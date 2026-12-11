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
import { renderModelSelector } from "./models.js";
import { renderMemoryDrawer } from "./archive.js";
import type { ChatMessageItem, ChatSessionState } from "./types.js";

const BUBBLE_REVEAL_INTERVAL_MS = 380;

let activeRevealTimers: Array<ReturnType<typeof setTimeout>> = [];
let pendingFullChatAfterReveal: ChatSessionState | null = null;
let pendingRevealTargetPersonaId = "";
let pendingRevealSeq = 0;
let activeSendSeq = 0;

function restoreSendButtonState(): void {
  state.chatSending = false;
  const useBtn = buttonById("btn-use-send");
  if (useBtn) {
    useBtn.disabled = false;
    useBtn.textContent = "发送";
  }
}

export function cancelPendingChatReveal(options?: { commitPending?: boolean }): void {
  for (const timer of activeRevealTimers) {
    clearTimeout(timer);
  }
  activeRevealTimers = [];
  if (
    options?.commitPending &&
    pendingFullChatAfterReveal &&
    state.currentId === pendingRevealTargetPersonaId &&
    state.chatRequestSeq === pendingRevealSeq
  ) {
    state.chat = pendingFullChatAfterReveal;
  }
  pendingFullChatAfterReveal = null;
  pendingRevealTargetPersonaId = "";
  pendingRevealSeq = 0;
}

export function invalidatePendingChatActivity(): void {
  cancelPendingChatReveal();
  state.chatRequestSeq += 1;
  activeSendSeq = 0;
  if (state.chatAbortController) {
    state.chatAbortController.abort();
    state.chatAbortController = null;
  }
  restoreSendButtonState();
}

export async function loadChatSession(personaId: string): Promise<void> {
  if (!personaId) return;
  cancelPendingChatReveal();
  if (state.chatAbortController) {
    state.chatAbortController.abort();
  }
  const controller = new AbortController();
  state.chatAbortController = controller;
  const reqSeq = ++state.chatRequestSeq;

  try {
    const res = await fetch(apiUrl(`persona/chat?id=${encodeURIComponent(personaId)}`), {
      signal: controller.signal,
    });
    const data = await res.json();
    if (reqSeq !== state.chatRequestSeq || state.currentId !== personaId) return;
    if (res.ok && data.chat) {
      state.chat = data.chat;
      renderUseChatStream();
    }
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") return;
    // Non-fatal
  }
}

export function renderUseChatStream(options?: { enteringMsgIndex?: number }): void {
  const stream = document.getElementById("use-messages-stream");
  if (!stream) return;
  const messages = state.chat?.messages || [];
  const charName = state.persona?.profile?.displayName || state.currentId;
  const avatarUrl = state.persona?.avatarDataUrl || "./icon.svg";
  const enteringMsgIndex =
    typeof options?.enteringMsgIndex === "number" ? options.enteringMsgIndex : -1;

  const isCompanionRole = (msg: ChatMessageItem | undefined): boolean =>
    Boolean(msg && msg.role !== "user");

  stream.innerHTML = messages
    .map((m, idx) => {
      const enteringClass = idx === enteringMsgIndex ? "is-entering" : "";
      if (m.role === "user") {
        const userClasses = ["msg-row", "user", enteringClass].filter(Boolean).join(" ");
        return `
          <div class="${userClasses}">
            <div class="msg-content">
              <div class="msg-bubble">${escapeHtml(m.text)}</div>
            </div>
          </div>
        `;
      }
      const msgId = m.id || "";
      const hasOs = Boolean(m.os && m.os.trim());
      const showOs = state.showOsByDefault || (Boolean(msgId) && state.expandedOsIds.has(msgId));
      const prevMsg = idx > 0 ? messages[idx - 1] : undefined;
      const nextMsg = idx + 1 < messages.length ? messages[idx + 1] : undefined;
      const isContinuation = isCompanionRole(prevMsg) && !hasOs;
      const hasNextContinuation =
        isCompanionRole(nextMsg) && !Boolean(nextMsg?.os && nextMsg.os.trim());
      const rowClasses = [
        "msg-row",
        "companion",
        isContinuation ? "is-continuation" : "",
        hasNextContinuation ? "has-next-continuation" : "",
        enteringClass,
      ]
        .filter(Boolean)
        .join(" ");

      return `
        <div class="${rowClasses}">
          ${
            isContinuation
              ? '<span class="msg-avatar-spacer" aria-hidden="true"></span>'
              : `<img class="msg-avatar" src="${escapeHtml(avatarUrl)}" alt="">`
          }
          <div class="msg-content">
            ${
              isContinuation
                ? ""
                : `<div class="msg-meta">
              <span class="msg-speaker">${escapeHtml(charName)}</span>
              ${
                hasOs
                  ? `<button class="msg-os-toggle" data-toggle-os="${escapeHtml(m.id)}" type="button">${
                      showOs ? "收起独白" : "内心独白"
                    }</button>`
                  : ""
              }
            </div>`
            }
            ${hasOs && showOs ? `<div class="msg-os-box">${escapeHtml(m.os)}</div>` : ""}
            <div class="msg-bubble">${escapeHtml(m.text)}</div>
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

  stream.scrollTop = stream.scrollHeight;
}

export async function sendChatMessage(rawText: string): Promise<void> {
  const text = (rawText || "").trim();
  if (!text || state.chatSending) return;

  cancelPendingChatReveal({ commitPending: true });
  const targetPersonaId = state.currentId;
  const startChatSeq = ++state.chatRequestSeq;
  activeSendSeq = startChatSeq;
  state.chatSending = true;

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

  try {
    const res = await fetch(apiUrl("persona/chat"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: targetPersonaId,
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
    if (state.currentId !== targetPersonaId || state.chatRequestSeq !== startChatSeq) {
      return;
    }
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);

    const fullChat = data.chat as ChatSessionState | undefined;
    const replies: ChatMessageItem[] = Array.isArray(data.replies) ? data.replies : [];
    const fullMessages = Array.isArray(fullChat?.messages) ? fullChat.messages : [];

    let baseCount = fullMessages.length - replies.length;
    if (replies.length > 1 && replies[0]?.id) {
      const firstReplyIdx = fullMessages.findIndex((m) => m.id === replies[0].id);
      if (firstReplyIdx >= 0 && firstReplyIdx <= fullMessages.length - replies.length) {
        baseCount = firstReplyIdx;
      }
    }

    if (
      fullChat &&
      replies.length > 1 &&
      baseCount >= 0 &&
      fullMessages.length >= baseCount + replies.length
    ) {
      state.chat = {
        ...fullChat,
        messages: fullMessages.slice(0, baseCount + 1),
      };
      renderUseChatStream({ enteringMsgIndex: baseCount });

      pendingFullChatAfterReveal = fullChat;
      pendingRevealTargetPersonaId = targetPersonaId;
      pendingRevealSeq = startChatSeq;

      for (let step = 1; step < replies.length; step++) {
        const isFinalStep = step === replies.length - 1;
        const timer = setTimeout(() => {
          if (state.currentId !== targetPersonaId || state.chatRequestSeq !== startChatSeq) {
            cancelPendingChatReveal();
            return;
          }
          if (isFinalStep) {
            state.chat = fullChat;
            pendingFullChatAfterReveal = null;
            pendingRevealTargetPersonaId = "";
            pendingRevealSeq = 0;
            activeRevealTimers = [];
          } else {
            state.chat = {
              ...fullChat,
              messages: fullMessages.slice(0, baseCount + step + 1),
            };
          }
          renderUseChatStream({ enteringMsgIndex: baseCount + step });
        }, step * BUBBLE_REVEAL_INTERVAL_MS);
        activeRevealTimers.push(timer);
      }
    } else {
      state.chat = fullChat || data.chat;
      const lastIdx = Array.isArray(state.chat?.messages) ? state.chat.messages.length - 1 : -1;
      renderUseChatStream(lastIdx >= 0 ? { enteringMsgIndex: lastIdx } : undefined);
    }
  } catch (err) {
    if (state.currentId !== targetPersonaId || state.chatRequestSeq !== startChatSeq) {
      return;
    }
    showError(`对话请求失败: ${toErrorMessage(err)}`);
    activeSendSeq = 0;
    restoreSendButtonState();
    await loadChatSession(targetPersonaId);
  } finally {
    if (state.currentId === targetPersonaId && state.chatRequestSeq === startChatSeq) {
      activeSendSeq = 0;
      restoreSendButtonState();
    }
  }
}

export async function resetChatSession() {
  const targetPersonaId = state.currentId;
  invalidatePendingChatActivity();
  state.expandedOsIds.clear();
  const resetSeq = state.chatRequestSeq;
  try {
    const res = await fetch(apiUrl("persona/chat"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: targetPersonaId, reset: true }),
    });
    const data = await res.json();
    if (state.currentId !== targetPersonaId || state.chatRequestSeq !== resetSeq) {
      return;
    }
    if (res.ok && data.chat) {
      state.expandedOsIds.clear();
      state.chat = data.chat;
      renderUseChatStream();
      showToast("会话已重置");
    }
  } catch (err) {
    if (state.currentId !== targetPersonaId || state.chatRequestSeq !== resetSeq) {
      return;
    }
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
