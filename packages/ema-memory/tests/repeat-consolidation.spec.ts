import { describe, expect, it } from "vitest";
import { planIndexMigration } from "../src/memory-index.js";
import { buildCompressionDreamD1Prompt } from "../src/micro-dream.js";
import type { EpochMemoryIndexItem, SceneMemoryIndexItem } from "../src/records.js";

const oldIds = Array.from({ length: 8 }, (_, i) => "old" + i);
const scene = (sceneId: string, order: number): SceneMemoryIndexItem => ({
  sceneId,
  order,
  scope: "example",
  chapter: "live",
  setting: "today",
  summary: "s",
  title: "t",
  archiveRef: "archive://" + sceneId,
  innerOSArc: "",
  keyFacts: [],
});
const prior: EpochMemoryIndexItem = {
  epochId: "chapter-A",
  order: 1,
  title: "recap",
  timeSpan: "last week",
  sourceSceneIds: oldIds,
  summary: "past",
  emotionalEvolutionArc: "",
  consolidatedKeyFacts: [],
};
const active = scene("fresh", 9);
const snap = {
  snapshotMemoryIndex: [
    ...oldIds.map((id, i) => ({ ...scene(id, i + 1), rolledUpIntoEpochId: prior.epochId })),
    active,
  ],
  snapshotL1Index: [prior],
  rawCandidateL0: [],
};
const fold = {
  epochId: "new",
  summary: "all",
  sourceEpochIds: [prior.epochId],
  sourceSceneIds: ["fresh"],
};
describe("D1 repeat consolidation", () => {
  it("lists prior epoch keys alongside active IDs when the serving view hides membership", () => {
    const prompt = buildCompressionDreamD1Prompt({
      attempt: 1,
      maxAttempts: 4,
      bytesBefore: 40000,
      maxIndexBytes: 32000,
      targetIndexBytes: 24000,
      lastRejectHint: "",
      feedbackMissingFacts: [],
      currentIndexMarkdown: "",
      activeL0: [active],
      priorEpochIds: [prior.epochId],
    });
    expect(prompt).toContain("chapter-A");
    expect(prompt).toContain("sourceEpochIds");
    expect(prompt).toContain("fresh");
    expect(prompt).not.toContain("old0");
  });
  it("expands eight prior sources into a new chapter without losing archive refs", () => {
    const res = planIndexMigration({ ...snap, rawCandidateL1: [fold] });
    expect(res.valid).toBe(true);
    expect(res.nextL1[0].sourceSceneIds).toEqual([...oldIds, "fresh"]);
    expect(res.nextL1[0]).not.toHaveProperty("sourceEpochIds");
    expect(res.nextMemoryIndex).toHaveLength(9);
    for (const s of res.nextMemoryIndex) {
      expect(s.rolledUpIntoEpochId).toBe("new");
      expect(s.archiveRef).toBe("archive://" + s.sceneId);
    }
  });
  it("accepts older explicit membership and pure epoch folds, without weakening closure", () => {
    expect(
      planIndexMigration({
        ...snap,
        rawCandidateL1: [{ ...prior, sourceSceneIds: [...oldIds, "fresh"] }],
      }).valid,
    ).toBe(true);
    expect(
      planIndexMigration({
        ...snap,
        rawCandidateL1: [{ ...fold, sourceSceneIds: [] }],
        rawCandidateL0: [active],
      }).valid,
    ).toBe(true);
    expect(
      planIndexMigration({ ...snap, rawCandidateL1: [{ ...fold, sourceEpochIds: [] }] }).reason,
    ).toContain("dropped_prior_l1_scenes");
    expect(
      planIndexMigration({ ...snap, rawCandidateL1: [{ ...fold, sourceEpochIds: ["unknown"] }] })
        .valid,
    ).toBe(false);
    expect(
      planIndexMigration({
        ...snap,
        rawCandidateL1: [{ ...fold, sourceSceneIds: ["fresh", "old2"] }],
      }).valid,
    ).toBe(false);
    expect(
      planIndexMigration({ ...snap, rawCandidateL1: [fold, { ...fold, epochId: "other" }] }).valid,
    ).toBe(false);
  });
});
