import { describe, expect, test, vi } from "vitest";
import { buildReconciliationReport } from "./developer-center";

vi.mock("server-only", () => ({}));
vi.mock("@/server/ema-server", () => ({ ensureEmaServer: vi.fn() }));
vi.mock("@/server/services/access-token", () => ({
  readAccessTokenCookie: vi.fn(),
  verifyAccessToken: vi.fn(),
}));

function collection(rows: unknown[] | number[]) {
  return {
    aggregate: vi.fn(() => ({ toArray: vi.fn(async () => rows) })),
    countDocuments: vi.fn(async () => Number(rows[0] ?? 0)),
  };
}

describe("A6 reconciliation report", () => {
  test("is read-only and emits only a non-executable dry-run repair plan", async () => {
    const stores = {
      message_inbox: collection([{ _id: "persisted", count: 2 }]),
      message_outbox: collection([{ _id: "pending", count: 3 }]),
      life_activities: {
        aggregate: vi.fn(() => ({
          toArray: vi.fn(async () => [{ _id: "planned", count: 8 }]),
        })),
        countDocuments: vi
          .fn()
          .mockResolvedValueOnce(4)
          .mockResolvedValueOnce(2679)
          .mockResolvedValueOnce(1),
      },
    };
    const db = {
      collection: vi.fn((name: keyof typeof stores) => stores[name]),
    };
    const report = await buildReconciliationReport({
      dbService: { mongo: { getDb: () => db } },
    } as never);
    expect(report).toMatchObject({
      readOnly: true,
      inbox: { total: 2, byState: { persisted: 2 } },
      outbox: { total: 3, byState: { pending: 3 } },
      activities: {
        total: 8,
        projectionMismatches: 4,
        legacyProjectionUnknown: 2679,
        pendingCompletionEffects: 1,
      },
      repairPlan: {
        mode: "dry-run",
        executable: false,
        actions: [
          { kind: "inspect_projection", candidates: 4, writesPerformed: 0 },
          {
            kind: "reconcile_completion_effects",
            candidates: 1,
            writesPerformed: 0,
          },
        ],
      },
    });
    const lifeQueries = stores.life_activities.countDocuments.mock.calls.map(
      ([query]) => query,
    );
    expect(lifeQueries[0]).toEqual({
      $or: [
        {
          status: { $in: ["completed", "cancelled"] },
          "projection.status": { $exists: true, $ne: "terminal" },
        },
        {
          status: { $in: ["planned", "running"] },
          "projection.status": "terminal",
        },
      ],
    });
    expect(lifeQueries[1]).toEqual({
      status: { $in: ["completed", "cancelled"] },
      "projection.status": { $exists: false },
    });
    expect(report.repairPlan.actions[0]?.candidates).toBe(4);
    expect(report.repairPlan.actions).not.toContainEqual(
      expect.objectContaining({ candidates: 2679 }),
    );
    expect("updateOne" in db || "bulkWrite" in db).toBe(false);
  });
});
