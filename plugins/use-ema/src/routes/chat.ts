import { hash } from "node:crypto";
import { getPersonaChatState, resetChat } from "@prism-shadow/ema-actor/chat.js";
import { privateTurn, roomReceipt, RoomReceiptError } from "@prism-shadow/ema-actor/private-chat.js";
import { chatHistory } from "@prism-shadow/ema-cognition/speaker.js";
import { SAFE_SEGMENT_RE, toErrorMessage } from "@prism-shadow/ema-core/config.js";
import { readStudioModel } from "@prism-shadow/ema-penguin/studio-store.js";
import { personaExists } from "@prism-shadow/ema-persona/store.js";
import { ActorStoreError } from "@prism-shadow/ema-transcript/reader.js";
import { edit, invalid } from "./edits.js";
import { speakBubble } from "./voice.js";
import type { OperationContext, Routes } from "./types.js";

async function receipt({ params, method, query, body, dataRoot, actors, onMotion, host, globalCfg }: OperationContext) {
  const headers = { "Cache-Control": "private, no-store" };
  if ("op" in body || "op" in query) return { status: 400, headers, body: { state: "invalid" } };
  const send = method === "PUT" ? { message: body.message, room: body.room, channel: body.channel, onMotion } : undefined;
  try {
    const result = await roomReceipt(params.id, params.turnId, (send ? body : query).projectId, { dataRoot, actors }, send, host, globalCfg);
    return { status: 200, headers, body: result };
  } catch (err) {
    if (err instanceof RoomReceiptError)
      return { status: err.reason === "missing" ? 404 : 400, headers, body: { state: "invalid" } };
    return { status: 503, headers, body: { state: "uncertain" } };
  }
}

function chatError(err: unknown, sending = false) {
  if (err instanceof ActorStoreError) return { status: err.status, body: { error: err.message, code: err.code } };
  const error = toErrorMessage(err);
  return { status: !sending ? 400 : error.includes("not found") ? 404 : error.includes("Invalid") ? 400 : 500, body: { error } };
}

const missing = (id: string) => ({ status: 404, body: { error: `Persona '${id}' not found.` } });

function history({ params: { id }, globalCfg: { personasDir }, headers: request }: OperationContext) {
  if (!personaExists(id, personasDir)) return missing(id);
  const headers = { "Cache-Control": "private, no-store", ETag: "" };
  try {
    const saved = getPersonaChatState(id, personasDir, version => {
      headers.ETag = 'W/"' + hash("sha256", version) + '"';
      return headers.ETag === request?.["if-none-match"];
    });
    return saved ? { status: 200, headers, body: { success: true, chat: chatHistory(saved) } } : { status: 304, headers };
  } catch (error) { return chatError(error); }
}

function reset(ctx: OperationContext) {
  const { params: { id }, globalCfg: { personasDir } } = ctx;
  if (Object.keys(ctx.body).length) return invalid();
  if (!personaExists(id, personasDir)) return missing(id);
  return edit(ctx, "reset", id, async () => {
    try {
      const cleared = await resetChat(id, personasDir);
      return { status: 200, body: { success: true, chat: chatHistory(cleared) }, change: { summary: "已重置会话" } };
    } catch (error) { return chatError(error); }
  });
}

async function send({ params: { id }, body, studio, globalCfg, host, dataRoot, actors }: OperationContext) {
  if (!personaExists(id, globalCfg.personasDir)) return missing(id);
  const { message, turnId, room, provider, modelId, projectId } = body;
  if ("reset" in body || "action" in body || typeof message !== "string" || !message.trim())
    return { status: 400, body: { error: "Invalid message." } };
  const fromRoom = room != null;
  if ((provider !== undefined && typeof provider !== "string") || (modelId !== undefined && typeof modelId !== "string") ||
      (projectId !== undefined && typeof projectId !== "string") ||
      (turnId !== undefined && (typeof turnId !== "string" || fromRoom || !projectId || !SAFE_SEGMENT_RE.test(projectId))))
    return { status: 400, body: { state: "invalid" } };
  try {
    const model = studio && !fromRoom && !provider && !modelId && (!projectId || projectId === studio.projectId)
      ? readStudioModel(globalCfg, studio, id) : null;
    const { receipt, result } = await privateTurn(id, message.trim(), host, turnId, {
      room, fromRoom, provider: model?.provider ?? provider, modelId: model?.modelId ?? modelId,
      projectId, runtime: { dataRoot, actors }, globalCfg,
    });
    if (!receipt || receipt.state === "done")
      return { status: 200, body: { success: true, ...result, chat: result && chatHistory(result.chat), recovered: receipt?.recovered } };
    const { state } = receipt;
    return { status: state === "invalid" ? 400 : state === "uncertain" ? 503 : state === "failed" ? 500 : 409, body: { state } };
  } catch (error) { return chatError(error, true); }
}

export const chatRoutes = {
  "GET /personas/:id/messages": history,
  "POST /personas/:id/messages": send,
  "DELETE /personas/:id/messages": { edit: true, handle: reset },
  "GET /personas/:id/turns/:turnId": receipt,
  "PUT /personas/:id/turns/:turnId": { motion: true, handle: receipt },
  "POST /personas/:id/messages/:messageId/playback": { studioOnly: true, handle: speakBubble },
} satisfies Routes;
