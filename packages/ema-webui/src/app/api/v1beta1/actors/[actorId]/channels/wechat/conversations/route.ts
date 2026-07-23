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
  const conversations = await server.controller.channel.listWechatConversations(
    toCoreActorId(actorId),
  );
  return Response.json({
    apiVersion: "v1beta1",
    actorId,
    conversations: conversations.map(toWebConversation).filter((item): item is NonNullable<ReturnType<typeof toWebConversation>> => Boolean(item)),
  });
}

export async function POST(
  request: Request,
  context: { params: Promise<{ actorId: string }> },
) {
  const { actorId } = await context.params;
  const body = (await request.json().catch(() => ({}))) as {
    conversation?: {
      type?: "chat" | "group";
      uid?: string;
      name?: string;
      description?: string;
      allowProactive?: boolean;
    };
  };
  const conversation = body.conversation;
  if (!conversation?.type || !conversation.uid || !conversation.name) {
    return Response.json(
      { apiVersion: "v1beta1", ok: false, actorId, error: "invalid conversation" },
      { status: 400 },
    );
  }
  const server = await ensureEmaServer();
  const created = await server.controller.channel.addWechatConversation(
    toCoreActorId(actorId),
    {
      type: conversation.type,
      uid: conversation.uid,
      name: conversation.name,
      description: conversation.description ?? "",
      allowProactive: conversation.allowProactive === true,
    },
  );
  return Response.json({
    apiVersion: "v1beta1",
    ok: true,
    actorId,
    conversation: toWebConversation(created),
  });
}
