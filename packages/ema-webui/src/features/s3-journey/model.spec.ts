import { describe, expect, test } from "vitest";
import {
  createJourneyState,
  journeyReducer,
  projectEpisode,
  type JourneyAction,
} from "./model";
const reduce = (actions: JourneyAction[]) =>
  actions.reduce(journeyReducer, createJourneyState(true));
describe("S3 authenticated synthetic journey model", () => {
  test("fails closed with zero effects", () => {
    const s = createJourneyState();
    expect(s.experimental).toBe(false);
    expect(s.activity).toBeNull();
    expect(s.episodes).toEqual([]);
    expect(s.counters).toMatchObject({
      activities: 0,
      providerAttempts: 0,
      channelAttempts: 0,
      toolAttempts: 0,
      replacementActivities: 0,
    });
  });
  test("silence, suggestion, skip and non-participation never accept", () => {
    for (const actions of [
      [],
      [{ type: "suggest-time", value: "tomorrow" }] as JourneyAction[],
      [{ type: "skip-loop" }] as JourneyAction[],
      [{ type: "not-participating" }] as JourneyAction[],
    ]) {
      const s = reduce(actions);
      expect(s.proposal.status).toBe("pending");
      expect(s.activity).toBeNull();
    }
  });
  test("keeps Goal and user open loop separate", () => {
    const s = reduce([{ type: "answer-loop", text: "我整理桌面" }]);
    expect(s.userLoop).toMatchObject({ state: "answered", text: "我整理桌面" });
    expect(s.goal.progressUnits).toBe(0);
    expect(s.goal.committedEvidenceEventIds).toEqual([]);
  });
  test.each([
    "actor-decline",
    "actor-rest",
    "actor-no-action",
    "kernel-veto",
  ] as const)("%s creates no substitute", (type) => {
    const s = reduce([{ type }]);
    expect(s.activity).toBeNull();
    expect(s.counters).toMatchObject({
      activities: 0,
      replacementActivities: 0,
    });
  });
  test("explicit accept plus committed partial advances and continues same aggregate", () => {
    let s = reduce([
      { type: "actor-accept" },
      { type: "settle", outcome: "partial" },
    ]);
    expect(s.goal.progressUnits).toBe(0.5);
    expect(s.goal.committedEvidenceEventIds).toHaveLength(1);
    const id = s.activity?.aggregateId;
    s = journeyReducer(s, { type: "continue" });
    expect(s.activity).toMatchObject({ aggregateId: id, status: "scheduled" });
    expect(s.counters.activities).toBe(1);
  });
  test.each(["rescheduled", "not_achieved"] as const)(
    "%s has zero Goal progress and can continue",
    (outcome) => {
      let s = reduce([{ type: "actor-accept" }, { type: "settle", outcome }]);
      expect(s.goal.progressUnits).toBe(0);
      const id = s.activity?.aggregateId;
      s = journeyReducer(s, { type: "continue" });
      expect(s.activity).toMatchObject({
        aggregateId: id,
        status: "scheduled",
      });
    },
  );
  test("one episode token projects across three surfaces and counts once", () => {
    let s = reduce([
      { type: "actor-accept" },
      { type: "settle", outcome: "completed" },
    ]);
    const token = projectEpisode(s).episode?.factSnapshotToken;
    for (const surface of ["chat", "scene", "life_moment"] as const) {
      s = journeyReducer(s, { type: "select-surface", surface });
      expect(projectEpisode(s).episode?.factSnapshotToken).toBe(token);
      expect(projectEpisode(s).countedTotal).toBe(1);
    }
  });
  test.each(["stale", "unknown"] as const)(
    "neutralizes %s projection",
    (value) => {
      const s = reduce([
        { type: "actor-accept" },
        { type: "settle", outcome: "completed" },
        { type: "set-snapshot", value },
      ]);
      expect(projectEpisode(s)).toMatchObject({ state: value, episode: null });
    },
  );
});
