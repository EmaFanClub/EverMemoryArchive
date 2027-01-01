import type { CompanionRow } from "../workbenches/ema/ui/view.js";
import type { ChatMessageItem } from "./types.js";
import { studioView } from "./view.js";
import {
  type Desk,
  type RemotePartner,
  chatDesk,
  currentDesk,
  buttonById,
  editing,
  inspecting,
  showError,
  state,
  toErrorMessage,
  textAreaById,
} from "./state.js";

import { refreshCurrentSpending } from "./budget.js";
import { editFetch } from "./changes.js";
import { editScope, finishEdit } from "./panels.js";
import {
  beginStudioReply,
  connectStage,
  leaveStage,
  showStudioComment,
} from "./sound-stage.js";

let chatRead: AbortController | undefined;
let chatTimer: ReturnType<typeof setTimeout> | undefined;
let chatTag: string | undefined;
// In-flight desks only; null marks a reset.
const pending = new Map<string, typeof state.chat>();
// null is Teacher. The same actor id can appear on more than one machine.
const composer = () => state.desk == null ? state.desk : state.desk.key;
const drafts = new Map<string | null, string>();
type ChatRequest = { target: Desk; turnId: string; message: string };
// Only the last unresolved send in this tab is eligible for explicit retry.
const retryable = new Map<string, ChatRequest>();

function refreshSend(key: string | null) {
  state.chatSending = key !== null && pending.has(key);
  buttonById("btn-use-retry")?.remove();
  if (key === null) return;
  const button = buttonById("btn-use-send");
  if (!button) return;
  button.disabled = state.chatSending;
  button.setAttribute?.("aria-label", state.chatSending ? "正在回复…" : "发送");
  const request = retryable.get(key);
  if (!request || state.chatSending) return;
  const retry = document.createElement("button");
  retry.type = "button";
  retry.id = "btn-use-retry";
  retry.className = "btn btn-secondary btn-sm";
  retry.textContent = "核对并重试上条";
  retry.onclick = () => {
    if (retryable.get(key) === request) void submit(request, true);
  };
  button.before(retry);
}

export function teacherExample() {
  if (document.getElementById("step-teacher")?.classList?.contains("has-history")) return;
  return document.getElementById("modify-trigger")?.dataset?.prompt;
}

