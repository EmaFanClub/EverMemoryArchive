import { resolveSession } from "ema";
import { ensureEmaServer } from "@/server/ema-server";
import { toCoreActorId } from "@/server/ema-adapter/ids";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function toWebConversation(conversation: { id?: number; session: string; name: string; description: string; allowProactive?: boolean }) {
  const session = resolveSession(conversation.session);
  if (!session || session.channel !== "wechat" || (session.type !== "chat" && session.type !== "group")) {
    return null;
  }
  return {
    id: String(conversation.id),
    type: session.type,
    uid: session.uid,
    name: conversation.name,
    description: conversation.description,
    allowProactive: conversation.allowProactive === true,
  };
}

export async function GET(
  _request: Request,
  context: { params: Promise<{ actorId: string }> },
) {
  const { actorId } = await context.params;
  const server = await ensureEmaServer();
  const coreActorId = toCoreActorId(actorId);
  const [channelConfig, conversations, connection] = await Promise.all([
    server.dbService.getActorChannelConfig(coreActorId),
    server.controller.channel.listWechatConversations(coreActorId),
    server.controller.channel.getWechatConnectionState(coreActorId),
  ]);
  return Response.json({
    apiVersion: "v1beta1",
    actorId,
    config: {
      ...channelConfig.wechat,
      conversations: conversations
        .map(toWebConversation)
        .filter((item): item is NonNullable<ReturnType<typeof toWebConversation>> => Boolean(item)),
    },
    connection,
  });
}

export async function PUT(
  request: Request,
  context: { params: Promise<{ actorId: string }> },
) {
  const { actorId } = await context.params;
  const body = (await request.json().catch(() => ({}))) as {
    config?: { baseUrl?: string; token?: string };
  };
  const server = await ensureEmaServer();
  const saved = await server.controller.channel.saveWechatConnectionConfig(
    toCoreActorId(actorId),
    {
      baseUrl: body.config?.baseUrl ?? "",
      token: body.config?.token ?? "",
    },
  );
  return Response.json({ apiVersion: "v1beta1", ok: true, actorId, config: saved });
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ actorId: string }> },
) {
  const { actorId } = await context.params;
  const body = (await request.json().catch(() => ({}))) as { enabled?: boolean };
  const server = await ensureEmaServer();
  const coreActorId = toCoreActorId(actorId);
  const saved = await server.controller.channel.setWechatEnabled(
    coreActorId,
    body.enabled === true,
  );
  const connection = await server.controller.channel.getWechatConnectionState(coreActorId);
  return Response.json({
    apiVersion: "v1beta1",
    ok: true,
    actorId,
    config: saved,
    connection,
  });
}
