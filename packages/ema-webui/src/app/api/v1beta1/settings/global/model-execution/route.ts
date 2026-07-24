import type { ModelExecutionSnapshot } from "ema";

import { ensureEmaServer } from "@/server/ema-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const server = await ensureEmaServer();
    return success(
      await server.controller.settings.getModelExecutionConfig(),
      200,
    );
  } catch {
    return failure(
      "MODEL_EXECUTION_STATE_UNAVAILABLE",
      "Model execution state is unavailable.",
      503,
    );
  }
}

export async function PATCH(request: Request) {
  const body = await request.json().catch(() => null);
  if (!isManualPausePatch(body)) {
    return failure(
      "INVALID_PAYLOAD",
      'Body must be exactly { "manualPaused": boolean }.',
      400,
    );
  }

  try {
    const server = await ensureEmaServer();
    return success(
      await server.controller.settings.saveModelExecutionConfig(body),
      200,
    );
  } catch {
    return failure(
      "MODEL_EXECUTION_POLICY_UPDATE_FAILED",
      "Failed to update model execution policy.",
      503,
    );
  }
}

function isManualPausePatch(
  value: unknown,
): value is { manualPaused: boolean } {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.keys(value).length === 1 &&
    typeof (value as { manualPaused?: unknown }).manualPaused === "boolean"
  );
}

function success(modelExecution: ModelExecutionSnapshot, status: number) {
  return Response.json(
    { apiVersion: "v1beta1", ok: true, modelExecution },
    { status },
  );
}

function failure(code: string, message: string, status: number) {
  return Response.json(
    { apiVersion: "v1beta1", ok: false, error: { code, message } },
    { status },
  );
}
