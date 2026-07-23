import { resolveSession } from "ema";
import { ensureEmaServer } from "@/server/ema-server";
import { toCoreActorId } from "@/server/ema-adapter/ids";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function toCoreConversationId(value: string): number | null {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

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

export async function PATCH(
  request: Request,
  context: { params: Promise<{ actorId: string; conversationId: string }> },
) {
  const { actorId, conversationId } = await context.params;
  const coreConversationId = toCoreConversationId(conversationId);
  if (coreConversationId === null) {
    return Response.json({ apiVersion: "v1beta1", ok: false, actorId }, { status: 404 });
  }
  const body = (await request.json().catch(() => ({}))) as {
    patch?: { name?: string; description?: string; allowProactive?: boolean };
  };
  const server = await ensureEmaServer();
  const current = await server.dbService.conversationDB.getConversation(coreConversationId);
  if (!current) {
    return Response.json({ apiVersion: "v1beta1", ok: false, actorId }, { status: 404 });
  }
  const updated = await server.controller.channel.updateWechatConversation(
    toCoreActorId(actorId),
    coreConversationId,
    {
      name: body.patch?.name ?? current.name,
      description: body.patch?.description ?? current.description,
      allowProactive: body.patch?.allowProactive ?? current.allowProactive,
    },
  );
  return Response.json({
    apiVersion: "v1beta1",
    ok: true,
    actorId,
    conversation: toWebConversation(updated),
  });
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ actorId: string; conversationId: string }> },
) {
  const { actorId, conversationId } = await context.params;
  const coreConversationId = toCoreConversationId(conversationId);
  if (coreConversationId === null) {
    return Response.json({ apiVersion: "v1beta1", ok: false, actorId }, { status: 404 });
  }
  const server = await ensureEmaServer();
  const ok = await server.controller.channel.deleteWechatConversation(
    toCoreActorId(actorId),
    coreConversationId,
  );
  return Response.json({ apiVersion: "v1beta1", ok, actorId, conversationId }, { status: ok ? 200 : 404 });
}
