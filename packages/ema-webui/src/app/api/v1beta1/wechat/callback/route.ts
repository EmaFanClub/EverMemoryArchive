import { ensureEmaServer } from "@/server/ema-server";
import { buildSession } from "ema";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface WechatCallbackPayload {
  actorId?: number | string;
  type?: "chat" | "group";
  uid?: string;
  speakerUid?: string;
  speakerName?: string;
  messageId?: string | number;
  text?: string;
  token?: string;
  time?: number;
}

export async function POST(request: Request) {
  const payload = (await request
    .json()
    .catch(() => ({}))) as WechatCallbackPayload;
  const actorId = Number(payload.actorId);
  const type = payload.type;
  const uid = payload.uid?.trim();
  const text = payload.text?.trim();
  if (!Number.isInteger(actorId) || actorId <= 0 || !type || !uid || !text) {
    return Response.json(
      { apiVersion: "v1beta1", ok: false, error: "invalid payload" },
      { status: 400 },
    );
  }

  const server = await ensureEmaServer();
  const config = await server.dbService.getActorChannelConfig(actorId);
  if (!config.wechat.enabled) {
    return Response.json(
      { apiVersion: "v1beta1", ok: false, error: "wechat disabled" },
      { status: 403 },
    );
  }
  if (config.wechat.token && payload.token !== config.wechat.token) {
    return Response.json(
      { apiVersion: "v1beta1", ok: false, error: "invalid token" },
      { status: 401 },
    );
  }

  const session = buildSession("wechat", type, uid);
  const result = await server.gateway.dispatchChannel(actorId, {
    kind: "chat",
    channel: "wechat",
    session,
    channelMessageId: String(payload.messageId ?? Date.now()),
    speaker: {
      session,
      uid: payload.speakerUid?.trim() || uid,
      name: payload.speakerName?.trim() || payload.speakerUid?.trim() || uid,
    },
    inputs: [{ type: "text", text }],
    time: payload.time,
  });

  if (
    result.ok &&
    typeof result.conversationId === "number" &&
    typeof result.msgId === "number"
  ) {
    await server.controller.chat.publishConversationMessage(
      result.conversationId,
      result.msgId,
    );
  }

  return Response.json(
    { apiVersion: "v1beta1", ...result },
    { status: result.ok ? 200 : 400 },
  );
}
