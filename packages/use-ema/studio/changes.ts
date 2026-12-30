import type { StudioEditAction, StudioResult } from "../workbenches/ema/ui/view.js";
import { editScope, finishEdit } from "./panels.js";
import { apiUrl } from "./state.js";
import { studioView } from "./view.js";

type Desk = { userId: string; sessionId?: string };
type Pin = { turn: string; target: string; id: string; editAction: StudioEditAction };
export type ReceiptKey = Required<Desk> & Pin;
export type Receipt = Pin & { name: string; seq?: number; result?: StudioResult };
export type ReceiptList = { receipts: Receipt[]; count: number; through: number; summary: string };

// Only an already open Teacher desk. Hand edits never start a session.
let desk: Desk | undefined;
export function setEditSession(session?: Desk) {
  desk = session && { userId: session.userId, sessionId: session.sessionId };
}

const local = { credentials: "same-origin", mode: "same-origin", redirect: "error", cache: "no-store" } as const;
const unavailable = "无法核对工坊记录，请刷新后再检查。";

async function records(query: string, body?: object) {
  const res = await fetch(apiUrl("studio/receipts") + query, {
    ...local,
    ...(body && { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  });
  if (res.status === 409) throw Error("这项操作已处理或正在保存，请刷新后核对。");
  if (!res.ok) throw Error(unavailable);
  return res.json();
}

export async function readReceipts(sessionId?: string, userId?: string, mode: boolean | "brief" = false): Promise<ReceiptList> {
  const query = new URLSearchParams();
  if (sessionId) query.set("sessionId", sessionId);
  if (userId) query.set("userId", userId);
  if (mode) query.set(mode === "brief" ? "brief" : "recent", "1");
  const data = await records(query.size ? "?" + query : "");
  if (!Array.isArray(data?.receipts) || typeof data.summary !== "string" ||
      !Number.isSafeInteger(data.count) || !Number.isSafeInteger(data.through)) throw Error(unavailable);
  return data;
}

export async function lastStudioEdit(id: string): Promise<StudioResult | undefined> {
  const data = await records("?personaId=" + encodeURIComponent(id)).catch(() => null);
  return data?.last;
}

async function decide(action: "pin" | "cancel", key: ReceiptKey): Promise<Receipt> {
  const { userId, sessionId, turn, target, id, editAction } = key;
  const receipt = (await records("", { action, userId, sessionId, turn, target, id, editAction }))?.receipt;
  if (receipt?.turn !== turn || receipt.target !== target || receipt.editAction !== editAction ||
      (receipt.id !== id && (id || receipt.result?.state !== "saved")) ||
      (action === "cancel" && !receipt.result)) throw Error(unavailable);
  return receipt;
}
export const pinReceipt = (key: ReceiptKey) => decide("pin", key);
export const cancelReceipt = (key: ReceiptKey) => decide("cancel", key);
export async function ackReceipts(through: number, userId: string, sessionId?: string): Promise<void> {
  if (!(await records("", { action: "ack", through, userId, sessionId }))?.ok) throw Error(unavailable);
}

// This is the controller's real mutation. Only its server-side handler can
// issue a saved result. Do not consume the body or replay an uncertain write.
export async function editFetch(input: string, init: RequestInit, independent?: "manual" | "inspector"): Promise<Response> {
  const base = apiUrl("");
  if (!input.startsWith(base) || !/^[a-zA-Z0-9/_-]+$/.test(input.slice(base.length).split("?")[0]) ||
      !["POST", "PUT", "PATCH", "DELETE"].includes(init.method ?? "")) throw Error("无效的工坊操作。");
  // The inspector may be above an unrelated draft. Never attach its receipt to that draft.
  const editor = editScope(), session = desk;
  const scope = independent === "inspector" ? undefined : editor, anchor = scope?.anchor;
  // A project-wide change in a companion's panel is not the proposed binding.
  const key = independent ? undefined : anchor?.proposal;
  const verify = () => {
    if (editor !== editScope() || scope?.signal.aborted || init.signal?.aborted || desk !== session ||
        anchor?.signal.aborted || (key && (scope?.action !== key.editAction || (scope.persona ?? "") !== key.id ||
          (session && (key.sessionId !== session.sessionId || key.userId !== session.userId)))))
      throw Error("编辑对象或会话已变化，请重新核对。");
  };
  verify();
  if (scope?.busy || scope?.result) throw Error("此操作正在处理，请勿重复提交。");
  if (scope) scope.busy = true;
  try {
    if (anchor) {
      await anchor.check();
      verify();
    }
    const requestId = crypto.randomUUID();
    const metadata = key ? {
      requestId, userId: key.userId,
      proposal: { sessionId: key.sessionId, turn: key.turn, id: key.id, target: key.target, editAction: key.editAction },
    } : { requestId, ...session };
    const headers = new Headers(init.headers);
    headers.set("X-Ema-Edit", encodeURIComponent(JSON.stringify(metadata)));
    const res = await fetch(input, { ...init, ...local, headers });
    verify();
    const saved = res.headers.get("X-Ema-Edit");
    if ((scope || independent === "inspector") && res.ok && saved) {
      const result = JSON.parse(decodeURIComponent(saved));
      if (result?.state !== "saved" || typeof result.text !== "string") throw Error(unavailable);
      if (!scope || (independent && anchor)) studioView.renderReceipt(result);
      else scope.result = result;
      if (res.headers.get("X-Ema-Replayed") === "1") {
        // A recovered receipt has no new domain payload for the controller.
        if (scope?.result) finishEdit(scope.signal);
        throw Error("上次操作已保存，请刷新核对。");
      }
    }
    return res;
  } finally {
    if (scope) scope.busy = false;
  }
}
