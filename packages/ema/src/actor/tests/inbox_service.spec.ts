import { describe, expect, test, vi } from "vitest";
import { InboxService, toInboxReadDTO } from "../inbox_service";
import type { InboxDB, InboxEntity } from "../../db";

const row: InboxEntity = {
  schemaVersion: 1,
  inboxId: "inbox-1",
  actorId: 1,
  conversationId: 2,
  ingressKey: "web:1",
  correlationId: "corr-1",
  payloadHash: "hash",
  payload: { kind: "chat" },
  status: "processing",
  attemptCount: 1,
  maxAttempts: 3,
  availableAt: 10,
  createdAt: 10,
  updatedAt: 20,
  claimToken: "token",
  leaseUntil: 100,
};
function fakeDB(overrides: Partial<InboxDB> = {}): InboxDB {
  return {
    ingest: vi.fn(),
    claim: vi.fn(async () => ({ entity: row, token: "token" })),
    renew: vi.fn(async () => true),
    complete: vi.fn(async () => true),
    fail: vi.fn(async () => "failed"),
    deferUntilWake: vi.fn(async () => true),
    releaseDeferred: vi.fn(async () => 0),
    recoverExpired: vi.fn(async () => 0),
    list: vi.fn(async () => [row]),
    ...overrides,
  } as InboxDB;
}
describe("InboxService", () => {
  test.each(["responded", "intentionally_silent"] as const)(
    "commits explicit %s outcome once",
    async (outcome) => {
      const db = fakeDB();
      const service = new InboxService(db, "instance-a", () => 80);
      await service.processOne(1, async () => ({ outcome }), {
        awake: true,
        now: 50,
      });
      expect(db.complete).toHaveBeenCalledTimes(1);
      expect(db.complete).toHaveBeenCalledWith("inbox-1", "token", outcome, 80);
      expect(db.fail).not.toHaveBeenCalled();
    },
  );
  test("persists failure instead of recursive retry", async () => {
    const db = fakeDB();
    const service = new InboxService(db, "instance-a", () => 80);
    await service.processOne(
      1,
      async () => {
        throw new Error("provider unavailable");
      },
      { awake: true, now: 50, retryDelayMs: 7 },
    );
    expect(db.fail).toHaveBeenCalledWith(
      "inbox-1",
      "token",
      "provider unavailable",
      87,
      80,
    );
  });
  test("sleep defers without invoking handler", async () => {
    const db = fakeDB();
    const service = new InboxService(db, "instance-a", () => 80);
    const handler = vi.fn();
    await service.processOne(1, handler, { awake: false, now: 50 });
    expect(handler).not.toHaveBeenCalled();
    expect(db.deferUntilWake).toHaveBeenCalledWith("inbox-1", "token", 80);
  });
  test("heartbeats a long handler, settles with current wall time, and aborts on lost fence", async () => {
    vi.useFakeTimers();
    try {
      let now = 10;
      const db = fakeDB();
      const service = new InboxService(db, "instance-a", () => now);
      let finish!: () => void;
      const processing = service.processOne(
        1,
        async (_entity, context) => {
          await new Promise<void>((resolve) => {
            finish = resolve;
          });
          if (context.signal.aborted) throw context.signal.reason;
          return { outcome: "responded" };
        },
        { awake: true, now: 10, leaseMs: 30 },
      );
      await vi.advanceTimersByTimeAsync(11);
      expect(db.renew).toHaveBeenCalled();
      now = 100;
      finish();
      await processing;
      expect(db.complete).toHaveBeenCalledWith(
        "inbox-1",
        "token",
        "responded",
        100,
      );

      const lost = fakeDB({ renew: vi.fn(async () => false) });
      const stale = new InboxService(lost, "instance-a", () => 200);
      await expect(
        stale.processOne(1, async () => ({ outcome: "responded" }), {
          awake: true,
          leaseMs: 30,
        }),
      ).rejects.toThrow("FENCE_REJECTED");
      expect(lost.complete).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
  test("caps boot/wake repair and provides persistence-free DTO", async () => {
    const db = fakeDB({
      recoverExpired: vi.fn(async () => 12),
      releaseDeferred: vi.fn(async () => 8),
    });
    const service = new InboxService(db, "instance-a");
    await expect(service.recover(1, true, 100, 50)).resolves.toEqual({
      expiredRecovered: 12,
      wakeReleased: 8,
    });
    expect(db.recoverExpired).toHaveBeenCalledWith(1, 20, 50);
    expect(db.releaseDeferred).toHaveBeenCalledWith(1, 8, 50);
    expect(
      toInboxReadDTO({
        ...row,
        status: "needs_attention",
        needsAttentionAt: 30,
        lastError: "exhausted",
      }),
    ).toEqual(
      expect.objectContaining({
        state: "needs_attention",
        attention: { required: true, since: 30, error: "exhausted" },
      }),
    );
    expect(toInboxReadDTO(row)).not.toHaveProperty("payload");
    expect(toInboxReadDTO(row)).not.toHaveProperty("claimToken");
  });
});
