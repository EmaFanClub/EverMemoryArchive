import { createAccessTokenCookie } from "@/server/services/access-token";
import { saveGlobalAccessTokenService } from "@/server/services/dashboard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!isLocalRequest(request)) {
    return Response.json(
      {
        apiVersion: "v1beta1",
        ok: false,
        error: { code: "FORBIDDEN", message: "Recovery is local-only." },
      },
      { status: 403 },
    );
  }

  const body = (await request.json().catch(() => ({}))) as { token?: unknown };
  const token = typeof body.token === "string" ? body.token.trim() : "";
  if (token.length < 8) {
    return Response.json(
      {
        apiVersion: "v1beta1",
        ok: false,
        error: {
          code: "INVALID_TOKEN",
          message: "Token must contain at least 8 characters.",
        },
      },
      { status: 400 },
    );
  }

  const result = await saveGlobalAccessTokenService({ token });
  const response = Response.json(result, { status: result.ok ? 200 : 400 });
  if (result.ok) {
    response.headers.append(
      "Set-Cookie",
      createAccessTokenCookie(token, request.url),
    );
  }
  return response;
}

function isLocalRequest(request: Request) {
  const url = new URL(request.url);
  const host = url.hostname.toLowerCase();
  return (
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "::1" ||
    host === "[::1]"
  );
}
