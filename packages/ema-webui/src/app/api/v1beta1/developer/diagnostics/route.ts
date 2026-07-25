import {
  authorizeDeveloperRequest,
  buildDeveloperDiagnostics,
  envelope,
  errorEnvelope,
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
  try {
    return Response.json(
      envelope(requestId, await buildDeveloperDiagnostics()),
    );
  } catch {
    return Response.json(
      errorEnvelope(
        requestId,
        "DIAGNOSTICS_UNAVAILABLE",
        "Runtime diagnostics are unavailable.",
      ),
      { status: 503 },
    );
  }
}
