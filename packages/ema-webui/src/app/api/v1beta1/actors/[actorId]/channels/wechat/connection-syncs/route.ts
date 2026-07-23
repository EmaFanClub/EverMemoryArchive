import { ensureEmaServer } from "@/server/ema-server";
import { toCoreActorId } from "@/server/ema-adapter/ids";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ actorId: string }> },
) {
  const { actorId } = await context.params;
  const body = (await request.json().catch(() => ({}))) as { reason?: string };
  const server = await ensureEmaServer();
  const coreActorId = toCoreActorId(actorId);
  const connection = body.reason === "retry"
    ? await server.controller.channel.restartWechat(coreActorId)
    : await server.controller.channel.publishWechatStatus(coreActorId);
  return Response.json({ apiVersion: "v1beta1", ok: true, actorId, connection });
}
