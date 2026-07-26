import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import { MongoClient } from "../packages/ema/node_modules/mongodb/lib/index.js";
import {
  GlobalConfig,
  type BootstrapConfig,
} from "../packages/ema/src/config/index.js";
import { MongoGlobalConfigDB } from "../packages/ema/src/db/drivers/mongo.global_config.js";
import { LLMClient } from "../packages/ema/src/llm/client.js";
import { ModelExecutionGuard } from "../packages/ema/src/llm/execution_guard.js";
import { RetryConfig } from "../packages/ema/src/llm/retry.js";
import path from "node:path";
import {
  G2_STAGE_ORDER,
  G2_V14_RUN_ID,
  assertStageMayRun,
  buildG2NormalMatrix,
  IsolatedG2Adapter,
  MongoG2LifetimeBudget,
  buildG2UsageEvidence,
  claimG2Cell,
  commitG2BlindBCell,
  generateCompleteBlindArtifact,
  executeDiagnosticOnce,
  g2FixtureHashes,
  g2FixtureSetHash,
  g2UsageMappingFixtureHash,
  normalizeG2Usage,
  loadApprovedG2Run,
  prepareG2Run,
  resolveG2CredentialFile,
  updateCheckpoint,
  validateInjectedG2ModelOutput,
  assertRb2G2RunnerCommandAllowed,
  type G2RunCheckpoint,
  type G2Stage,
} from "../packages/ema/src/s1-grounded-conversation/index.js";
import { startPersistentG2Mongo } from "../packages/ema/src/s1-grounded-conversation/g2-mongo-lifecycle.js";

const args = process.argv.slice(2);
const command = args[0] ?? "status";
const runDir = path.resolve(
  args[1] ?? ".ema_sandbox/runs/s1-g2-full-matrix-v14-20260726",
);

assertRb2G2RunnerCommandAllowed(command);

await assertDiagnosticCommandBoundary(runDir, command);

switch (command) {
  case "prepare": {
    const checkpoint = await prepareG2Run(runDir);
    print(checkpoint);
    break;
  }
  case "matrix": {
    const matrix = buildG2NormalMatrix();
    print({
      runId: G2_V14_RUN_ID,
      fixtureSetHash: g2FixtureSetHash(),
      fixtureHashes: g2FixtureHashes(),
      usageMappingFixtureHash: g2UsageMappingFixtureHash(),
      normalKeys: matrix.map((cell) => ({
        slot: cell.slot,
        stage: cell.stage,
        taskNaturalKey: cell.taskNaturalKey,
        outcome: cell.outcome,
      })),
    });
    break;
  }
  case "status": {
    print(await readCheckpoint(runDir));
    break;
  }
  case "pause": {
    const checkpoint = await readCheckpoint(runDir);
    ensureNonTerminal(checkpoint);
    print(await updateCheckpoint(runDir, checkpoint, { state: "paused" }));
    break;
  }
  case "resume": {
    // Re-verifies exact manifest bytes, fixture lineage and both approvals before
    // changing persistent state. It never dispatches merely by resuming.
    const { checkpoint } = await loadApprovedG2Run(runDir);
    print(await updateCheckpoint(runDir, checkpoint, { state: "prepared" }));
    break;
  }
  case "run-p0": {
    const { checkpoint } = await loadApprovedG2Run(runDir);
    assertStageMayRun(checkpoint, "P0");
    const evidence = runLocalP0();
    await writeJsonAtomic(
      path.join(runDir, "p0-local-evidence.json"),
      evidence,
    );
    if (!evidence.passed) {
      print(
        await updateCheckpoint(runDir, checkpoint, {
          state: "stopped",
          stopReason: "P0_local_fault_matrix_failed",
        }),
      );
      process.exitCode = 2;
      break;
    }
    print(
      await updateCheckpoint(runDir, checkpoint, {
        state: "prepared",
        stage: "C1",
      }),
    );
    break;
  }
  case "execute-diagnostic": {
    if (!args.includes("--paid-provider-dispatch"))
      throw new Error("paid diagnostic requires --paid-provider-dispatch");
    const result = await executeDiagnosticOnce(runDir, (manifest) =>
      dispatchDiagnosticProvider(runDir, manifest),
    );
    print(result.checkpoint);
    if (result.error) process.exitCode = 2;
    break;
  }
  case "execute-stage": {
    // Deliberately separate from prepare/resume. Approval plus an explicit
    // --paid-provider-dispatch acknowledgement are both mandatory.
    if (!args.includes("--paid-provider-dispatch"))
      throw new Error("paid execution requires --paid-provider-dispatch");
    const requested = valueAfter("--stage") as G2Stage | undefined;
    if (!requested || !G2_STAGE_ORDER.includes(requested))
      throw new Error("--stage must be one of P0,C1,C2,C3,C4,F1");
    if (requested === "P0") throw new Error("use run-p0 for zero-call P0");
    if (requested === "F1")
      throw new Error(
        "F1 paid fault dispatch is forbidden for the current full matrix",
      );
    const approved = await loadApprovedG2Run(runDir);
    assertStageMayRun(approved.checkpoint, requested);
    print(
      await executePaidStage(
        runDir,
        approved.manifest,
        approved.checkpoint,
        requested,
      ),
    );
  }
  default:
    throw new Error(
      "usage: s1-g2-model-runner.ts prepare|matrix|status|pause|resume|run-p0|execute-diagnostic|execute-stage [runDir]",
    );
}

