import {
  authorizeDeveloperRequest,
  envelope,
  errorEnvelope,
  getTestRun,
  requestIdFrom,
} from "@/server/services/developer-center";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(
  request: Request,
  context: { params: Promise<{ testRunId: string }> },
) {
  const requestId = requestIdFrom(request);
  const auth = await authorizeDeveloperRequest(request, { modeRequired: true });
  if (!auth.ok)
    return Response.json(errorEnvelope(requestId, auth.code, auth.message), {
      status: auth.status,
    });
  const { testRunId } = await context.params;
  if (!/^test-[0-9a-f-]{36}$/.test(testRunId))
    return Response.json(
      errorEnvelope(requestId, "INVALID_TEST_RUN_ID", "Invalid test run id."),
      { status: 400 },
    );
  try {
    const run = await getTestRun(testRunId);
    return run
      ? Response.json(envelope(requestId, run))
      : Response.json(
          errorEnvelope(
            requestId,
            "TEST_RUN_NOT_FOUND",
            "Test run was not found.",
          ),
          { status: 404 },
        );
  } catch {
    return Response.json(
      errorEnvelope(
        requestId,
        "TEST_RUNS_UNAVAILABLE",
        "Test runs are unavailable.",
      ),
      { status: 503 },
    );
  }
}
