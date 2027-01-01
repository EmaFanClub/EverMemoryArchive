import * as path from "node:path";
import { privateOrigin } from "@prism-shadow/ema-world/settings.js";
import type { SightReceipt } from "@prism-shadow/ema-world/scene";
import { asRecord, assertSafeId, resolveEmaConfig, SAFE_SEGMENT_RE, toErrorMessage,
  type UseEmaRuntimeOptions, type WorkbenchContext, type WorkbenchHost, type WorkbenchRoutes } from "../shared.js";
import { sendPersonaChatMessage } from "../studio-chat.js";
import { ChatArchiveError, chatStore, enqueueCompanionTurn, readStudioChat, resetPersonaChatState, studioChat } from "../services/chat-session.js";
import { personaExists, resolveTargetPersonaId } from "../services/persona-store.js";
import { turnReceipt } from "../services/turn-receipts.js";
import { edit, invalid } from "./studio-edits.js";
import { readStudioModel } from "./studio-model.js";

// The paired Room calls this operation directly. A status probe cannot send,
// create a greeting, call a model, consume a voice or emit motion.
class MissingCompanion extends Error {}
class InvalidTurn extends Error {}
export async function roomReceipt(input: unknown, runtime: UseEmaRuntimeOptions,
  onMotion?: (motion: object) => void, host?: WorkbenchHost, globalCfg = resolveEmaConfig(runtime)) {
  const { id, projectId, turnId, op, message, room, channel } = asRecord(input);
  if (typeof id !== "string" || !id || typeof turnId !== "string" ||
      typeof projectId !== "string" || !projectId || (op !== "status" && op !== "send") ||
      (op === "send" && (typeof message !== "string" || !message.trim() || message.length > 480))) throw new InvalidTurn();
  const actor = assertSafeId(id, "persona id");
  const project = assertSafeId(projectId, "projectId");
  const { personasDir } = globalCfg;
  if (!personaExists(actor, personasDir)) throw new MissingCompanion();
  const words = op === "send" ? (message as string).trim() : undefined;
  let eyes: SightReceipt | undefined;
  const { receipt } = await privateTurn(personasDir, actor, "hd0", project, turnId, words, key =>
    sendPersonaChatMessage(actor, words!, host, personasDir, {
      projectId: project, room, fromRoom: true, runtime, globalCfg, receiptKey: key, onMotion,
      ...(channel ? { viewChannel: { channel, turn: turnId, report: (v: SightReceipt) => { eyes = v; } } } : {}),
    }));
  return { ...receipt, turnId, version: 1, ...(eyes && receipt.state === "done" && !receipt.recovered && { eyes }) };
}

async function receipt(ctx: WorkbenchContext) {
  try {
    return { status: 200, body: await roomReceipt(ctx.body, ctx.runtime, ctx.onMotion, ctx.host, ctx.globalCfg) };
  } catch (err) {
    if (err instanceof InvalidTurn || err instanceof MissingCompanion)
      return { status: err instanceof MissingCompanion ? 404 : 400, body: { state: "invalid" } };
    return { status: 503, body: { state: "uncertain" } };
  }
}

function chatError(err: unknown, sending = false) {
  if (err instanceof ChatArchiveError) return { status: err.status, body: { error: err.message, code: err.code } };
  const error = toErrorMessage(err);
  return { status: !sending ? 400 : error.includes("not found") ? 404 : error.includes("Invalid") ? 400 : 500, body: { error } };
}

function read({ query, personasDir, headers }: WorkbenchContext) {
  const target = resolveTargetPersonaId(query.id, personasDir);
  if (!target) return { status: 404, body: { error: "No persona found." } };
  try {
    const id = assertSafeId(target, "persona id");
    if (!personaExists(id, personasDir)) return { status: 404, body: { error: `Persona '${id}' not found.` } };
    return readStudioChat(id, personasDir, headers?.["if-none-match"]);
  } catch (error) { return chatError(error); }
}

