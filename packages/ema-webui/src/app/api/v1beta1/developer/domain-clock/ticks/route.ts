import {
  authorizeDeveloperRequest,
  envelope,
  errorEnvelope,
  requestIdFrom,
  tickDomainClock,
} from "@/server/services/developer-center";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function POST(request: Request) {
  const requestId = requestIdFrom(request);
  const auth = await authorizeDeveloperRequest(request, { modeRequired: true });
  if (!auth.ok)
    return Response.json(errorEnvelope(requestId, auth.code, auth.message), {
      status: auth.status,
    });
  const body = (await request.json().catch(() => null)) as {
    target?: unknown;
    budget?: unknown;
  } | null;
  if (
    !body ||
    Object.keys(body).some((key) => !["target", "budget"].includes(key)) ||
    typeof body.target !== "number" ||
    !Number.isFinite(body.target) ||
    !Number.isInteger(body.budget) ||
    (body.budget as number) < 0 ||
    (body.budget as number) > 100
  )
    return Response.json(
      errorEnvelope(
        requestId,
        "INVALID_TICK",
        "target must be finite and budget must be an integer from 0 to 100.",
      ),
      { status: 400 },
    );
  try {
    return Response.json(
      envelope(
        requestId,
        await tickDomainClock(body.target, body.budget as number),
      ),
    );
  } catch (error) {
    const code = (error as { code?: string }).code ?? "DOMAIN_TICK_REJECTED";
    return Response.json(
      errorEnvelope(
        requestId,
        code,
        code === "SANDBOX_ISOLATION_REQUIRED"
          ? "Sandbox isolation is required for domain clock writes."
          : "Domain clock tick was rejected.",
      ),
      { status: code === "SANDBOX_ISOLATION_REQUIRED" ? 409 : 400 },
    );
  }
}
