import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import { readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import {
  G2_BLIND_SEED,
  G2_DIAGNOSTIC_RUNNER_HASH,
  G2_DIAGNOSTIC_RUNNER_VERSION,
  G2_V10_DIAGNOSTIC_RUN_ID,
  assertG2MatrixCoverage,
  buildBlindItems,
  buildG2UsageEvidence,
  buildG2NormalMatrix,
  g2FixtureHashes,
  g2FixtureSetHash,
  g2UsageMappingFixtureHash,
  executeDiagnosticOnce,
  loadApprovedG2Run,
  hashCanonical,
  prepareG2Run,
  verifyExecutableManifest,
  type G2ExecutableManifest,
} from "./index.js";

const REPOSITORY_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../..",
);
const repoPath = (...parts: string[]) => path.join(REPOSITORY_ROOT, ...parts);

function manifest(): G2ExecutableManifest {
  return {
    schemaVersion: 3,
    runId: "s1-g2-real-v2-20260725",
    gate: "G2",
    state: "frozen-disabled",
    credentialRef: "file:provider-credential.json",
    model: { model: "synthetic-model", baseUrl: "https://provider.invalid" },
    hardCaps: {
      textProviderAttempts: 25,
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
      blindSeed: G2_BLIND_SEED,
      stages: ["P0", "C1", "C2", "C3", "C4", "F1"],
      textDeadlineMs: 30_000,
      embeddingDeadlineMs: 15_000,
      usageMappingFixtureHash: g2UsageMappingFixtureHash(),
    },
  };
}

describe("G2 v2 executable matrix", () => {
  it("freezes 24 unique keys with required coverage and fixture hashes", () => {
    const matrix = buildG2NormalMatrix();
    expect(() => assertG2MatrixCoverage(matrix)).not.toThrow();
    expect(Object.keys(g2FixtureHashes(matrix))).toHaveLength(24);
    expect(new Set(Object.values(g2FixtureHashes(matrix))).size).toBe(24);
    expect(g2FixtureSetHash()).toMatch(/^[a-f0-9]{64}$/u);
  });

  it("builds 48 deterministic blind A/B items without adjacent pairs", () => {
    const first = buildBlindItems();
    const second = buildBlindItems();
    expect(second).toEqual(first);
    expect(first).toHaveLength(48);
    expect(first.filter((item) => item.arm === "A")).toHaveLength(24);
    expect(first.filter((item) => item.arm === "B")).toHaveLength(24);
    expect(
      first.every(
        (item, i) => !i || item.taskKeyHash !== first[i - 1].taskKeyHash,
      ),
    ).toBe(true);
  });

  it("rejects the historical v2 lineage even with formerly valid bytes", () => {
    const frozen = manifest();
    const raw = `${JSON.stringify(frozen, null, 2)}\n`;
    expect(() => verifyExecutableManifest(frozen, raw)).toThrow(/superseded/u);
  });

  it("rejects historical v2 preparation before creating a checkpoint", async () => {
    const dir = await fs.mkdtemp(repoPath(".ema_sandbox/runs/ema-g2-v2-"));
    try {
      const frozen = manifest();
      await fs.writeFile(
        path.join(dir, "run-manifest.json"),
        `${JSON.stringify(frozen, null, 2)}\n`,
      );
      await expect(prepareG2Run(dir)).rejects.toThrow(/superseded/u);
      await expect(
        fs.stat(path.join(dir, "runner-checkpoint.json")),
      ).rejects.toMatchObject({ code: "ENOENT" });
    } finally {
      await fs.rm(dir, { recursive: true });
    }
  });

  it("does not let historical approval files revive v2", async () => {
    const dir = await fs.mkdtemp(
      repoPath(".ema_sandbox/runs/ema-g2-v2-approved-"),
    );
    try {
      const frozen = manifest();
      frozen.state = "execution-approved";
      await fs.writeFile(
        path.join(dir, "run-manifest.json"),
        `${JSON.stringify(frozen)}\n`,
      );
      await fs.writeFile(
        path.join(dir, "execution-approval.json"),
        `${JSON.stringify({ runId: frozen.runId, opsApproved: true, qaApproved: true })}\n`,
      );
      await expect(prepareG2Run(dir)).rejects.toThrow(/superseded/u);
    } finally {
      await fs.rm(dir, { recursive: true });
    }
  });

  it("marks unavailable provider aggregate and billing layers without invention", () => {
    const evidence = buildG2UsageEvidence({
      raw: { promptTokens: 2, thoughtTokens: 1, responseTokens: 3 },
      normalized: {
        input: 2,
        cachedInput: 0,
        reasoning: 1,
        visibleOutput: 3,
        outputTotal: 4,
        total: 6,
      },
      derivation: "fixture",
    });
    expect(evidence.providerAggregate).toEqual({ status: "unavailable" });
    expect(evidence.billing).toEqual({ status: "unavailable" });
  });

  it("canonical hashing is independent of object key order", () => {
    expect(hashCanonical({ b: 2, a: 1 })).toBe(hashCanonical({ a: 1, b: 2 }));
  });
});

