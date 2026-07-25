import {
  authorizeDeveloperRequest,
  envelope,
  errorEnvelope,
  getDeveloperCapabilities,
  requestIdFrom,
} from "@/server/services/developer-center";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  const requestId = requestIdFrom(request);
  const auth = await authorizeDeveloperRequest(request, { modeRequired: true });
  if (!auth.ok)
    return Response.json(errorEnvelope(requestId, auth.code, auth.message), {
      status: auth.status,
    });
  return Response.json(envelope(requestId, getDeveloperCapabilities()));
}