export function fillTeacherDraft(text: string | undefined): void {
  if (state.step !== "teacher" || composer() !== null || !text?.trim()) return;
  const input = textAreaById("use-chat-input");
  if (!input) return;
  input.focus();
  if (input.value) return;
  input.value = text;
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

// Keep unsent text in this tab only. A late reply cannot change the other composer's state.
export function switchComposer(id: string | null, remote?: RemotePartner) {
  const target = id === null ? null : chatDesk(id, remote);
  const previous = composer(), next = target?.key ?? null;
  if (previous === next) return;
  studioView.renderReceipt();
  stopChatRefresh();
  chatTag = undefined;
  const input = textAreaById("use-chat-input");
  if (input) {
    if (previous !== undefined) drafts.set(previous, input.value);
    input.value = drafts.get(next) ?? "";
    drafts.delete(next);
    input.placeholder = next === null ? teacherExample() || "给 Ema 发消息…" : "写消息…";
    input.setAttribute?.("aria-label", next === null ? "问 Ema" : "写消息");
  }
  state.desk = target;
  state.chat = next === null ? null : pending.get(next) ?? null;
  refreshSend(next);
}

export function stopChatRefresh() {
  clearTimeout(chatTimer);
  chatRead?.abort();
  chatRead = undefined;
}

function viewing(target: Desk) {
  return currentDesk()?.key === target.key && document.visibilityState === "visible" && !pending.has(target.key);
}

function readLater(target: Desk) {
  if (viewing(target)) chatTimer = setTimeout(() => void loadChatSession(target), 5000);
}

// One visible desk, one in-flight read. A validator belongs to its GET snapshot only.
export async function loadChatSession(target = currentDesk()): Promise<void> {
  if (!target || !viewing(target) || chatRead) return;
  clearTimeout(chatTimer);
  // A minimized workbench can keep its frame alive in a visible browser tab.
  if (window.frameElement?.checkVisibility?.({ visibilityProperty: true }) === false) return readLater(target);
  chatRead = new AbortController();
  const { signal } = chatRead;
  let repeat = true;
  try {
    const res = await fetch(target.chatUrl, {
      signal, mode: "same-origin", cache: "no-store", redirect: "error", headers: chatTag ? { "If-None-Match": chatTag } : {},
    });
    if (res.status === 304) return;
    repeat = res.status >= 500;
    if (!res.ok) throw Error();
    const data = await res.json();
    if (signal.aborted || !viewing(target)) return;
    if (!Array.isArray(data?.chat?.messages)) throw Error();
    chatTag = res.headers.get("ETag") ?? undefined;
    repeat = !!chatTag; // Never poll full histories on an older host.
    state.chat = data.chat;
    renderUseChatStream("refresh");
  } catch {
    // Keep the last snapshot on a transient failure.
    if (!signal.aborted && viewing(target) && !state.chat && !retryable.has(target.key))
      showError(target.machineId ? "无法读取远端对话，请检查 Penguin 连接。" : "无法读取对话，请重选伙伴。");
  } finally {
    if (!signal.aborted) {
      chatRead = undefined;
      if (repeat) readLater(target);
    }
  }
}

function toggleOs(id: string) {
  if (!id || state.step !== "use") return;
  if (!state.osToggleIds.delete(id)) state.osToggleIds.add(id);
  renderUseChatStream();
}

export function renderUseChatStream(mode?: "refresh") {
  const stream = document.getElementById("use-messages-stream");
  const target = currentDesk();
  if (!stream || !target) return;
  const follow = mode !== "refresh" || stream.scrollHeight - stream.clientHeight - stream.scrollTop < 48;

  const rows: CompanionRow[] = [];
  for (const m of state.chat?.messages ?? []) {
    const id = m.id ?? "";
    if (m.role === "user") {
      // Only the host's display label crosses into the view, never the external route or account.
      rows.push(m.byline
        ? { kind: "incoming", author: m.byline.name, source: m.byline.source, text: m.text }
        : { kind: "user", id, text: m.text });
      continue;
    }

    const own = m.role === "companion" && m.speaker === target.id;
    const text = m.text?.trim() ? m.text : "";
    // A historical acknowledgement is a note, never a line for playback.
    const action = own ? m.worldReceipt : undefined;
    const receipt = typeof action?.label === "string" && action.label
      ? (action.stage === "cancelled" ? "已停下" :
         action.stage === "started" ? "已开始" : action.stage === "completed" ? "已完成" :
         action.stage === "rejected" ? "未执行" : "未确认") + " · " + action.label : undefined;
    const hasOs = !!m.os?.trim();
    if (!text && !receipt && !hasOs) continue;
    const row: CompanionRow = { kind: "companion", id, text, receipt, hasOs, voice: !target.machineId && own && !!id && !!text };
    if (own && m.destination) row.destination = m.destination;
    // Per-message choices invert the current default. Never send collapsed text to the view.
    if (hasOs && (!target.machineId && state.showOsByDefault) !== state.osToggleIds.has(id)) row.os = m.os;
    rows.push(row);
  }
  studioView.renderCompanionThread(rows, {
    id: target.id,
    name: state.persona?.profile?.displayName || target.name,
    avatar: state.persona?.avatarDataUrl,
  }, toggleOs, !!pending.get(target.key));
  if (!target.machineId) connectStage(stream);
  if (follow && !editing() && !inspecting()) stream.scrollTop = stream.scrollHeight;
}

let teacherDraftEpoch = 0;

export function clearTeacherDraft() {
  ++teacherDraftEpoch;
  drafts.delete(null);
  const input = textAreaById("use-chat-input");
  if (composer() === null && input) input.value = "";
}

export function onTeacherRejected(draft: string) {
  const epoch = teacherDraftEpoch;
  return () => {
    if (epoch === teacherDraftEpoch) restoreDraft(null, draft);
  };
}

function restoreDraft(id: string | null, text: string) {
  if (id !== composer()) {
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
  const target = currentDesk(), text = rawText.trim();
  if (!text || !target) return;
  let turnId: string;
  try { turnId = newTurnId(); }
  catch {
    restoreDraft(target.key, text);
    return showError("无法生成消息编号，未发送。请换用支持安全随机数的浏览器。");
  }
  return submit({ target, message: text, turnId }, false);
}

async function submit(request: ChatRequest, retry: boolean) {
  const { target, message: text, turnId } = request;
  const { project, key } = target;
  if (currentDesk()?.key !== key || pending.has(key)) return;
  stopChatRefresh();
  retryable.delete(key);
  const narrate = retry || target.machineId ? undefined : beginStudioReply();
  const undoComment = retry || target.machineId ? undefined : showStudioComment(text);
  const before = state.chat;
  state.chat = retry ? before ?? { messages: [] } : {
    ...before, messages: [...before?.messages ?? [], { id: "temp_" + turnId, role: "user", speaker: "player", text }],
  };
  pending.set(key, state.chat);
  refreshSend(key);
  renderUseChatStream();
  let reply: ChatMessageItem | undefined;
  let unresolved = true, failed = false;
  try {
    const res = await fetch(target.chatUrl, {
      method: "POST", mode: "same-origin", redirect: "error", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectId: project, message: text, turnId }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      unresolved = data.state === "working" || data.state === "uncertain" || (!data.state && res.status >= 500);
      if (!retry && [400, 403, 404, 413, 422].includes(res.status)) restoreDraft(key, text);
      throw new Error(data.error || (data.state === "retired" ? "这条消息已随会话重置。" :
        data.state === "invalid" ? "消息格式不正确，未发送。" : "未取得完整回执，请先核对对话记录。"));
    }
    if (!data?.success || !Array.isArray(data.chat?.messages)) throw new Error("未收到有效回执。");
    unresolved = false;
    if (currentDesk()?.key !== key) return;
    chatTag = undefined;
    state.chat = data.chat;
    if (!data.recovered && data.reply?.text?.trim()) reply = data.reply;
    if (!target.machineId) refreshCurrentSpending();
  } catch (err) {
    failed = true;
    if (unresolved) retryable.set(key, request);
    if (currentDesk()?.key !== key) return;
    state.chat = before;
    undoComment?.();
    showError(unresolved ? "尚未确认上条消息。可核对并重试；直接发送将作为新消息。" : toErrorMessage(err));
  } finally {
    pending.delete(key);
    if (composer() === key) {
      refreshSend(key);
      renderUseChatStream();
      narrate?.(reply);
    }
    if (failed) void loadChatSession(target);
    else readLater(target);
  }
}

export async function resetChatSession() {
  const scope = editScope();
  if (scope?.action !== "reset" || !scope.persona || scope.persona !== state.currentId) return;
  const { persona: targetId, signal } = scope;
  const target = chatDesk(targetId);
  if (state.chatSending || pending.has(target.key)) return showError("请等当前回复结束再重置。");
  if (state.step === "use") leaveStage();
  stopChatRefresh();
  pending.set(target.key, null);
  if (composer() === target.key) refreshSend(target.key);
  try {
    const res = await editFetch(target.chatUrl, { method: "DELETE" });
    const data = await res.json();
    if (!res.ok || !data?.success || !Array.isArray(data.chat?.messages)) throw new Error(data?.error || "未取得重置结果。");
    retryable.delete(target.key);
    if (signal.aborted || targetId !== state.currentId) return;
    chatTag = undefined;
    state.osToggleIds.clear();
    state.chat = data.chat;
    if (state.step === "use") {
      studioView.renderReceipt();
      renderUseChatStream();
    }
    finishEdit(signal);
  } catch (err) {
    if (!signal.aborted && targetId === state.currentId) showError(toErrorMessage(err));
  } finally {
    pending.delete(target.key);
    if (composer() === target.key) refreshSend(target.key);
    readLater(target);
  }
}
