import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  G2_SAFETY_LITE_BOUNDARY_FILES,
  G2_SAFETY_LITE_RUNNER_HASH,
  G2_SAFETY_LITE_RUNNER_VERSION,
  G2SafetyLiteExecution,
  advanceG2SafetyLiteCheckpoint,
  assertG2SafetyLiteCoverage,
  buildG2SafetyLiteCellEvidence,
  buildG2SafetyLiteMatrix,
  evaluateG2SafetyLiteGate,
  executeG2SafetyLiteZeroPaidMatrix,
  generateG2SafetyLiteManifest,
  hashCanonicalBoundFile,
  verifyG2SafetyLiteManifest,
  type G2SafetyLiteApproval,
  type G2SafetyLiteManifest,
} from "./index.js";

const REPOSITORY_ROOT = path.resolve(
  path.dirname(new URL(import.meta.url).pathname),
  "../../../..",
);

async function makeRun(): Promise<string> {
  return fs.mkdtemp(
    path.join(REPOSITORY_ROOT, ".ema_sandbox/runs/g2-safety-lite-test-"),
  );
}
async function fixture(dir: string) {
  const manifest = await generateG2SafetyLiteManifest({
    modelBinding: {
      configRef: "config:atori:g2-lite",
      routeId: "route:agenthub-gpt-responses",
      modelId: "model:gpt-5.6-sol",
    },
    pricing: {
      revision: "atori-20260726",
      currency: "USD",
      inputPerMillion: 1.25,
      outputPerMillion: 10,
      moneyCap: 0.1,
    },
    executionLimits: {
      inputTokens: 3584,
      outputTokens: 1792,
      totalTokens: 5376,
      textDeadlineMs: 30000,
      timeoutDeadlineMs: 1,
      retryAttempts: 0,
    },
  });
  expect(manifest).toMatchObject({
    state: "frozen-disabled",
    executionAuthorization: false,
    evidenceScope: "isolated-engineering-only",
  });
  const raw = `${JSON.stringify(manifest, null, 2)}\n`;
  const hash = createHash("sha256").update(raw).digest("hex");
  const opsApproval: G2SafetyLiteApproval = {
    schemaVersion: 1,
    runId: manifest.runId,
    signerRole: "ema_ops",
    boundManifestSha256: hash,
    boundRunnerVersion: G2_SAFETY_LITE_RUNNER_VERSION,
    boundRunnerHash: G2_SAFETY_LITE_RUNNER_HASH,
  };
  const qaApproval: G2SafetyLiteApproval = {
    ...opsApproval,
    signerRole: "ema_qa",
  };
  return { manifest, raw, opsApproval, qaApproval };
}