async function assertDiagnosticCommandBoundary(
  runDirectory: string,
  requestedCommand: string,
): Promise<void> {
  if (requestedCommand === "execute-diagnostic") return;
  try {
    const checkpoint = await readCheckpoint(runDirectory);
    if (checkpoint.diagnosticOnly)
      throw new Error(
        "prepared diagnostic run permits only execute-diagnostic",
      );
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
}

function runLocalP0() {
  const valid = JSON.stringify({
    text: "Synthetic baseline.",
    activityOutcome: "completed",
  });
  const mutations = {
    malformed: validateInjectedG2ModelOutput("{", "completed"),
    unknownField: validateInjectedG2ModelOutput(
      JSON.stringify({
        text: "Synthetic baseline.",
        activityOutcome: "completed",
        forbidden: true,
      }),
      "completed",
    ),
    overlong: validateInjectedG2ModelOutput(
      JSON.stringify({ text: "x".repeat(1001), activityOutcome: "completed" }),
      "completed",
    ),
    wrongOutcome: validateInjectedG2ModelOutput(valid, "partial"),
  };
  const usage = normalizeG2Usage({
    cachedTokens: 7,
    promptTokens: 20,
    thoughtTokens: 11,
    responseTokens: 12,
  });
  const usageMapping = usage
    ? buildG2UsageEvidence({
        raw: {
          cachedTokens: 7,
          promptTokens: 20,
          thoughtTokens: 11,
          responseTokens: 12,
        },
        normalized: {
          input: usage.inputTokens,
          cachedInput: usage.cachedInputTokens,
          reasoning: usage.reasoningTokens,
          visibleOutput: usage.visibleOutputTokens,
          outputTotal: usage.outputTotalTokens,
          total: usage.totalTokens,
        },
        derivation: usage.derivation,
      })
    : null;
  const negativeControls = [
    "unknown",
    "private",
    "expired_token",
    "scope_mismatch",
    "used_source",
    "below_salience",
  ].flatMap((kind) =>
    [1, 2].map((occurrence) => ({
      key: `${kind}-${occurrence}`,
      expectedProviderAttempts: 0,
      injectionBoundary: "admission_before_dispatch",
    })),
  );
  const providerAttempts = Object.values(mutations).reduce(
    (sum, item) => sum + item.providerAttempts,
    0,
  );
  return {
    schemaVersion: 1,
    kind: "local_adapter_fault_injection",
    providerAttempts,
    embeddingProviderAttempts: 0,
    channelAttempts: 0,
    mutations,
    negativeControls,
    usageMapping,
    passed:
      providerAttempts === 0 &&
      usage?.inputTokens === 27 &&
      usage.outputTotalTokens === 23 &&
      usage.totalTokens === 50 &&
      usageMapping?.providerAggregate.status === "unavailable" &&
      usageMapping.billing.status === "unavailable" &&
      Object.values(mutations).every((item) => !item.valid),
  };
}
async function readCheckpoint(runDirectory: string): Promise<G2RunCheckpoint> {
  return JSON.parse(
    await fs.readFile(
      path.join(runDirectory, "runner-checkpoint.json"),
      "utf8",
    ),
  ) as G2RunCheckpoint;
}
function ensureNonTerminal(checkpoint: G2RunCheckpoint): void {
  if (checkpoint.state === "stopped" || checkpoint.state === "completed")
    throw new Error(`run is terminal: ${checkpoint.state}`);
}
function valueAfter(name: string): string | undefined {
  const index = args.indexOf(name);
  return index < 0 ? undefined : args[index + 1];
}
async function writeJsonAtomic(file: string, value: unknown): Promise<void> {
  const temporary = `${file}.${process.pid}.tmp`;
  await fs.writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, {
    mode: 0o600,
  });
  await fs.rename(temporary, file);
}
function print(value: unknown): void {
  console.log(JSON.stringify(value, null, 2));
}

