import {
  isWechatBridgeTokenValid,
  sendWechatBridgeText,
} from "@/server/services/wechat-bridge";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const authorization = request.headers.get("authorization");
  const bearerToken = authorization?.match(/^Bearer\s+(.+)$/iu)?.[1] ?? null;
  const body = (await request.json().catch(() => ({}))) as {
    to?: string;
    text?: string;
    type?: string;
    token?: string;
  };
  if (!isWechatBridgeTokenValid(bearerToken ?? body.token ?? null)) {
    return Response.json(
      { ok: false, error: "invalid bridge token" },
      { status: 401 },
    );
  }
  try {
    const data = await sendWechatBridgeText({
      to: body.to ?? "",
      text: body.text ?? "",
      type: body.type,
    });
    return Response.json({ ok: true, data });
  } catch (error) {
    return Response.json(
      {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      },
      { status: 400 },
    );
  }
}
