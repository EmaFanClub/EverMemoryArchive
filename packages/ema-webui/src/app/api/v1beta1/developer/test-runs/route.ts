import {
  authorizeDeveloperRequest,
  createTestRun,
  envelope,
  errorEnvelope,
  FIXED_TEST_TYPES,
  listTestRuns,
  requestIdFrom,
  type FixedTestType,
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
    return Response.json(envelope(requestId, { runs: await listTestRuns() }));
  } catch (error) {
    const code = (error as { code?: string }).code ?? "TEST_RUNS_UNAVAILABLE";
    return Response.json(
      errorEnvelope(
        requestId,
        code,
        code === "SANDBOX_ISOLATION_REQUIRED"
          ? "Sandbox isolation is required for test runs."
          : "Test runs are unavailable.",
      ),
      { status: code === "SANDBOX_ISOLATION_REQUIRED" ? 409 : 503 },
    );
  }
}
export async function POST(request: Request) {
  const requestId = requestIdFrom(request);
  const auth = await authorizeDeveloperRequest(request, { modeRequired: true });
  if (!auth.ok)
    return Response.json(errorEnvelope(requestId, auth.code, auth.message), {
      status: auth.status,
    });
  const body = (await request.json().catch(() => null)) as {
    type?: unknown;
  } | null;
  if (
    !body ||
    Object.keys(body).length !== 1 ||
    typeof body.type !== "string" ||
    !FIXED_TEST_TYPES.includes(body.type as FixedTestType)
  )
    return Response.json(
      errorEnvelope(
        requestId,
        "TEST_TYPE_NOT_ALLOWED",
        "Only fixed diagnostic test types are allowed.",
      ),
      { status: 400 },
    );
  try {
    return Response.json(
      envelope(
        requestId,
        await createTestRun(body.type as FixedTestType, requestId),
      ),
      { status: 201 },
    );
  } catch (error) {
    const code = (error as { code?: string }).code ?? "TEST_RUN_FAILED";
    return Response.json(
      errorEnvelope(
        requestId,
        code,
        code === "SANDBOX_ISOLATION_REQUIRED"
          ? "Sandbox isolation is required for write tests."
          : "The fixed test could not be run.",
      ),
      { status: code === "SANDBOX_ISOLATION_REQUIRED" ? 409 : 503 },
    );
  }
}