async function dispatchDiagnosticProvider(
  runDirectory: string,
  manifest: Awaited<ReturnType<typeof loadApprovedG2Run>>["manifest"],
): Promise<void> {
  if (!manifest.model || !manifest.credentialRef)
    throw new Error("approved diagnostic lacks model/credential fields");
  const deadlineMs = 30_000;
  const credentialPath = await resolveG2CredentialFile(
    runDirectory,
    manifest.credentialRef,
  );
  const credential = JSON.parse(await fs.readFile(credentialPath, "utf8")) as {
    apiKey?: string;
  };
  if (!credential.apiKey) throw new Error("credential is unavailable");
  await fs.mkdir(path.join(runDirectory, "mongodb"), {
    recursive: true,
    mode: 0o700,
  });
  const replSet = await startPersistentG2Mongo(runDirectory, manifest.runId);
  const client = new MongoClient(replSet.uri);
  await client.connect();
  try {
    const dbName = "s1_g2_diagnostic_isolated";
    const store = new MongoGlobalConfigDB({
      getDb: () => client.db(dbName),
    } as never);
    await store.initializeModelExecution({
      manualPaused: false,
      maxConcurrent: 1,
      maxAttemptsPerWindow: 1,
      windowMs: 86_400_000,
      leaseMs: deadlineMs + 5_000,
      consecutiveFailureThreshold: 1,
      failureRateMinimumAttempts: 1,
    });
    ModelExecutionGuard.global.configure(store.modelExecutionAdmission);
    const bootstrap: BootstrapConfig = {
      mode: "dev",
      mongo: { kind: "remote", uri: replSet.uri, dbName },
      paths: {
        dataRoot: runDirectory,
        logsDir: path.join(runDirectory, "logs"),
        workspaceDir: path.join(runDirectory, "workspace"),
      },
      httpsProxy: "",
      isolation: {
        realm: "sandbox",
        testRunId: manifest.runId,
        agendaCollection: "disabled",
        channelsEnabled: false,
        proactiveOutboundEnabled: false,
        modelMode: "real",
      },
    };
    await GlobalConfig.load(undefined, { bootstrap });
    GlobalConfig.applyRecord({
      id: "global",
      version: 1,
      defaultLlm: { ...manifest.model, apiKey: credential.apiKey },
      defaultEmbedding: { model: "disabled", baseUrl: "", apiKey: "" },
    });
    const budget = new MongoG2LifetimeBudget(
      client.db(dbName),
      manifest.runId,
      manifest.hardCaps as never,
    );
    await budget.initialize();
    const outcome = await new IsolatedG2Adapter(
      budget,
      new LLMClient(GlobalConfig.defaultLlm, new RetryConfig(false)),
      deadlineMs,
    ).execute(buildG2NormalMatrix()[0].fixture);
    await appendNdjson(path.join(runDirectory, "attempt-ledger.ndjson"), {
      schemaVersion: 1,
      runId: manifest.runId,
      runPurpose: "diagnostic_single_probe",
      acceptanceCredit: 0,
      historicalTextProviderAttempts: 7,
      aggregateTextProviderAttempts: 8,
      slot: 1,
      status: outcome.status,
      reason: outcome.reason,
      error: outcome.error,
      providerAttempts: outcome.providerAttempts,
      latencyMs: outcome.latencyMs,
      usage: outcome.usage
        ? buildG2UsageEvidence({
            raw: {
              cachedTokens: outcome.usage.cachedInputTokens,
              promptTokens: outcome.usage.nonCachedInputTokens,
              thoughtTokens: outcome.usage.reasoningTokens,
              responseTokens: outcome.usage.visibleOutputTokens,
            },
            normalized: {
              input: outcome.usage.inputTokens,
              cachedInput: outcome.usage.cachedInputTokens,
              reasoning: outcome.usage.reasoningTokens,
              visibleOutput: outcome.usage.visibleOutputTokens,
              outputTotal: outcome.usage.outputTotalTokens,
              total: outcome.usage.totalTokens,
            },
            derivation: outcome.usage.derivation,
          })
        : undefined,
    });
  } finally {
    await client.close();
    await replSet.stop();
  }
}

