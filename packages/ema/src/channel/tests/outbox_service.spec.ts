import { describe, expect, test, vi } from "vitest";
import { OutboxService } from "../outbox_service";
const entity: any = {
  schemaVersion: 1,
  outboxId: "o",
  actorId: 1,
  conversationId: 2,
  realm: "default",
  connector: "qq",
  idempotencyKey: "k",
  correlationId: "c",
  kind: "reply",
  payload: {},
  payloadHash: "h",
  status: "attempting",
  attemptCount: 1,
  maxAttempts: 5,
  availableAt: 0,
  createdAt: 0,
  updatedAt: 0,
};
describe("OutboxService delivery semantics", () => {
  test.each([
    [{ disposition: "delivered" }, "delivered"],
    [{ disposition: "accepted" }, "accepted_by_bridge"],
    [{ disposition: "retryable" }, "failed_retryable"],
    [{ disposition: "auth_failed" }, "needs_attention"],
    [{ disposition: "unknown" }, "delivery_unknown"],
  ] as const)("maps %o to %s", async (result, status) => {
    const db: any = {
      claim: vi.fn().mockResolvedValue({ entity, token: "t" }),
      renew: vi.fn().mockResolvedValue(true),
      settle: vi.fn().mockResolvedValue(true),
    };
    const service = new OutboxService(db, "owner");
    await service.processOne(async () => result, { now: 1, clock: () => 2 });
    expect(db.settle).toHaveBeenCalledWith(
      "o",
      "t",
      expect.objectContaining({ status }),
      2,
    );
  });
  test("transport throw becomes delivery_unknown and never invokes model", async () => {
    const db: any = {
      claim: vi.fn().mockResolvedValue({ entity, token: "t" }),
      renew: vi.fn().mockResolvedValue(true),
      settle: vi.fn().mockResolvedValue(true),
    };
    const send = vi.fn().mockRejectedValue(new Error("timeout"));
    await new OutboxService(db, "owner").processOne(send, {
      now: 1,
      clock: () => 2,
    });
    expect(send).toHaveBeenCalledTimes(1);
    expect(db.settle).toHaveBeenCalledWith(
      "o",
      "t",
      expect.objectContaining({ status: "delivery_unknown" }),
      2,
    );
  });
});
