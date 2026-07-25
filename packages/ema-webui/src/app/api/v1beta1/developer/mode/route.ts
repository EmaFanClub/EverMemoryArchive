import {
  authorizeDeveloperRequest,
  createDeveloperModeCookie,
  envelope,
  errorEnvelope,
  requestIdFrom,
} from "@/server/services/developer-center";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function POST(request: Request) {
  const requestId = requestIdFrom(request);
  const auth = await authorizeDeveloperRequest(request);
  if (!auth.ok)
    return Response.json(errorEnvelope(requestId, auth.code, auth.message), {
      status: auth.status,
    });
  const body = await request.json().catch(() => null);
  if (
    !body ||
    typeof body !== "object" ||
    (body as { enabled?: unknown }).enabled !== true ||
    Object.keys(body).length !== 1
  ) {
    return Response.json(
      errorEnvelope(
        requestId,
        "INVALID_PAYLOAD",
        'Body must be exactly { "enabled": true }.',
      ),
      { status: 400 },
    );
  }
  const response = Response.json(envelope(requestId, { enabled: true }), {
    status: 200,
  });
  response.headers.append("Set-Cookie", createDeveloperModeCookie(request.url));
  return response;
}
