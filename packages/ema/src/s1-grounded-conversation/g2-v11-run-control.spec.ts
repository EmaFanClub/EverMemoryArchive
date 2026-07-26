import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  G2_FULL_MATRIX_BOUNDARY_FILES,
  G2_FULL_MATRIX_RUNNER_HASH,
  G2_FULL_MATRIX_RUNNER_VERSION,
  G2_V14_RUN_ID,
  g2FixtureHashes,
  g2FixtureSetHash,
  g2UsageMappingFixtureHash,
  verifyExecutableManifest,
  verifyManifestSourceFiles,
  type G2ExecutableManifest,
} from "./index.js";

const REPOSITORY_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../..",
);
const repoPath = (...parts: string[]) => path.join(REPOSITORY_ROOT, ...parts);

const REQUIRED_SOURCES = G2_FULL_MATRIX_BOUNDARY_FILES;
const RUBRIC_HASH =
  "e496de0d1410be0db4620dc4ef842da94cc70435a4fba3967905e848507d6dfc";
const sha = (value: string) => createHash("sha256").update(value).digest("hex");

function manifest(): G2ExecutableManifest {
  return {
    schemaVersion: 14,
    runId: G2_V14_RUN_ID,
    gate: "G2",
    state: "execution-approved",
    runPurpose: "full_matrix",
    runnerBinding: {
      version: G2_FULL_MATRIX_RUNNER_VERSION,
      hash: G2_FULL_MATRIX_RUNNER_HASH,
      sourceFiles: Object.fromEntries(
        REQUIRED_SOURCES.map((source, index) => [
          source,
          source.endsWith("s0-emotional-value-rubric.md")
            ? RUBRIC_HASH
            : sha(`${index}:${source}`),
        ]),
      ),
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
      fixtureHashes: g2FixtureHashes(),
      blindSeed: "s1-g2-full-matrix-v14-20260726-blind-v1",
      stages: ["P0", "C1", "C2", "C3", "C4"],
      textDeadlineMs: 30_000,
      embeddingDeadlineMs: 15_000,
      usageMappingFixtureHash: g2UsageMappingFixtureHash(),
    },
    fullMatrixAudit: {
      fixtureHashes: g2FixtureHashes(),
      stagePaidIncrements: { C1: 1, C2: 3, C3: 8, C4: 12 },
      historicalTextProviderAttempts: 9,
      aggregateTextProviderAttempts: 33,
      normalAttemptsPerKey: 1,
      paidFaultAttempts: 0,
      channelAttempts: 0,
      outboundAttempts: 0,
    },
    blindEvaluation: {
      rubricPath: "docs/quality/s0-emotional-value-rubric.md",
      rubricSha256: RUBRIC_HASH,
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
  };
}

function signed(value: G2ExecutableManifest) {
  const raw = `${JSON.stringify(value, null, 2)}\n`;
  const manifestSha256 = sha(raw);
  return {
    raw,
    approval: {
      runId: value.runId,
      manifestSha256,
      opsApproved: true,
      qaApproved: true,
      opsSignature: {
        signerRole: "ema_ops" as const,
        boundManifestSha256: manifestSha256,
        boundRunnerVersion: G2_FULL_MATRIX_RUNNER_VERSION,
        boundRunnerHash: G2_FULL_MATRIX_RUNNER_HASH,
      },
      qaSignature: {
        signerRole: "ema_qa" as const,
        boundManifestSha256: manifestSha256,
        boundRunnerVersion: G2_FULL_MATRIX_RUNNER_VERSION,
        boundRunnerHash: G2_FULL_MATRIX_RUNNER_HASH,
      },
    },
  };
}

function verify(value: G2ExecutableManifest) {
  const binding = signed(value);
  return verifyExecutableManifest(value, binding.raw, binding.approval);
}

describe("G2 v14 full-matrix contract", () => {
  it("binds the exact v14 run ID, runner version, history9 and aggregate33", () => {
    const value = manifest();
    expect(verify(value)).toMatchObject({
      runId: G2_V14_RUN_ID,
      kind: "full_matrix",
    });
    expect(value.runnerBinding?.version).toBe("g2-full-matrix-runner-v7");
    expect(value.fullMatrixAudit).toMatchObject({
      historicalTextProviderAttempts: 9,
      aggregateTextProviderAttempts: 33,
    });

    const superseded = structuredClone(value);
    superseded.runId = "s1-g2-full-matrix-v13-20260726";
    expect(() => verify(superseded)).toThrow(/superseded/u);

    for (const mutate of [
      (copy: G2ExecutableManifest) => (copy.runId = `${G2_V14_RUN_ID}-alias`),
      (copy: G2ExecutableManifest) =>
        (copy.runnerBinding!.version = "g2-full-matrix-runner-v3"),
      (copy: G2ExecutableManifest) =>
        (copy.fullMatrixAudit!.historicalTextProviderAttempts = 8),
      (copy: G2ExecutableManifest) =>
        (copy.fullMatrixAudit!.aggregateTextProviderAttempts = 32),
    ]) {
      const drift = structuredClone(value);
      mutate(drift);
      expect(() => verify(drift)).toThrow();
    }
  });

  it("requires the exact closed behavior-boundary source list including g2-sandbox and rejects extras", () => {
    const sources = manifest().runnerBinding!.sourceFiles!;
    expect(Object.keys(sources).sort()).toEqual([...REQUIRED_SOURCES].sort());
    expect(sources).toHaveProperty(
      "packages/ema/src/s1-grounded-conversation/g2-sandbox.ts",
    );

    for (const source of REQUIRED_SOURCES) {
      const drift = manifest();
      delete drift.runnerBinding!.sourceFiles![source];
      expect(() => verify(drift), source).toThrow(/strict v14/u);
    }
    const extra = manifest();
    extra.runnerBinding!.sourceFiles!["extra.ts"] = "f".repeat(64);
    expect(() => verify(extra)).toThrow(/strict v14/u);
  });

  it("rejects schema-version drift and all older full-matrix lineages", () => {
    const schemaDrift = manifest();
    schemaDrift.schemaVersion = 13;
    expect(() => verify(schemaDrift)).toThrow(/strict v14/u);
    for (const runId of [
      "s1-g2-real-v2-20260725",
      "s1-g2-real-v3-20260725",
      "s1-g2-real-v4-20260725",
      "s1-g2-full-matrix-v7-20260725",
      "s1-g2-full-matrix-v8-20260725",
      "s1-g2-full-matrix-v11-20260725",
      "s1-g2-full-matrix-v12-20260725",
      "s1-g2-full-matrix-v13-20260726",
    ]) {
      const old = manifest();
      old.runId = runId;
      expect(() => verify(old), runId).toThrow(/superseded/u);
    }
  });

  it("requires fresh immutable approvals for v14", () => {
    const value = manifest();
    const raw = `${JSON.stringify(value, null, 2)}\n`;
    expect(() => verifyExecutableManifest(value, raw)).toThrow(/approval/u);
    const stale = signed(value).approval;
    stale.opsSignature.boundRunnerVersion = "g2-full-matrix-runner-v6";
    expect(() => verifyExecutableManifest(value, raw, stale)).toThrow(
      /approval/u,
    );
  });
  it("defaults the CLI to v14 rather than a superseded lineage", async () => {
    const runner = await fs.readFile(
      repoPath("scripts/s1-g2-model-runner.ts"),
      "utf8",
    );
    expect(runner).toContain(
      ".ema_sandbox/runs/s1-g2-full-matrix-v14-20260726",
    );
    expect(runner).not.toContain(
      'args[1] ?? ".ema_sandbox/runs/s1-g2-real-v4-20260725"',
    );
    expect(runner).toMatch(/loadApprovedG2Run[\s\S]*--paid-provider-dispatch/u);
  });

  it("detects exact bytes drift for every bound behavior file", async () => {
    const dir = await fs.mkdtemp(
      repoPath(".ema_sandbox/runs/g2-source-binding-"),
    );
    try {
      const value = manifest();
      value.runnerBinding!.sourceFiles = Object.fromEntries(
        await Promise.all(
          REQUIRED_SOURCES.map(async (source) => [
            source,
            createHash("sha256")
              .update(await fs.readFile(repoPath(source)))
              .digest("hex"),
          ]),
        ),
      );
      await expect(
        verifyManifestSourceFiles(dir, value),
      ).resolves.toBeUndefined();
      for (const source of REQUIRED_SOURCES) {
        const drift = structuredClone(value);
        drift.runnerBinding!.sourceFiles![source] = "0".repeat(64);
        await expect(
          verifyManifestSourceFiles(dir, drift),
          source,
        ).rejects.toThrow(/sourceFiles drift/u);
      }
    } finally {
      await fs.rm(dir, { recursive: true });
    }
  });
});
