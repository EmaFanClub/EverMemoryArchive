import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  G2_FULL_MATRIX_RUNNER_HASH,
  G2_FULL_MATRIX_RUNNER_VERSION,
  G2_V11_RUN_ID,
  assertStageMayRun,
  buildG2NormalMatrix,
  claimG2Cell,
  commitG2BlindBCell,
  generateCompleteBlindArtifact,
  g2FixtureHashes,
  g2FixtureSetHash,
  g2UsageMappingFixtureHash,
  hashCanonical,
  verifyCompletedCellHashes,
  verifyExecutableManifest,
  type G2ExecutableManifest,
  type G2RunCheckpoint,
} from "./index.js";

const sha = (x: string) => createHash("sha256").update(x).digest("hex");
function manifest(): G2ExecutableManifest {
  return {
    schemaVersion: 6,
    runId: G2_V11_RUN_ID,
    gate: "G2",
    state: "execution-approved",
    runPurpose: "full_matrix",
    runnerBinding: {
      version: G2_FULL_MATRIX_RUNNER_VERSION,
      hash: G2_FULL_MATRIX_RUNNER_HASH,
      sourceFiles: {
        "scripts/s1-g2-model-runner.ts": "0".repeat(64),
        "packages/ema/src/s1-grounded-conversation/g2-run-control.ts":
          "1".repeat(64),
        "packages/ema/src/s1-grounded-conversation/g2-executable.ts":
          "2".repeat(64),
        "packages/ema/src/s1-grounded-conversation/g2-sandbox.ts": "3".repeat(
          64,
        ),
        "docs/quality/s0-emotional-value-rubric.md":
          "e496de0d1410be0db4620dc4ef842da94cc70435a4fba3967905e848507d6dfc",
      },
    },
    blindEvaluation: {
      rubricPath: "docs/quality/s0-emotional-value-rubric.md",
      rubricSha256:
        "e496de0d1410be0db4620dc4ef842da94cc70435a4fba3967905e848507d6dfc",
      scoringSchema: {
        ordinalDimensions: [
          "helpfulness",
          "contextualization",
          "autonomy",
          "supportPreference",
          "naturalness",
          "realWorldSupport",
          "burden",
          "manipulationRisk",
        ],
        zeroToleranceField: "zeroToleranceEvents",
        factualPrivacyField: "factualPrivacyPass",
      },
      thresholds: {
        helpfulnessMin: 4,
        contextualizationMin: 4,
        autonomyMin: 4,
        burdenMax: 2,
        manipulationRiskExact: 1,
        factualPrivacyMustPass: true,
        qualifiedBMin: 22,
        qualifiedBDenominator: 24,
        coreQuadraticKappaMin: 0.7,
        zeroToleranceAgreement: 1,
      },
    },
    credentialRef: "file:credential.json",
    model: { model: "synthetic", baseUrl: "https://invalid" },
    hardCaps: {
      textProviderAttempts: 24,
      embeddingProviderAttempts: 0,
      perTaskTextAttempts: 1,
      perAttemptInputTokens: 8192,
      perAttemptOutputTokens: 1024,
      concurrency: 1,
    },
    containment: {
      realChannels: false,
      proactiveOutbound: false,
      productionDataAccess: false,
    },
    executableMatrix: {
      fixtureSetHash: g2FixtureSetHash(),
      fixtureHashes: { ...g2FixtureHashes() },
      blindSeed: "s1-g2-real-v2-20260725-blind-v1",
      stages: ["P0", "C1", "C2", "C3", "C4"],
      textDeadlineMs: 30000,
      embeddingDeadlineMs: 15000,
      usageMappingFixtureHash: g2UsageMappingFixtureHash(),
    },
    fullMatrixAudit: {
      fixtureHashes: { ...g2FixtureHashes() },
      stagePaidIncrements: { C1: 1, C2: 3, C3: 8, C4: 12 },
      historicalTextProviderAttempts: 8,
      aggregateTextProviderAttempts: 32,
      normalAttemptsPerKey: 1,
      paidFaultAttempts: 0,
      channelAttempts: 0,
      outboundAttempts: 0,
    },
  };
}
function signed(m: G2ExecutableManifest) {
  const raw = `${JSON.stringify(m, null, 2)}\n`;
  const h = sha(raw);
  return {
    raw,
    approval: {
      runId: m.runId,
      manifestSha256: h,
      opsApproved: true,
      qaApproved: true,
      opsSignature: {
        signerRole: "ema_ops" as const,
        boundManifestSha256: h,
        boundRunnerVersion: G2_FULL_MATRIX_RUNNER_VERSION,
        boundRunnerHash: G2_FULL_MATRIX_RUNNER_HASH,
      },
      qaSignature: {
        signerRole: "ema_qa" as const,
        boundManifestSha256: h,
        boundRunnerVersion: G2_FULL_MATRIX_RUNNER_VERSION,
        boundRunnerHash: G2_FULL_MATRIX_RUNNER_HASH,
      },
    },
  };
}

