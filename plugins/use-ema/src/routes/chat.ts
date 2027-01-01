import { hash } from "node:crypto";
import { getPersonaChatState, resetChat } from "@prism-shadow/ema-actor/chat.js";
import { privateTurn, roomReceipt, RoomReceiptError } from "@prism-shadow/ema-actor/private-chat.js";
import { chatHistory } from "@prism-shadow/ema-cognition/speaker.js";
import { assertSafeId, SAFE_SEGMENT_RE, toErrorMessage } from "@prism-shadow/ema-core/config.js";
import { readStudioModel } from "@prism-shadow/ema-penguin/studio-store.js";
import { personaExists, resolveTargetPersonaId } from "@prism-shadow/ema-persona/store.js";
import { ActorStoreError } from "@prism-shadow/ema-transcript/reader.js";
import { edit, invalid } from "./edits.js";
import type { OperationContext, Routes, WorkbenchResponse } from "./types.js";

async function receipt({ body, dataRoot, actors, onMotion, host, globalCfg }: OperationContext) {
  try {
    return { status: 200, body: await roomReceipt(body, { dataRoot, actors }, onMotion, host, globalCfg) };
  } catch (err) {
    if (err instanceof RoomReceiptError)
      return { status: err.reason === "missing" ? 404 : 400, body: { state: "invalid" } };
    return { status: 503, body: { state: "uncertain" } };
  }
}

function chatError(err: unknown, sending = false) {
  if (err instanceof ActorStoreError) return { status: err.status, body: { error: err.message, code: err.code } };
  const error = toErrorMessage(err);
  return { status: !sending ? 400 : error.includes("not found") ? 404 : error.includes("Invalid") ? 400 : 500, body: { error } };
}

async function chat(ctx: OperationContext): Promise<WorkbenchResponse> {
  const { studio, globalCfg, host, dataRoot, actors } = ctx;
  const { personasDir } = globalCfg;
  const read = ctx.method === "GET";
  const b = ctx.body as {
    id?: string; message?: string; text?: string; turnId?: string; room?: unknown;
    reset?: boolean; action?: string; provider?: string; modelId?: string; projectId?: string;
  };
  if (ctx.studioEdit && (typeof b.id !== "string" || !SAFE_SEGMENT_RE.test(b.id) ||
      (b.reset !== true && b.action !== "reset"))) return invalid();
  const target = resolveTargetPersonaId(read ? ctx.query.id : b.id, personasDir);
  if (!target) return read ? { status: 404, body: { error: "No persona found." } }
    : { status: 400, body: { error: "Missing required 'id' parameter." } };
  try {
    const id = assertSafeId(target, "persona id");
    if (!personaExists(id, personasDir)) return { status: 404, body: { error: `Persona '${id}' not found.` } };
    if (read) {
      const headers = { "Cache-Control": "private, no-store", ETag: "" };
      const saved = getPersonaChatState(id, personasDir, version => {
        headers.ETag = 'W/"' + hash("sha256", version) + '"';
        return headers.ETag === ctx.headers?.["if-none-match"];
      });
      return saved ? { status: 200, headers, body: { success: true, chat: chatHistory(saved) } } : { status: 304, headers };
    }
    if (b.reset || b.action === "reset") return edit(ctx, "reset", id, async () => {
      try {
        const cleared = await resetChat(id, personasDir);
        return { status: 200, body: { success: true, chat: chatHistory(cleared) }, change: { summary: "已重置会话" } };
      } catch (error) { return chatError(error); }
    });
    const words = b.message || b.text;
    if (typeof words !== "string" || !words.trim()) return { status: 400, body: { error: "Missing required 'message' parameter." } };
    const fromRoom = b.room != null;
    if (b.turnId !== undefined && (typeof b.turnId !== "string" || fromRoom || typeof b.id !== "string" ||
        !b.id.trim() || typeof b.projectId !== "string" || !SAFE_SEGMENT_RE.test(b.projectId)))
      return { status: 400, body: { state: "invalid" } };
    const model = studio && !fromRoom && !b.provider && !b.modelId && (!b.projectId || b.projectId === studio.projectId)
      ? readStudioModel(globalCfg, studio, id) : null;
    const { receipt, result } = await privateTurn(id, words.trim(), host, b.turnId, {
      room: b.room, fromRoom, provider: model?.provider ?? b.provider, modelId: model?.modelId ?? b.modelId,
      projectId: b.projectId, runtime: { dataRoot, actors }, globalCfg,
    });
    if (receipt && receipt.state !== "done") {
      const { state } = receipt;
      const status = state === "invalid" ? 400 : state === "uncertain" ? 503 : state === "failed" ? 500 : 409;
      return { status, body: { state } };
    }
    return { status: 200, body: { success: true, ...result, chat: result && chatHistory(result.chat), recovered: receipt?.recovered } };
  } catch (error) { return chatError(error, !read); }
}

export const chatRoutes = {
  "GET /persona/chat": chat,
  "POST /persona/chat": { edit: true, handle: chat },
  "POST /persona/chat/receipt": { motion: true, handle: receipt },
} satisfies Routes;
