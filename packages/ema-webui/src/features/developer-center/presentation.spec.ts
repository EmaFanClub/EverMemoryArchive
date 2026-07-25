import { describe, expect, test } from "vitest";
import {
  activityStateLabel,
  connectorStateLabel,
  inboxStateLabel,
  mergeRevisionSafeActivities,
  outboxStateLabel,
} from "./presentation";
describe("Developer Center presentation", () => {
  test("does not regress an activity on an out-of-order revision", () => {
    expect(
      mergeRevisionSafeActivities(
        [{ id: 1, revision: 12, state: "completed" }],
        [{ id: 1, revision: 8, state: "planned" }],
      ),
    ).toEqual([{ id: 1, revision: 12, state: "completed" }]);
  });
  test("uses authoritative activity copy", () => {
    expect(
      activityStateLabel({
        business: { status: "planned", progress: "half" },
        execution: { retryState: "retry_scheduled" },
        projection: { status: "scheduled" },
        effects: { status: "not_applicable" },
      }),
    ).toBe("已有进展·待继续");
    expect(
      activityStateLabel({
        business: { status: "completed" },
        execution: { retryState: "none" },
        projection: { status: "terminal" },
        effects: { status: "pending" },
      }),
    ).toBe("已完成·状态同步中");
  });
  test("never presents persisted HTTP acceptance as read", () => {
    expect(inboxStateLabel("persisted")).toBe("已持久化·未读");
    expect(inboxStateLabel("deferred_until_wake")).toContain("睡眠中延后");
    expect(inboxStateLabel("intentionally_silent")).toBe("有意静默");
  });
  test("presents outbox failure and degraded connectors", () => {
    expect(
      outboxStateLabel({
        state: "needs_attention",
        delivery: { bridgeAccepted: false, delivered: false, unknown: false },
      }),
    ).toBe("投递失败·需要关注");
    expect(
      connectorStateLabel("degraded", "configured_without_liveness_probe"),
    ).toBe("降级·无存活探针");
  });
});
