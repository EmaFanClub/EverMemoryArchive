import { getWechatBridgeState, startWechatBridge, stopWechatBridge } from "@/server/services/wechat-bridge";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  return Response.json({ apiVersion: "v1beta1", bridge: await getWechatBridgeState() });
}

export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as { actorId?: string; token?: string; callbackBaseUrl?: string };
  if (!body.actorId) {
    return Response.json({ apiVersion: "v1beta1", ok: false, error: "actorId required" }, { status: 400 });
  }
  return Response.json({ apiVersion: "v1beta1", ok: true, bridge: await startWechatBridge({ actorId: body.actorId, token: body.token, callbackBaseUrl: body.callbackBaseUrl }) });
}

export async function DELETE() {
  return Response.json({ apiVersion: "v1beta1", ok: true, bridge: await stopWechatBridge() });
}