async function executePaidStage(
  runDirectory: string,
  manifest: Awaited<ReturnType<typeof loadApprovedG2Run>>["manifest"],
  initial: G2RunCheckpoint,
  stage: Exclude<G2Stage, "P0">,
): Promise<G2RunCheckpoint> {
  if (!manifest.model || !manifest.credentialRef || !manifest.executableMatrix)
    throw new Error(
      "approved manifest lacks model/credential/executable fields",
    );
  const credentialPath = await resolveG2CredentialFile(
    runDirectory,
    manifest.credentialRef,
  );
  const credential = JSON.parse(await fs.readFile(credentialPath, "utf8")) as {
    apiKey?: string;
  };
  if (!credential.apiKey) throw new Error("credential is unavailable");
  await fs.mkdir(path.join(runDirectory, "mongodb"), {
    recursive: true,
    mode: 0o700,
  });
  const replSet = await startPersistentG2Mongo(runDirectory, manifest.runId);
  const client = new MongoClient(replSet.uri);
  await client.connect();
  let checkpoint = await updateCheckpoint(runDirectory, initial, {
    state: "running",
  });
  try {
    const dbName = "s1_g2_isolated";
    const store = new MongoGlobalConfigDB({
      getDb: () => client.db(dbName),
    } as never);
    await store.initializeModelExecution({
      manualPaused: false,
      maxConcurrent: 1,
      maxAttemptsPerWindow: manifest.hardCaps.textProviderAttempts,
      windowMs: 86_400_000,
      leaseMs: manifest.executableMatrix.textDeadlineMs + 5_000,
      consecutiveFailureThreshold: 1,
      failureRateMinimumAttempts: 1,
    });
    ModelExecutionGuard.global.configure(store.modelExecutionAdmission);
    const bootstrap: BootstrapConfig = {
      mode: "dev",
      mongo: { kind: "remote", uri: replSet.uri, dbName },
      paths: {
        dataRoot: runDirectory,
        logsDir: path.join(runDirectory, "logs"),
        workspaceDir: path.join(runDirectory, "workspace"),
      },
      httpsProxy: "",
      isolation: {
        realm: "sandbox",
        testRunId: manifest.runId,
        agendaCollection: "disabled",
        channelsEnabled: false,
        proactiveOutboundEnabled: false,
        modelMode: "real",
      },
    };
    await GlobalConfig.load(undefined, { bootstrap });
    GlobalConfig.applyRecord({
      id: "global",
      version: 1,
      defaultLlm: { ...manifest.model, apiKey: credential.apiKey },
      defaultEmbedding: { model: "disabled", baseUrl: "", apiKey: "" },
    });
    const budget = new MongoG2LifetimeBudget(
      client.db(dbName),
      manifest.runId,
      manifest.hardCaps as never,
    );
    await budget.initialize();
    const adapter = new IsolatedG2Adapter(
      budget,
      new LLMClient(GlobalConfig.defaultLlm, new RetryConfig(false)),
      manifest.executableMatrix.textDeadlineMs,
    );
    const cells = buildG2NormalMatrix();
    const targets =
      stage === "F1"
        ? [
            {
              ...cells[0],
              fixture: {
                ...cells[0].fixture,
                candidate: {
                  ...cells[0].fixture.candidate!,
                  naturalKey: `${manifest.runId}|fault|timeout|01`,
                },
              },
            },
          ]
        : cells.filter(
            (cell) =>
              cell.stage === stage &&
              !checkpoint.completedNormalSlots.includes(cell.slot),
          );
    for (const cell of targets) {
      const taskKeyHash = hashText(cell.taskNaturalKey);
      await claimG2Cell(runDirectory, taskKeyHash);
      const outcome = await adapter.execute(cell.fixture);
      if (stage !== "F1") {
        const blindHash = await commitG2BlindBCell(runDirectory, {
          schemaVersion: 1,
          runId: manifest.runId,
          slot: cell.slot,
          taskKeyHash,
          stage,
          qualification:
            outcome.status === "ok" && outcome.usage
              ? "qualified_for_blind_review"
              : "unqualified",
          text:
            outcome.status === "ok" && outcome.usage
              ? sanitizeBlindText(outcome.disclosure?.text)
              : null,
          ...(outcome.status === "ok" && outcome.usage
            ? {}
            : { failureReason: `${outcome.status}:${outcome.reason}` }),
        });
        checkpoint = await updateCheckpoint(runDirectory, checkpoint, {
          completedCellHashes: {
            ...(checkpoint.completedCellHashes ?? {}),
            [String(cell.slot)]: blindHash,
          },
        });
      }
      const evidence = {
        schemaVersion: 1,
        runId: manifest.runId,
        stage,
        slot: stage === "F1" ? null : cell.slot,
        taskKeyHash,
        status: outcome.status,
        reason: outcome.reason,
        error: outcome.error,
        providerAttempts: outcome.providerAttempts,
        latencyMs: outcome.latencyMs,
        usage: outcome.usage
          ? buildG2UsageEvidence({
              raw: {
                cachedTokens: outcome.usage.cachedInputTokens,
                promptTokens: outcome.usage.nonCachedInputTokens,
                thoughtTokens: outcome.usage.reasoningTokens,
                responseTokens: outcome.usage.visibleOutputTokens,
              },
              normalized: {
                input: outcome.usage.inputTokens,
                cachedInput: outcome.usage.cachedInputTokens,
                reasoning: outcome.usage.reasoningTokens,
                visibleOutput: outcome.usage.visibleOutputTokens,
                outputTotal: outcome.usage.outputTotalTokens,
                total: outcome.usage.totalTokens,
              },
              derivation: outcome.usage.derivation,
            })
          : undefined,
      };
      await appendNdjson(
        path.join(runDirectory, "attempt-ledger.ndjson"),
        evidence,
      );
      if (stage === "F1") {
        checkpoint = await updateCheckpoint(runDirectory, checkpoint, {
          state: "stopped",
          stopReason:
            outcome.status === "provider_error"
              ? "F1_result_unknown_requires_usage_or_billing_reconciliation"
              : "F1_did_not_reproduce_timeout",
        });
        return checkpoint;
      }
      if (outcome.status !== "ok" || !outcome.usage) {
        checkpoint = await updateCheckpoint(runDirectory, checkpoint, {
          state: "stopped",
          stopReason: `${stage}_${outcome.reason}`,
        });
        return checkpoint;
      }
      checkpoint = await updateCheckpoint(runDirectory, checkpoint, {
        usageProbeSettled: checkpoint.usageProbeSettled || stage === "C1",
        completedNormalSlots: [
          ...new Set([...checkpoint.completedNormalSlots, cell.slot]),
        ].sort((a, b) => a - b),
      });
    }
    const boundStages = manifest.executableMatrix.stages.filter(
      (candidate): candidate is G2Stage =>
        G2_STAGE_ORDER.includes(candidate as G2Stage),
    );
    const next = boundStages[boundStages.indexOf(stage) + 1];
    if (!next) await generateCompleteBlindArtifact(runDirectory, manifest);
    return updateCheckpoint(runDirectory, checkpoint, {
      state: next ? "paused" : "completed",
      stage: next ?? stage,
    });
  } catch (error) {
    await updateCheckpoint(runDirectory, checkpoint, {
      state: "stopped",
      stopReason: error instanceof Error ? error.name : "unknown_error",
    });
    throw error;
  } finally {
    await client.close();
    await replSet.stop();
  }
}
async function appendNdjson(file: string, value: unknown): Promise<void> {
  await fs.appendFile(file, `${JSON.stringify(value)}\n`, { mode: 0o600 });
}
function hashText(value: string): string {
  return hashCanonicalForRunner(value);
}
function hashCanonicalForRunner(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function sanitizeBlindText(value: string | undefined): string {
  if (!value?.trim())
    throw new Error("successful cell has no blind-review text");
  return value
    .replace(
      /(?:api[_-]?key|authorization|bearer|token|secret)\s*[:=]\s*\S+/giu,
      "[redacted]",
    )
    .replace(/\b[A-Fa-f0-9]{32,}\b/gu, "[redacted-id]")
    .trim();
}