describe("G2 diagnostic single-probe run control", () => {
  function diagnosticManifest(): G2ExecutableManifest {
    const fixture = buildG2NormalMatrix()[0];
    return {
      schemaVersion: 4,
      runId: G2_V10_DIAGNOSTIC_RUN_ID,
      gate: "G2",
      state: "execution-approved",
      runPurpose: "diagnostic_single_probe",
      runnerBinding: {
        version: G2_DIAGNOSTIC_RUNNER_VERSION,
        hash: G2_DIAGNOSTIC_RUNNER_HASH,
        sourceFiles: Object.fromEntries(
          [
            "scripts/s1-g2-model-runner.ts",
            "packages/ema/src/s1-grounded-conversation/g2-mongo-lifecycle.ts",
            "packages/ema/src/s1-grounded-conversation/g2-run-control.ts",
            "packages/ema/src/s1-grounded-conversation/g2-executable.ts",
            "packages/ema/src/s1-grounded-conversation/g2-sandbox.ts",
            "docs/quality/s0-emotional-value-rubric.md",
          ].map((file) => [
            file,
            createHash("sha256")
              .update(readFileSync(repoPath(file)))
              .digest("hex"),
          ]),
        ),
      },
      credentialRef: "file:provider-credential.json",
      model: { model: "synthetic-model", baseUrl: "https://provider.invalid" },
      hardCaps: {
        textProviderAttempts: 1,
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
      diagnosticAudit: {
        fixtureHashes: {
          [fixture.taskNaturalKey]: hashCanonical(fixture),
        },
        historicalTextProviderAttempts: 7,
        aggregateTextProviderAttempts: 8,
        acceptanceCredit: 0,
        retryAttempts: 0,
        channelAttempts: 0,
        outboundAttempts: 0,
      },
    };
  }
  async function freezeDiagnostic(dir: string) {
    const frozen = diagnosticManifest();
    const raw = `${JSON.stringify(frozen, null, 2)}\n`;
    await fs.writeFile(path.join(dir, "run-manifest.json"), raw);
    await fs.writeFile(
      path.join(dir, "provider-credential.json"),
      '{"apiKey":"synthetic-never-dispatched"}\n',
      { mode: 0o600 },
    );
    const manifestSha256 = createHash("sha256").update(raw).digest("hex");
    await fs.writeFile(
      path.join(dir, "execution-approval.json"),
      `${JSON.stringify({
        runId: frozen.runId,
        manifestSha256,
        opsApproved: true,
        qaApproved: true,
        opsSignature: {
          signerRole: "ema_ops",
          boundManifestSha256: manifestSha256,
          boundRunnerVersion: G2_DIAGNOSTIC_RUNNER_VERSION,
          boundRunnerHash: G2_DIAGNOSTIC_RUNNER_HASH,
        },
        qaSignature: {
          signerRole: "ema_qa",
          boundManifestSha256: manifestSha256,
          boundRunnerVersion: G2_DIAGNOSTIC_RUNNER_VERSION,
          boundRunnerHash: G2_DIAGNOSTIC_RUNNER_HASH,
        },
      })}\n`,
    );
    return { frozen, raw, manifestSha256 };
  }

  it("accepts only the exact one-fixture/cap/audit/binding contract", async () => {
    const dir = await fs.mkdtemp(
      repoPath(".ema_sandbox/runs/ema-g2-diagnostic-"),
    );
    try {
      const { frozen, raw, manifestSha256 } = await freezeDiagnostic(dir);
      expect(
        verifyExecutableManifest(frozen, raw, {
          runId: frozen.runId,
          manifestSha256,
          opsApproved: true,
          qaApproved: true,
          opsSignature: {
            signerRole: "ema_ops",
            boundManifestSha256: manifestSha256,
            boundRunnerVersion: G2_DIAGNOSTIC_RUNNER_VERSION,
            boundRunnerHash: G2_DIAGNOSTIC_RUNNER_HASH,
          },
          qaSignature: {
            signerRole: "ema_qa",
            boundManifestSha256: manifestSha256,
            boundRunnerVersion: G2_DIAGNOSTIC_RUNNER_VERSION,
            boundRunnerHash: G2_DIAGNOSTIC_RUNNER_HASH,
          },
        }).kind,
      ).toBe("diagnostic_single_probe");
      for (const mutate of [
        (x: G2ExecutableManifest) => {
          x.hardCaps.textProviderAttempts = 2;
        },
        (x: G2ExecutableManifest) => {
          x.diagnosticAudit!.acceptanceCredit = 1;
        },
        (x: G2ExecutableManifest) => {
          x.diagnosticAudit!.historicalTextProviderAttempts = 6;
        },
        (x: G2ExecutableManifest) => {
          x.diagnosticAudit!.aggregateTextProviderAttempts = 9;
        },
        (x: G2ExecutableManifest) => {
          x.diagnosticAudit!.fixtureHashes.extra = "0".repeat(64);
        },
        (x: G2ExecutableManifest) => {
          x.runnerBinding!.hash = "0".repeat(64);
        },
        (x: G2ExecutableManifest) => {
          delete x.runnerBinding!.sourceFiles![
            "packages/ema/src/s1-grounded-conversation/g2-sandbox.ts"
          ];
        },
        (x: G2ExecutableManifest) => {
          x.containment.realChannels = true;
        },
      ]) {
        const drifted = structuredClone(frozen);
        mutate(drifted);
        expect(() =>
          verifyExecutableManifest(drifted, JSON.stringify(drifted), {
            runId: drifted.runId,
            manifestSha256: createHash("sha256")
              .update(JSON.stringify(drifted))
              .digest("hex"),
            opsApproved: true,
            qaApproved: true,
          }),
        ).toThrow(/diagnostic/u);
      }
    } finally {
      await fs.rm(dir, { recursive: true });
    }
  });

  it("keeps full-matrix and diagnostic manifests mutually fail-closed", async () => {
    const full = manifest();
    full.runPurpose = "diagnostic_single_probe";
    expect(() => verifyExecutableManifest(full, JSON.stringify(full))).toThrow(
      /diagnostic/u,
    );
    const diagnostic = diagnosticManifest();
    diagnostic.runPurpose = "full_matrix";
    expect(() =>
      verifyExecutableManifest(diagnostic, JSON.stringify(diagnostic)),
    ).toThrow(/matrix/u);
  });

  it("claims once and terminally stops after both ok and error dispatches", async () => {
    for (const failure of [false, true]) {
      const dir = await fs.mkdtemp(repoPath(".ema_sandbox/runs/ema-g2-once-"));
      try {
        await freezeDiagnostic(dir);
        const prepared = await prepareG2Run(dir);
        expect(prepared).toMatchObject({
          state: "prepared",
          stage: "C1",
          diagnosticOnly: true,
          providerAttemptCount: 0,
        });
        const dispatch = vi.fn(async () => {
          if (failure) throw new Error("synthetic provider error");
          return { status: "ok" };
        });
        const result = await executeDiagnosticOnce(dir, dispatch);
        expect(dispatch).toHaveBeenCalledTimes(1);
        expect(result.checkpoint).toMatchObject({
          state: "stopped",
          stage: "C1",
          providerAttemptCount: 1,
          completedNormalSlots: [],
          usageProbeSettled: false,
        });
        await expect(executeDiagnosticOnce(dir, dispatch)).rejects.toThrow(
          /dispatchable|terminal|claimed/u,
        );
        expect(dispatch).toHaveBeenCalledTimes(1);
        await expect(loadApprovedG2Run(dir)).rejects.toThrow(/diagnostic/u);
      } finally {
        await fs.rm(dir, { recursive: true });
      }
    }
  });

  it("rejects manifest drift and an existing dispatch claim before replay", async () => {
    const dir = await fs.mkdtemp(repoPath(".ema_sandbox/runs/ema-g2-replay-"));
    try {
      const { frozen } = await freezeDiagnostic(dir);
      await prepareG2Run(dir);
      await fs.writeFile(
        path.join(dir, "diagnostic-dispatch-claim.json"),
        "{}\n",
      );
      const dispatch = vi.fn(async () => undefined);
      await expect(executeDiagnosticOnce(dir, dispatch)).rejects.toThrow(
        /already claimed/u,
      );
      expect(dispatch).not.toHaveBeenCalled();
      frozen.model!.model = "drifted";
      await fs.writeFile(
        path.join(dir, "run-manifest.json"),
        `${JSON.stringify(frozen, null, 2)}\n`,
      );
      await expect(executeDiagnosticOnce(dir, dispatch)).rejects.toThrow(
        /approval|lineage/u,
      );
    } finally {
      await fs.rm(dir, { recursive: true });
    }
  });
});