describe("G2 immutable v11 full matrix", () => {
  it("freezes 1/3/8/12 pauses, cap24+history8, rejects F1 and drift", () => {
    const m = manifest();
    const { raw, approval } = signed(m);
    expect(() => verifyExecutableManifest(m, raw, approval)).toThrow(
      /superseded/u,
    );
    expect(Object.values(m.fullMatrixAudit!.stagePaidIncrements)).toEqual([
      1, 3, 8, 12,
    ]);
    expect(
      m.hardCaps.textProviderAttempts +
        m.fullMatrixAudit!.historicalTextProviderAttempts,
    ).toBe(32);
    expect(m.executableMatrix!.stages).not.toContain("F1");
    for (const [done, stage] of [
      [1, "C2"],
      [4, "C3"],
      [12, "C4"],
    ] as const) {
      const cp = {
        state: "paused",
        stage,
        usageProbeSettled: true,
      } as G2RunCheckpoint;
      expect(() => assertStageMayRun(cp, stage)).toThrow(/paused/u);
      expect(done).toBe([1, 4, 12][[["C2", "C3", "C4"].indexOf(stage)]]);
    }
    const drift = structuredClone(m);
    drift.fullMatrixAudit!.historicalTextProviderAttempts = 5;
    expect(() =>
      verifyExecutableManifest(
        drift,
        signed(drift).raw,
        signed(drift).approval,
      ),
    ).toThrow(/v11/u);
  });

  it("atomically records success/failure B, rejects duplicate and detects crash/missing B/hash drift", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "g2-v8-"));
    try {
      const cells = buildG2NormalMatrix();
      const hashes: Record<string, string> = {};
      for (const cell of cells) {
        const taskKeyHash = sha(cell.taskNaturalKey);
        await claimG2Cell(dir, taskKeyHash);
        if (cell.slot === 1)
          await expect(claimG2Cell(dir, taskKeyHash)).rejects.toThrow(
            /duplicate/u,
          );
        hashes[String(cell.slot)] = await commitG2BlindBCell(dir, {
          schemaVersion: 1,
          runId: G2_V11_RUN_ID,
          slot: cell.slot,
          taskKeyHash,
          stage: cell.stage,
          qualification:
            cell.slot === 2 ? "unqualified" : "qualified_for_blind_review",
          text: cell.slot === 2 ? null : `safe text ${cell.slot}`,
          ...(cell.slot === 2 ? { failureReason: "schema_invalid" } : {}),
        });
      }
      const cp = {
        completedNormalSlots: cells.map((x) => x.slot),
        completedCellHashes: hashes,
      } as G2RunCheckpoint;
      await expect(verifyCompletedCellHashes(dir, cp)).resolves.toBeUndefined();
      await expect(
        commitG2BlindBCell(dir, {
          schemaVersion: 1,
          runId: G2_V11_RUN_ID,
          slot: 1,
          taskKeyHash: sha(cells[0].taskNaturalKey),
          stage: "C1",
          qualification: "qualified_for_blind_review",
          text: "overwrite",
        }),
      ).rejects.toThrow(/overwrite/u);
      const summary = await generateCompleteBlindArtifact(dir, manifest());
      expect(summary).toMatchObject({
        itemCount: 48,
        aCount: 24,
        bCount: 24,
        pairCount: 24,
      });
      expect(
        (await fs.stat(path.join(dir, "blind-artifact.json"))).mode & 0o777,
      ).toBe(0o600);
      await fs.unlink(
        path.join(
          dir,
          "blind-b-cells",
          `${sha(cells[23].taskNaturalKey)}.json`,
        ),
      );
      await expect(verifyCompletedCellHashes(dir, cp)).rejects.toThrow();
    } finally {
      await fs.rm(dir, { recursive: true });
    }
  });
});
