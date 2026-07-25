import { beforeEach, describe, expect, test, vi } from "vitest";
const authorizeDeveloperRequest = vi.hoisted(() => vi.fn());
const createTestRun = vi.hoisted(() => vi.fn());
const listTestRuns = vi.hoisted(() => vi.fn());
vi.mock("@/server/services/developer-center", () => ({
  authorizeDeveloperRequest,
  createTestRun,
  listTestRuns,
  FIXED_TEST_TYPES: [
    "diagnostic_snapshot",
    "message_state_snapshot",
    "life_read_model_snapshot",
  ],
  requestIdFrom: () => "req-test",
  envelope: (requestId: string, data: unknown) => ({
    schemaVersion: 1,
    requestId,
    ok: true,
    data,
  }),
  errorEnvelope: (requestId: string, code: string, message: string) => ({
    schemaVersion: 1,
    requestId,
    ok: false,
    error: { code, message },
  }),
}));
import { GET, POST } from "./route";
const request = (body?: unknown) =>
  new Request("http://localhost/api/v1beta1/developer/test-runs", {
    method: body ? "POST" : "GET",
    headers: { "content-type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
describe("developer test run API", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authorizeDeveloperRequest.mockResolvedValue({ ok: true });
    listTestRuns.mockResolvedValue([]);
  });
  test.each([
    [{ ok: false, status: 401, code: "OWNER_REQUIRED", message: "owner" }, 401],
    [
      {
        ok: false,
        status: 403,
        code: "DEVELOPER_MODE_DISABLED",
        message: "mode",
      },
      403,
    ],
  ])("requires owner and enabled mode", async (auth, status) => {
    authorizeDeveloperRequest.mockResolvedValueOnce(auth);
    expect((await GET(request())).status).toBe(status);
  });
  test("rejects arbitrary script or job types", async () => {
    const response = await POST(
      request({ type: "run_script", script: "db.dropDatabase()" }),
    );
    expect(response.status).toBe(400);
    expect(createTestRun).not.toHaveBeenCalled();
    expect(await response.json()).toMatchObject({
      schemaVersion: 1,
      requestId: "req-test",
      error: { code: "TEST_TYPE_NOT_ALLOWED" },
    });
  });
  test("blocks write tests when sandbox isolation is not proven", async () => {
    createTestRun.mockRejectedValueOnce(
      Object.assign(new Error(), { code: "SANDBOX_ISOLATION_REQUIRED" }),
    );
    const response = await POST(request({ type: "diagnostic_snapshot" }));
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      error: { code: "SANDBOX_ISOLATION_REQUIRED" },
    });
  });
  test("returns persistent runs after refresh", async () => {
    const run = {
      schemaVersion: 1,
      id: "test-1",
      type: "diagnostic_snapshot",
      status: "passed",
    };
    listTestRuns.mockResolvedValueOnce([run]);
    await expect((await GET(request())).json()).resolves.toEqual({
      schemaVersion: 1,
      requestId: "req-test",
      ok: true,
      data: { runs: [run] },
    });
  });
});
