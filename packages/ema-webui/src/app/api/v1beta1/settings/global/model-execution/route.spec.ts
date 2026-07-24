import { beforeEach, describe, expect, test, vi } from "vitest";

const getModelExecutionConfig = vi.hoisted(() => vi.fn());
const saveModelExecutionConfig = vi.hoisted(() => vi.fn());
const ensureEmaServer = vi.hoisted(() =>
  vi.fn(async () => ({
    controller: {
      settings: { getModelExecutionConfig, saveModelExecutionConfig },
    },
  })),
);

vi.mock("@/server/ema-server", () => ({ ensureEmaServer }));

import { GET, PATCH } from "./route";

const snapshot = {
  policy: {
    manualPaused: false,
    policyVersion: 1,
    maxConcurrent: 4,
    windowMs: 60_000,
    maxAttemptsPerWindow: 60,
    leaseMs: 300_000,
    consecutiveFailureThreshold: 8,
    failureRateThreshold: 0.5,
    failureRateMinimumAttempts: 20,
    circuitCooldownMs: 300_000,
  },
  state: { attempts: [], leases: [], consecutiveFailures: 0 },
};

describe("global model execution settings route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getModelExecutionConfig.mockResolvedValue(snapshot);
    saveModelExecutionConfig.mockImplementation(async (patch) => ({
      ...snapshot,
      policy: { ...snapshot.policy, ...patch },
    }));
  });

  test("GET returns the model execution policy and state", async () => {
    const response = await GET();

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      apiVersion: "v1beta1",
      ok: true,
      modelExecution: snapshot,
    });
  });

  test.each([
    null,
    {},
    { manualPaused: "true" },
    { manualPaused: true, maxConcurrent: 1 },
    [true],
  ])("PATCH strictly rejects invalid payload %#", async (body) => {
    const response = await PATCH(
      new Request(
        "http://localhost/api/v1beta1/settings/global/model-execution",
        {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        },
      ),
    );

    expect(response.status).toBe(400);
    expect(saveModelExecutionConfig).not.toHaveBeenCalled();
  });

  test("GET sanitizes internal errors", async () => {
    const internalMessage =
      "MongoServerError: collection global_config missing at /srv/ema/private/config.db";
    getModelExecutionConfig.mockRejectedValueOnce(new Error(internalMessage));

    const response = await GET();
    const body = await response.json();

    expect(response.status).toBe(503);
    expect(body).toEqual({
      apiVersion: "v1beta1",
      ok: false,
      error: {
        code: "MODEL_EXECUTION_STATE_UNAVAILABLE",
        message: "Model execution state is unavailable.",
      },
    });
    expect(JSON.stringify(body)).not.toContain(internalMessage);
    expect(JSON.stringify(body)).not.toContain("/srv/ema/private/config.db");
  });

  test("PATCH sanitizes internal errors", async () => {
    const internalMessage =
      "MongoServerError: authentication failed for db at /var/lib/ema/secrets.db";
    saveModelExecutionConfig.mockRejectedValueOnce(new Error(internalMessage));

    const response = await PATCH(
      new Request(
        "http://localhost/api/v1beta1/settings/global/model-execution",
        {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ manualPaused: true }),
        },
      ),
    );
    const body = await response.json();

    expect(response.status).toBe(503);
    expect(body).toEqual({
      apiVersion: "v1beta1",
      ok: false,
      error: {
        code: "MODEL_EXECUTION_POLICY_UPDATE_FAILED",
        message: "Failed to update model execution policy.",
      },
    });
    expect(JSON.stringify(body)).not.toContain(internalMessage);
    expect(JSON.stringify(body)).not.toContain("/var/lib/ema/secrets.db");
  });

  test.each([true, false])(
    "PATCH persists manualPaused=%s",
    async (manualPaused) => {
      const response = await PATCH(
        new Request(
          "http://localhost/api/v1beta1/settings/global/model-execution",
          {
            method: "PATCH",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ manualPaused }),
          },
        ),
      );

      expect(response.status).toBe(200);
      expect(saveModelExecutionConfig).toHaveBeenCalledWith({ manualPaused });
      await expect(response.json()).resolves.toMatchObject({
        ok: true,
        modelExecution: { policy: { manualPaused } },
      });
    },
  );
});
