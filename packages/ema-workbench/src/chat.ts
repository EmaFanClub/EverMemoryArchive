import { hash } from "node:crypto";
import { join } from "node:path";
import { ActorReader, ActorStoreError } from "@prism-shadow/ema-transcript/reader.js";
import { privateOrigin } from "@prism-shadow/ema-world/settings.js";
import { worldSpeaker } from "@prism-shadow/ema-cognition/speaker.js";
import { assertSafeId, SAFE_SEGMENT_RE, toErrorMessage } from "@prism-shadow/ema-core/config.js";
import type { ChatContext, WorkbenchRoutes } from "./workbench.js";
import { privateTurn, roomReceipt, RoomReceiptError, sendPersonaChatMessage } from "@prism-shadow/ema-actor/private-chat.js";
import {
  emptyChat, enqueueCompanionTurn, resetPersonaChatState,
  type PersonaChatMessage, type PersonaChatSession,
} from "@prism-shadow/ema-actor/chat.js";
import { personaExists, resolveTargetPersonaId } from "@prism-shadow/ema-persona/store.js";
import { edit, invalid } from "./edits.js";
import { readStudioModel } from "./model.js";

// A display label is not proof of identity. Never write it into the actor's log.
function studioChannel(world: string, channel: string) {
  if (world === "qqbot")
    return channel.startsWith("qqbot:group:") ? "QQ 群聊" : channel.startsWith("qqbot:c2c:") ? "QQ 私聊" : "QQ";
  return world === "web" ? "网页" : world === "bilibili" ? "哔哩哔哩" : world === "channel" ? "频道" : "外部";
}

export function studioSource(m: PersonaChatMessage) {
  const world = typeof m.world === "string" ? m.world : "";
  const channel = typeof m.channel === "string" ? m.channel : "";
  const origin = privateOrigin(world, channel);
  if (origin || (!world && !channel && m.speaker === "player" && (!m.senderId || m.senderId === "player"))) {
    return { source: origin === "hd0" ? "Room" : origin === "webui" ? "工坊" : "本地对话" };
  }
  const sender = typeof m.senderId === "string" ? m.senderId : undefined;
  const name = worldSpeaker(world, channel, sender, m.senderName);
  const source = studioChannel(channel.startsWith("qqbot:") ? "qqbot" : world, channel);
  return { name, source };
}

function studioChat(chat: PersonaChatSession) {
  const messages = chat.messages.map(m => {
    if (m.role === "companion") {
      // A confirmed post carries both fields. Never infer its audience from a nearby letter.
      const { world, channel } = m;
      const destination = m.speaker === chat.personaId && typeof world === "string" && world &&
        typeof channel === "string" && channel && !privateOrigin(world, channel)
        ? studioChannel(world, channel) : undefined;
      return { ...m, destination };
    }
    if (m.role !== "user") return m;
    const byline = studioSource(m);
    return byline.name ? { ...m, byline } : m;
  });
  const { personaId, agentId, title, updatedAt } = chat;
  return { personaId, agentId, title, updatedAt, messages };
}

async function receipt(ctx: ChatContext) {
  try {
    return { status: 200, body: await roomReceipt(ctx.body, ctx, ctx.onMotion, ctx.host, ctx.globalCfg) };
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

function read({ query, globalCfg: { personasDir }, headers: request }: ChatContext) {
  const target = resolveTargetPersonaId(query.id, personasDir);
  if (!target) return { status: 404, body: { error: "No persona found." } };
  try {
    const id = assertSafeId(target, "persona id");
    if (!personaExists(id, personasDir)) return { status: 404, body: { error: `Persona '${id}' not found.` } };
    const store = new ActorReader<PersonaChatMessage>(join(personasDir, id));
    const headers = { "Cache-Control": "private, no-store", ETag: "" };
    const unchanged = (version: string) => {
      headers.ETag = 'W/"' + hash("sha256", version) + '"';
      return headers.ETag === request?.["if-none-match"];
    };
    let chat = store.read(unchanged);
    if (!chat && !headers.ETag) {
      chat = emptyChat(store.directory);
      if (unchanged(JSON.stringify([store.instance, id, chat.title]))) chat = undefined;
    }
    return chat ? { status: 200, headers, body: { success: true, chat: studioChat(chat) } } : { status: 304, headers };
  } catch (error) { return chatError(error); }
}

async function write(ctx: ChatContext) {
  const { studio, globalCfg, host } = ctx;
  const { personasDir } = globalCfg;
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
      receiptKey, room: b.room, provider: model?.provider ?? b.provider,
      modelId: model?.modelId ?? b.modelId, projectId: b.projectId, runtime: ctx, globalCfg,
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
