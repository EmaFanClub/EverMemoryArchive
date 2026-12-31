import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { appendColdArchiveRecord, countColdArchiveScenes } from "../src/archive/store.js";
import { planIndexMigration } from "../src/memory-index.js";

describe("Sol-Review Wave S2 Reliability Regressions", () => {
  it("preserves private scene scope tags across D_1 compression index migration", () => {
    const originalL0 = [
      {
        sceneId: "scene-priv-1",
        order: 1,
        chapter: "ch-1",
        title: "Private Talk",
        setting: "QQ Private",
        summary: "User shared a personal secret.",
        innerOSArc: "Keep this strictly private.",
        keyFacts: ["Secret fact"],
        archiveRef: "archive://L0/scene-priv-1",
        scope: "qqbot:c2c:USER_PRIVATE_1",
      },
      {
        sceneId: "scene-old-1",
        order: 0,
        chapter: "ch-0",
        title: "Old Scene",
        setting: "Group",
        summary: "Earlier group chat.",
        innerOSArc: "Fun chat.",
        keyFacts: ["Old fact"],
        archiveRef: "archive://L0/scene-old-1",
      },
    ];

    const merged = planIndexMigration({
      snapshotMemoryIndex: originalL0,
      snapshotL1Index: [],
      rawCandidateL1: [
        {
          epochId: "epoch-1",
          title: "Early Days",
          summary: "Earlier group chats.",
          sourceSceneIds: ["scene-old-1"],
          consolidatedKeyFacts: ["Old fact"],
        },
      ],
      rawCandidateL0: [
        {
          sceneId: "scene-priv-1",
          summary: "Shortened summary of private talk.",
        },
      ],
    });

    expect(merged.valid).toBe(true);
    expect(merged.candidateActiveL0).toHaveLength(1);
    expect(merged.candidateActiveL0[0].scope).toBe("qqbot:c2c:USER_PRIVATE_1");
  });

  it("counts cold archive scenes read-only without creating missing DB files", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ema-s2-archive-"));
    try {
      const dbPath = path.join(tmpDir, "cold-archive.sqlite");
      expect(countColdArchiveScenes(dbPath)).toBe(0);
      expect(fs.existsSync(dbPath)).toBe(false);

      appendColdArchiveRecord(dbPath, {
        archiveId: "arch-1",
        sceneId: "scene-1",
        title: "Title",
        setting: "Setting",
        items: [],
      });
      expect(countColdArchiveScenes(dbPath)).toBe(1);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

});