async function write(ctx: WorkbenchContext) {
  const { personasDir, studio, globalCfg, runtime, host } = ctx;
  const b = (ctx.body ?? {}) as {
    id?: string; message?: string; text?: string; turnId?: string; room?: unknown;
    reset?: boolean; action?: string; provider?: string; modelId?: string; projectId?: string;
  };
  if (ctx.studioEdit && (typeof b.id !== "string" || !SAFE_SEGMENT_RE.test(b.id) ||
      (b.reset !== true && b.action !== "reset"))) return invalid();
  const target = resolveTargetPersonaId(b.id, personasDir);
  if (!target) return { status: 400, body: { error: "Missing required 'id' parameter." } };
  let id: string;
  try { id = assertSafeId(target, "persona id"); } catch (error) { return chatError(error); }
  if (!personaExists(id, personasDir)) return { status: 404, body: { error: `Persona '${id}' not found.` } };
  if (b.reset || b.action === "reset") {
    return edit(ctx, "reset", id, async () => {
      try {
        const chat = await enqueueCompanionTurn(id, async () => resetPersonaChatState(id, personasDir), personasDir);
        return { status: 200, body: { success: true, chat: studioChat(chat) }, change: { summary: "已重置会话" } };
      } catch (error) { return chatError(error); }
    });
  }
  const words = b.message || b.text;
  if (typeof words !== "string" || !words.trim()) return { status: 400, body: { error: "Missing required 'message' parameter." } };
  const text = words.trim();
  const send = (receiptKey?: string) => {
    const model = studio && b.room == null && !b.provider && !b.modelId && (!b.projectId || b.projectId === studio.projectId)
      ? readStudioModel(globalCfg, studio, id) : null;
    return sendPersonaChatMessage(id, text, host, personasDir, {
      receiptKey, room: b.room, fromRoom: b.room != null, provider: model?.provider ?? b.provider,
      modelId: model?.modelId ?? b.modelId, projectId: b.projectId, runtime, globalCfg,
    });
  };
  try {
    if (b.turnId === undefined) {
      const result = await send();
      return { status: 200, body: { success: true, ...result, chat: studioChat(result.chat) } };
    }
    if (typeof b.turnId !== "string" || b.room != null || typeof b.id !== "string" || !b.id.trim() ||
        typeof b.projectId !== "string" || !b.projectId || assertSafeId(b.projectId, "projectId") !== b.projectId)
      return { status: 400, body: { state: "invalid" } };
    const { receipt, result } = await privateTurn(personasDir, id, "webui", b.projectId, b.turnId, text, send);
    if (receipt.state !== "done") {
      const { state } = receipt;
      const status = state === "invalid" ? 400 : state === "uncertain" ? 503 : state === "failed" ? 500 : 409;
      return { status, body: { state } };
    }
    return { status: 200, body: { success: true, ...result, chat: result && studioChat(result.chat), recovered: receipt.recovered } };
  } catch (error) { return chatError(error, true); }
}

export const chatRoutes = {
  "GET /persona/chat": read,
  "POST /persona/chat": { edit: true, handle: write },
  "POST /persona/chat/receipt": { motion: true, handle: receipt },
} satisfies WorkbenchRoutes;

// A claim alone cannot supply a reply; only an adjacent pair can.
type ChatResult = Awaited<ReturnType<typeof sendPersonaChatMessage>>;
async function privateTurn(
  personasDir: string, id: string, source: "webui" | "hd0", project: string,
  turnId: string, words: string | undefined, send: (key: string) => Promise<ChatResult>,
) {
  // Preserve the Room nonce namespace, even for speech without a scene.
  const scope = (source === "hd0" ? "studio:" : "webui:") + project;
  const store = chatStore(path.join(personasDir, id));
  const say = (reply: ChatResult["reply"]) => reply.text ?? "";
  let result: ChatResult | undefined;
  const read = ({ pair, chat }: ReturnType<typeof store.turn>) => {
    if (!pair) return;
    const [input, reply] = pair, origin = privateOrigin(input.world, input.channel);
    if (input.role !== "user" || reply.role !== "companion" || reply.speaker !== id ||
        reply.world !== input.world || reply.channel !== input.channel ||
        (origin !== source && !(source === "hd0" && origin === "studio"))) return;
    if (chat) result = { chat, reply };
    return say(reply);
  };
  const receipt = await turnReceipt(store, scope, turnId, words, read, async key => {
    result = await send(key);
    const { reply, motion } = result;
    return { say: say(reply), motion, voiceId: reply.text?.trim() ? reply.id : undefined };
  }, source === "webui" ? "chat" : "pair");
  return { receipt, result };
}
