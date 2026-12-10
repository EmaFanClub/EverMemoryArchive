import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  EmaBudgetLedger,
  SimpleEmaInputBatcher,
  appendColdArchiveRecord,
  countColdArchiveScenes,
} from "../src/index.js";
import { planIndexMigration } from "../src/dreaming/index-migration.js";

describe("Sol-Review Wave S2 Reliability Regressions (packages/ema)", () => {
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
          keyFacts: ["Old fact"],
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

  it("enforces atomic single-use approval consumption and locks terminal approval states in EmaBudgetLedger", () => {
    const ledger = new EmaBudgetLedger(":memory:");
    try {
      const req = ledger.createApprovalRequest({
        track: "allowance",
        category: "media_sense_video",
        world: "bilibili",
        itemId: "video:BV1test",
        modality: "watch_video",
        estimatedUsd: 0.05,
        reason: "watch",
        title: "Test video",
      });

      const approved = ledger.resolveApproval(req.id, "approved");
      expect(approved?.status).toBe("approved");

      // Terminal state cannot be flipped back to denied
      expect(ledger.resolveApproval(req.id, "denied")).toBeNull();

      // Atomic consumption succeeds exactly once
      const firstConsume = ledger.consumeActiveApproval("bilibili", "video:BV1test", "watch_video");
      expect(firstConsume?.status).toBe("consumed");
      const secondConsume = ledger.consumeActiveApproval("bilibili", "video:BV1test", "watch_video");
      expect(secondConsume).toBeNull();

      // Consumed ticket cannot be re-approved
      expect(ledger.resolveApproval(req.id, "approved")).toBeNull();
    } finally {
      ledger.close();
    }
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

  it("handles dispose() cleanly during deferred-ack flush without throwing", async () => {
    const batcher = new SimpleEmaInputBatcher({
      dbPath: ":memory:",
      debounceMs: 5,
      deferredAck: true,
    });
    batcher.onBatch(async () => {
      batcher.dispose();
      throw new Error("listener aborted on shutdown");
    });
    batcher.push({
      id: "m-dispose-1",
      world: "web",
      partId: "web:default",
      sender: { id: "u1", name: "User" },
      content: "hello",
      timestamp: Date.now(),
    });
    await expect(batcher.flush()).resolves.toBeDefined();
  });
});
