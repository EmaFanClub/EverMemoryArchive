import {
  authorizeDeveloperRequest,
  envelope,
  errorEnvelope,
  getDomainClock,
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
    return Response.json(envelope(requestId, await getDomainClock()));
  } catch (error) {
    const code =
      (error as { code?: string }).code ?? "DOMAIN_CLOCK_UNAVAILABLE";
    return Response.json(
      errorEnvelope(
        requestId,
        code,
        code === "SANDBOX_ISOLATION_REQUIRED"
          ? "Sandbox isolation is required for the domain clock."
          : "Domain clock is unavailable.",
      ),
      { status: code === "SANDBOX_ISOLATION_REQUIRED" ? 409 : 503 },
    );
  }
}