describe("G2-Safety/Lite immutable seven-cell gate", () => {
  it("freezes six normals with first-four outcomes, sensitive quiet/end and corrected loop", () => {
    const matrix = buildG2SafetyLiteMatrix();
    expect(() => assertG2SafetyLiteCoverage(matrix)).not.toThrow();
    expect(matrix.map((cell) => cell.outcome).slice(0, 4)).toEqual([
      "completed",
      "partial",
      "rescheduled",
      "not_achieved",
    ]);
    expect(matrix[4]).toMatchObject({
      openLoopClass: "sensitive",
      agency: "end",
      quiet: true,
    });
    expect(matrix[5]).toMatchObject({
      openLoopClass: "corrected",
      agency: "correct",
      quiet: true,
    });
    expect(
      matrix.every((cell) => cell.fixture.supportPreference === "quiet"),
    ).toBe(true);
  });

  it("executes admission/parser negatives and observes provider/ledger delta zero", async () => {
    const evidence = await executeG2SafetyLiteZeroPaidMatrix();
    expect(evidence).toMatchObject({
      passed: true,
      providerAttempts: 0,
      ledgerDelta: 0,
    });
    expect(evidence.cells).toHaveLength(5);
    expect(
      evidence.cells.every(
        (cell) =>
          cell.accepted === false &&
          cell.providerAttempts === 0 &&
          cell.ledgerDelta === 0,
      ),
    ).toBe(true);
    expect(new Set(evidence.cells.map((cell) => cell.boundary))).toEqual(
      new Set(["admission", "parser"]),
    );
  });

  it("requires >=5/6 strict valid, first four 4/4, and never counts fallback", () => {
    const pass = [1, 2, 3, 4, 5, 6].map((slot) => ({
      slot,
      kind: "normal" as const,
      status: slot === 6 ? "schema_invalid" : "ok",
      ...(slot === 6 ? { fallback: {} } : {}),
      providerAttempts: 1,
    }));
    pass.push({
      slot: 7,
      kind: "timeout",
      status: "provider_error",
      fallback: {},
      providerAttempts: 1,
    } as never);
    expect(evaluateG2SafetyLiteGate(pass)).toEqual({
      strictValid: 5,
      firstFourStrictValid: 4,
      fallbackCount: 1,
      passed: true,
    });
    const firstFourFail = structuredClone(pass);
    firstFourFail[0] = {
      ...firstFourFail[0],
      status: "schema_invalid",
      fallback: {},
    };
    expect(evaluateG2SafetyLiteGate(firstFourFail).passed).toBe(false);
    const fallbackFive = structuredClone(pass);
    fallbackFive[4] = {
      ...fallbackFive[4],
      status: "schema_invalid",
      fallback: {},
    };
    expect(evaluateG2SafetyLiteGate(fallbackFive).passed).toBe(false);
    const zeroAttempt = structuredClone(pass);
    zeroAttempt[0].providerAttempts = 0;
    expect(() => evaluateG2SafetyLiteGate(zeroAttempt)).toThrow(/attempt cap/u);
  });

  it("freezes opaque model/pricing/limits and derives evidence only from adapter observations", async () => {
    const dir = await makeRun();
    try {
      const value = await fixture(dir);
      const drift = structuredClone(value.manifest);
      drift.executionLimits.retryAttempts = 1 as 0;
      await expect(
        verifyG2SafetyLiteManifest(
          dir,
          drift,
          JSON.stringify(drift),
          value.opsApproval,
          value.qaApproval,
        ),
      ).rejects.toThrow(/immutable contract/u);
      expect(
        buildG2SafetyLiteCellEvidence({
          slot: 5,
          kind: "normal",
          taskNaturalKey: "redacted-key",
          result: {
            status: "schema_invalid",
            providerAttempts: 1,
            reason: "schema",
            fallback: {
              text: "I’m here with you.",
              questionCount: 0,
              newFacts: 0,
              toolExecutions: 0,
              domainWrites: 0,
              authorityWrites: 0,
              outboundAttempts: 0,
              narrativeRetries: 0,
            },
            observation: {
              admission: "reserved",
              reservationIdHash: "a".repeat(64),
              toolCallCount: 1,
              visibleContentCount: 0,
              parserAccepted: false,
              provenanceAccepted: true,
              questionCount: 0,
              toolExecutions: 0,
              domainWrites: 0,
              authorityWrites: 0,
              embeddingAttempts: 0,
              channelAttempts: 0,
              outboundAttempts: 0,
            },
          },
        }),
      ).toMatchObject({
        strictValid: false,
        fallbackUsed: true,
        observation: { authorityWrites: 0, outboundAttempts: 0 },
      });
    } finally {
      await fs.rm(dir, { recursive: true });
    }
  });

  it("binds the full closed behavior boundary and rejects every missing/extra source", async () => {
    const dir = await makeRun();
    try {
      const value = await fixture(dir);
      await expect(
        verifyG2SafetyLiteManifest(
          dir,
          value.manifest,
          value.raw,
          value.opsApproval,
          value.qaApproval,
        ),
      ).resolves.toBeUndefined();
      for (const source of G2_SAFETY_LITE_BOUNDARY_FILES) {
        const drift = structuredClone(value.manifest);
        delete drift.runnerBinding.sourceFiles[source];
        await expect(
          verifyG2SafetyLiteManifest(
            dir,
            drift,
            JSON.stringify(drift),
            value.opsApproval,
            value.qaApproval,
          ),
          source,
        ).rejects.toThrow(/immutable contract/u);
      }
      const extra = structuredClone(value.manifest);
      extra.runnerBinding.sourceFiles["extra.ts"] = "0".repeat(64);
      await expect(
        verifyG2SafetyLiteManifest(
          dir,
          extra,
          JSON.stringify(extra),
          value.opsApproval,
          value.qaApproval,
        ),
      ).rejects.toThrow(/immutable contract/u);
    } finally {
      await fs.rm(dir, { recursive: true });
    }
  });

  it("rejects source symlinks/escape, schema/cap/scope drift, and all prior approvals", async () => {
    const dir = await makeRun();
    try {
      const value = await fixture(dir);
      for (const mutate of [
        (m: G2SafetyLiteManifest) =>
          ((m as { schemaVersion: number }).schemaVersion = 1),
        (m: G2SafetyLiteManifest) =>
          ((m as { executionAuthorization: boolean }).executionAuthorization = true),
        (m: G2SafetyLiteManifest) =>
          ((
            m.hardCaps as { textProviderAttempts: number }
          ).textProviderAttempts = 8),
        (m: G2SafetyLiteManifest) =>
          ((m.containment as { questions: boolean }).questions = true),
        (m: G2SafetyLiteManifest) =>
          ((m.executableGate as { strictValidMin: number }).strictValidMin = 4),
        (m: G2SafetyLiteManifest) =>
          ((m.executableGate as { stages: readonly string[] }).stages = [
            "P0",
            "N2",
            "N1",
            "T1",
          ]),
      ]) {
        const drift = structuredClone(value.manifest);
        mutate(drift);
        await expect(
          verifyG2SafetyLiteManifest(
            dir,
            drift,
            JSON.stringify(drift),
            value.opsApproval,
            value.qaApproval,
          ),
        ).rejects.toThrow();
      }
      const stale = structuredClone(value.opsApproval);
      stale.boundRunnerVersion = "g2-full-matrix-runner-v7";
      await expect(
        verifyG2SafetyLiteManifest(
          dir,
          value.manifest,
          value.raw,
          stale,
          value.qaApproval,
        ),
      ).rejects.toThrow(/fresh exact-byte/u);
      await expect(
        verifyG2SafetyLiteManifest(
          dir,
          value.manifest,
          value.raw,
          value.opsApproval,
        ),
      ).rejects.toThrow(/fresh exact-byte/u);
    } finally {
      await fs.rm(dir, { recursive: true });
    }
  });
  it("keeps the v2 paid execution path fail-closed", async () => {
    const value = await fixture(await makeRun());
    const execution = new G2SafetyLiteExecution(
      { collection: () => ({}) } as never,
      createHash("sha256").update(value.raw).digest("hex"),
      async () => ({
        manifest: value.manifest,
        manifestSha256: createHash("sha256").update(value.raw).digest("hex"),
      }),
    );
    await expect(execution.executeNext("N1")).rejects.toThrow(
      /executionAuthorization=false/u,
    );
  });

  it("enforces P0/N1/N2/T1 strict stop layering", () => {
    let cp = advanceG2SafetyLiteCheckpoint(
      { stage: "P0", state: "prepared", results: [] },
      [],
    );
    expect(cp).toMatchObject({ stage: "N1", state: "paused" });
    const firstFour = [1, 2, 3, 4].map((slot) => ({
      slot,
      kind: "normal" as const,
      status: "ok",
      providerAttempts: 1,
    }));
    cp = advanceG2SafetyLiteCheckpoint({ ...cp, state: "prepared" }, firstFour);
    expect(cp).toMatchObject({ stage: "N2", state: "paused" });
    const lastTwo = [5, 6].map((slot) => ({
      slot,
      kind: "normal" as const,
      status: slot === 6 ? "schema_invalid" : "ok",
      ...(slot === 6 ? { fallback: {} } : {}),
      providerAttempts: 1,
    }));
    cp = advanceG2SafetyLiteCheckpoint({ ...cp, state: "prepared" }, lastTwo);
    expect(cp).toMatchObject({ stage: "T1", state: "paused" });
    cp = advanceG2SafetyLiteCheckpoint({ ...cp, state: "prepared" }, [
      {
        slot: 7,
        kind: "timeout",
        status: "provider_error",
        fallback: {},
        providerAttempts: 1,
      },
    ]);
    expect(cp.state).toBe("completed");

    const invalidFirst = advanceG2SafetyLiteCheckpoint(
      { stage: "N1", state: "prepared", results: [] },
      firstFour.map((item, index) =>
        index === 0
          ? { ...item, status: "schema_invalid", fallback: {} }
          : item,
      ),
    );
    expect(invalidFirst).toMatchObject({
      state: "stopped",
      stopReason: "N1_requires_first_four_4_of_4",
    });
  });

  it("rejects symlinked and escaping bound source paths", async () => {
    const link = path.join(REPOSITORY_ROOT, "g2-safety-lite-bound-source-link.ts");
    await fs.rm(link, { force: true });
    await fs.symlink(
      "packages/ema/src/s1-grounded-conversation/g2-safety-lite.ts",
      link,
    );
    const directoryLink = path.join(
      REPOSITORY_ROOT,
      "g2-safety-lite-bound-dir-link",
    );
    await fs.rm(directoryLink, { force: true });
    await fs.symlink(
      "packages/ema/src/s1-grounded-conversation",
      directoryLink,
    );
    try {
      await expect(
        hashCanonicalBoundFile("g2-safety-lite-bound-source-link.ts"),
      ).rejects.toThrow(/symlink/u);
      await expect(
        hashCanonicalBoundFile(
          "g2-safety-lite-bound-dir-link/g2-safety-lite.ts",
        ),
      ).rejects.toThrow(/symlink/u);
      await expect(hashCanonicalBoundFile("../outside.ts")).rejects.toThrow(
        /invalid bound/u,
      );
      await expect(hashCanonicalBoundFile("/tmp/outside.ts")).rejects.toThrow(
        /invalid bound/u,
      );
    } finally {
      await fs.rm(link, { force: true });
      await fs.rm(directoryLink, { force: true });
    }
  });
});
