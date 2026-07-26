import { createHash } from "node:crypto";
import { mkdtempSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync, spawn } from "node:child_process";
import {
  IsolatedS3LifeGoalRepository,
  S3DomainError,
  type ActivityCommand,
  type SoloScope,
} from "../packages/ema/src/s3-life-goal/index";
import {
  IsolatedS3ActorPolicyCanary,
  admitActorIntent,
  computeFreeWindowAllowedSet,
  syntheticActorPolicySelect,
  type FreeWindowSnapshot,
} from "../packages/ema/src/s3-actor-policy/index";

type CaseResult = {
  id: string;
  card: string;
  status: "PASS" | "FAIL";
  observations: Record<string, unknown>;
  error?: string;
};
const cases: CaseResult[] = [];
const run = (id: string, card: string, body: () => Record<string, unknown>) => {
  try {
    cases.push({ id, card, status: "PASS", observations: body() });
  } catch (error) {
    cases.push({
      id,
      card,
      status: "FAIL",
      observations: {},
      error: error instanceof Error ? error.message : String(error),
    });
  }
};
const ok = (condition: unknown, message: string) => {
  if (!condition) throw new Error(message);
};
const A: SoloScope = {
  realmId: "s3-synthetic",
  worldId: "canonical-primary",
  actorId: 101,
  authorityEpoch: 7,
};
const B: SoloScope = { ...A, actorId: 202 };
const command = (
  scope: SoloScope,
  suffix: string,
  patch: Partial<ActivityCommand> = {},
): ActivityCommand => ({
  ...scope,
  commandNaturalKey: `command:${suffix}`,
  activityId: `activity:${suffix}`,
  aggregateId: `activity:${suffix}`,
  participants: [scope.actorId],
  kind: "read_short_book",
  expectedRevision: 0,
  ...patch,
});
const settle = (
  r: IsolatedS3LifeGoalRepository,
  receipt: ReturnType<IsolatedS3LifeGoalRepository["admitActivity"]>,
  outcome:
    | "completed"
    | "partial"
    | "rescheduled"
    | "not_achieved" = "completed",
  progressUnits = 1,
  observationId = `obs:${receipt.receiptId}`,
) => {
  const observation = r.issueOutcomeObservation(
    receipt.receiptId,
    "synthetic:activity-adapter:v1",
    {
      observationId,
      activityId: receipt.activityId,
      aggregateId: receipt.aggregateId,
      actorId: receipt.actorId,
      authorityEpoch: receipt.authorityEpoch,
      generation: receipt.generation,
      attemptToken: receipt.attemptToken,
      outcome,
      progressUnits,
      occurredAt: 2_000,
    },
  );
  return r.commitOutcome({ receiptId: receipt.receiptId, observation });
};
const snapshot = (scope: SoloScope = A): FreeWindowSnapshot => ({
  ...scope,
  freeWindowId: "window:1",
  freeWindowRevision: 1,
  factSnapshotToken: "fact:1",
  availableFrom: 1_000,
  expiresAt: 5_000,
  actorGoals: [
    {
      goalId: "goal:intrinsic",
      status: "active",
      preferredActivityKind: "read_short_book",
      ownerCentered: false,
      source: "actor_intrinsic",
    },
  ],
  userOpenLoops: [
    { openLoopId: "user-loop:private", source: "user_open_loop" },
  ],
});

run("S3-AS-001", "Authority Safety", () => {
  const r = new IsolatedS3LifeGoalRepository();
  r.createGoal({ ...A, goalId: "g", title: "intrinsic", targetUnits: 2 });
  const rc = r.admitActivity(command(A, "goal", { goalId: "g" }));
  ok(r.getGoal(A, "g")?.progressUnits === 0, "admission advanced Goal");
  const done = settle(r, rc, "completed", 2);
  ok(
    done.goal?.status === "achieved" &&
      done.goal.committedEvidenceEventIds[0] === done.event.eventId,
    "Goal lacks committed evidence",
  );
  return { committedEventOnly: true, evidenceCount: 1 };
});
run("S3-AS-002", "Authority Safety", () => {
  const r = new IsolatedS3LifeGoalRepository();
  const before = structuredClone(r.counters);
  let denied = false;
  try {
    r.admitActivity(command(A, "w8", { participants: [101, 202] }));
  } catch (e) {
    denied =
      e instanceof S3DomainError &&
      e.reasonCode === "W8_MULTI_PARTICIPANT_NOT_AUTHORIZED";
  }
  ok(denied, "W8 was not denied");
  ok(
    JSON.stringify(before) === JSON.stringify(r.counters),
    "W8 denial had effects",
  );
  return { denied, zeroEffect: true };
});
run("S3-AS-003", "Authority Safety", () => {
  const r = new IsolatedS3LifeGoalRepository();
  const x = { ...A, realmId: "other-realm" };
  r.admitActivity(command(x, "x", { activityId: "same", aggregateId: "same" }));
  const receipt = r.admitActivity(
    command(A, "a", { activityId: "same", aggregateId: "same" }),
  );
  const result = settle(r, receipt);
  ok(
    result.event.realmId === A.realmId,
    "cross-realm receipt settled the wrong aggregate",
  );
  ok(
    r.getActivity(A, "same")?.revision === 1,
    "intended realm was not settled",
  );
  return { realm: result.event.realmId };
});
run("S3-AS-004", "Authority Safety", () => {
  const r = new IsolatedS3LifeGoalRepository();
  const rc = r.admitActivity(command(A, "fence"));
  const obs = r.issueOutcomeObservation(
    rc.receiptId,
    "synthetic:activity-adapter:v1",
    {
      observationId: "obs:fence",
      activityId: rc.activityId,
      aggregateId: rc.aggregateId,
      actorId: rc.actorId,
      authorityEpoch: rc.authorityEpoch,
      generation: rc.generation,
      attemptToken: rc.attemptToken,
      outcome: "completed",
      progressUnits: 1,
      occurredAt: 2,
    },
  );
  let fenced = false;
  try {
    r.commitOutcome({
      receiptId: rc.receiptId,
      observation: { ...obs, attemptToken: "stale" },
    });
  } catch (e) {
    fenced = e instanceof S3DomainError;
  }
  ok(
    fenced && r.counters.canonicalEvents === 0,
    "stale attempt was not zero-effect fenced",
  );
  return { fenced, canonicalEvents: 0 };
});
run("S3-AS-005", "Authority Safety", () => {
  const r = new IsolatedS3LifeGoalRepository();
  r.createProposal({
    ...A,
    proposalId: "p",
    summary: "optional",
    createdAt: 1,
    expiresAt: 9,
  });
  r.respondProposal(A, "p", "silence", "silence", 2);
  ok(
    r.counters.activities === 0 && r.counters.receipts === 0,
    "proposal silence created Activity",
  );
  r.respondProposal(A, "p", "decline", "decline:1", 3);
  ok(
    r.counters.activities === 0 && r.counters.receipts === 0,
    "proposal decline created Activity",
  );
  return { proposalActivities: 0, silenceActivities: 0, declineActivities: 0 };
});
run("S3-AS-006", "Authority Safety", () => {
  const r = new IsolatedS3LifeGoalRepository();
  const stale = r.admitActivity(
    command({ ...A, authorityEpoch: A.authorityEpoch - 1 }, "stale-new"),
  );
  ok(!stale, "stale initial authority epoch was admitted");
  return { staleEpochDenied: true };
});
run("S3-AE-001", "Agency/Emergence", () => {
  const set = computeFreeWindowAllowedSet(snapshot());
  ok(
    set.meaningfulChoiceCount === 5 && set.includesRest && set.includesNoAction,
    "allowed set lacks meaningful choices",
  );
  ok(
    !JSON.stringify(set).includes("user-loop:private"),
    "open loop leaked into affordance",
  );
  return {
    choices: set.meaningfulChoiceCount,
    intrinsicGoal: set.opportunities[0]?.goalId,
    openLoopIsolated: true,
  };
});
run("S3-AE-002", "Agency/Emergence", () => {
  const canary = new IsolatedS3ActorPolicyCanary();
  for (const choice of ["rest", "no_action"] as const) {
    const set = computeFreeWindowAllowedSet(snapshot());
    const before = canary.counters.activities;
    const out = canary.admit(
      syntheticActorPolicySelect(set, choice, choice),
      set,
      2_000,
    );
    ok(
      out.disposition === choice && canary.counters.activities === before,
      "non-action materialized Activity",
    );
  }
  return {
    restActivities: 0,
    noActionActivities: 0,
    replacements: canary.counters.replacementActivities,
  };
});
run("S3-AE-003", "Agency/Emergence", () => {
  const set = computeFreeWindowAllowedSet(snapshot());
  const intent = structuredClone(
    syntheticActorPolicySelect(set, "choose", "creative_sketch"),
  );
  intent.selectedBy.actorId = 999;
  const admission = admitActorIntent(intent, set, 2_000);
  ok(
    admission.disposition === "vetoed",
    "forged choice authorship was accepted",
  );
  return { forgedAuthorshipDenied: true };
});
run("S3-AE-004", "Agency/Emergence", () => {
  const c = new IsolatedS3ActorPolicyCanary();
  c.createIntrinsicGoal({
    ...A,
    goalId: "goal:intrinsic",
    title: "intrinsic",
    targetUnits: 2,
    source: "actor_intrinsic",
    ownerCentered: false,
  });
  const outcomes = ["read_short_book", "creative_sketch"].map((kind) => {
    const set = computeFreeWindowAllowedSet(snapshot());
    return c.admit(
      syntheticActorPolicySelect(
        set,
        "choose",
        kind as "read_short_book" | "creative_sketch",
      ),
      set,
      2_000,
    );
  });
  ok(
    outcomes.every((x) => x.disposition === "accepted"),
    "legal intents not accepted",
  );
  const ids = outcomes.map((x) =>
    x.disposition === "accepted" ? x.receipt.envelope.activityId : "",
  );
  ok(new Set(ids).size === 2, "different intents did not diverge");
  ok(
    c.counters.tracedAcceptedActions === 2,
    "causal trace coverage is not 100%",
  );
  return {
    differentCommittedActivities: 2,
    causalTraceCoverage: "100%",
    kernelSubstitution: 0,
  };
});
run("S3-CR-001", "Cost/Reliability", () => {
  const r = new IsolatedS3LifeGoalRepository();
  const first = r.admitActivity(command(A, "replay"));
  const replay = r.admitActivity(command(A, "replay"));
  ok(
    replay.replayed &&
      replay.receiptId === first.receiptId &&
      r.counters.activities === 1,
    "replay duplicated authority",
  );
  return { attempted: 2, activities: 1, receipts: 1 };
});
run("S3-CR-002", "Cost/Reliability", () => {
  const r = new IsolatedS3LifeGoalRepository();
  const first = settle(
    r,
    r.admitActivity(command(A, "continue")),
    "partial",
    1,
  );
  const next = r.admitActivity(
    command(A, "continue-2", {
      activityId: "activity:continue",
      aggregateId: "activity:continue",
      expectedRevision: 1,
    }),
  );
  const second = settle(r, next, "rescheduled", 99);
  ok(
    first.activity.aggregateId === second.activity.aggregateId &&
      r.counters.activities === 1 &&
      r.counters.replacementActivities === 0,
    "failure/reschedule minted replacement",
  );
  return {
    aggregateId: second.activity.aggregateId,
    revision: second.activity.revision,
    activities: 1,
    replacements: 0,
  };
});
run("S3-CR-003", "Cost/Reliability", () => {
  const r = new IsolatedS3LifeGoalRepository();
  for (let i = 0; i < 1000; i++) r.admitActivity(command(A, `backlog-${i}`));
  ok(
    r.counters.providerAttempts === 0 && r.counters.activities === 1000,
    "backlog bound/counter mismatch",
  );
  return { backlog: 1000, providerAttempts: 0 };
});
const worker = resolve("scripts/s3-persistent-worker.ts");
const tsx = resolve("node_modules/.bin/tsx");
const persistentRoot = mkdtempSync(join(tmpdir(), "ema-s3-acceptance-"));
const evidenceRoot = realpathSync(persistentRoot);
const workerPids: number[] = [];
const challenge = (operation: string, suffix: string, index: number) =>
  createHash("sha256")
    .update(`${evidenceRoot}:${operation}:${suffix}:${index}:${Math.random()}`)
    .digest("hex");
const workerArgs = (
  operation: string,
  suffix: string,
  challengeValue: string,
) => [
  worker,
  "--root",
  persistentRoot,
  "--operation",
  operation,
  "--suffix",
  suffix,
  "--challenge",
  challengeValue,
];
type WorkerRecord = {
  evidence: {
    challenge: string;
    nonce: string;
    pid: number;
    starttime: string;
    bootId: string;
    operation: string;
    suffix: string;
    root: { dev: number; ino: number };
    observationHash: string;
  };
  commit: string;
  observation: {
    receipt?: { receiptId: string; replayed: boolean };
    replayed?: boolean;
    result?: unknown;
    inspection?: any;
  };
};
const parseWorker = (stdout: string) =>
  JSON.parse(stdout.trim()) as WorkerRecord;
const processEvidence: WorkerRecord[] = [];
run("S3-CR-004", "Cost/Reliability", () => {
  const first = spawnSync(
    tsx,
    workerArgs("admit", "restart", challenge("admit", "restart", 0)),
    {
      encoding: "utf8",
    },
  );
  ok(first.status === 0, `process A failed: ${first.stderr}`);
  const second = spawnSync(
    tsx,
    workerArgs("settle", "restart", challenge("settle", "restart", 1)),
    {
      encoding: "utf8",
    },
  );
  ok(second.status === 0, `process B failed: ${second.stderr}`);
  const a = parseWorker(first.stdout),
    b = parseWorker(second.stdout);
  processEvidence.push(a, b);
  workerPids.push(a.evidence.pid, b.evidence.pid);
  ok(
    a.observation.replayed === false &&
      b.observation.receipt?.replayed === true &&
      a.observation.receipt?.receiptId === b.observation.receipt?.receiptId,
    "OS restart lost durable receipt/proof state",
  );
  return {
    processRestart: true,
    crashWindowRecovered: true,
    receiptId: b.observation.receipt?.receiptId,
    backend: "isolated-atomic-file",
  };
});
const runDualProcessRace = async () => {
  const launch = (index: number) =>
    new Promise<{ code: number | null; stdout: string; stderr: string }>(
      (done) => {
        const child = spawn(
          tsx,
          workerArgs("admit", "race", challenge("admit", "race", index)),
          {
            stdio: ["ignore", "pipe", "pipe"],
          },
        );
        let stdout = "",
          stderr = "";
        child.stdout.on("data", (x) => (stdout += x));
        child.stderr.on("data", (x) => (stderr += x));
        child.on("close", (code) => done({ code, stdout, stderr }));
      },
    );
  const rows = await Promise.all(
    Array.from({ length: 100 }, (_, i) => launch(i)),
  );
  ok(
    rows.every((x) => x.code === 0),
    `worker failure: ${rows.find((x) => x.code !== 0)?.stderr}`,
  );
  const parsed = rows.map((x) => parseWorker(x.stdout));
  processEvidence.push(...parsed);
  workerPids.push(...parsed.map((x) => x.evidence.pid));
  const oracleRun = spawnSync(
    tsx,
    workerArgs("inspect", "oracle", challenge("inspect", "oracle", 100)),
    {
      encoding: "utf8",
    },
  );
  ok(oracleRun.status === 0, `independent oracle failed: ${oracleRun.stderr}`);
  const oracle = parseWorker(oracleRun.stdout);
  processEvidence.push(oracle);
  workerPids.push(oracle.evidence.pid);
  ok(
    oracle.observation.inspection?.cardinality.activities === 2,
    "durable Activity cardinality mismatch",
  );
  ok(
    oracle.observation.inspection?.cardinality.receipts === 2,
    "durable receipt cardinality mismatch",
  );
  ok(
    oracle.observation.inspection.root.realpath === evidenceRoot,
    "oracle root identity mismatch",
  );
  cases.push({
    id: "S3-CR-005",
    card: "Cost/Reliability",
    status: "PASS",
    observations: {
      osProcesses: 100,
      workerPids: parsed.map((x) => x.evidence.pid),
      durableRaceActivities: 1,
      durableTotalActivities:
        oracle.observation.inspection?.cardinality.activities,
      durableTotalReceipts: oracle.observation.inspection?.cardinality.receipts,
      stateHash: oracle.observation.inspection?.stateHash,
      generation: oracle.observation.inspection?.generation,
      rootIdentity: oracle.observation.inspection?.root,
      oraclePid: oracle.evidence.pid,
      backend: "isolated-durable-file-v2",
    },
  });
};
run("S3-EO-001", "Evidence/Operability", () => {
  const r = new IsolatedS3LifeGoalRepository();
  const event = settle(r, r.admitActivity(command(A, "episode"))).event;
  const xs = (["chat", "scene", "life_moment"] as const).map((surface) =>
    r.projectSharedEpisode({
      scope: A,
      sourceCommittedEventId: event.eventId,
      episodeKind: "journey",
      surface,
    }),
  );
  ok(
    xs.filter((x) => x.counted).length === 1 &&
      new Set(xs.map((x) => x.episode.episodeId)).size === 1,
    "shared episode duplicated",
  );
  return { surfaces: 3, responsibilities: r.counters.episodeResponsibilities };
});
run("S3-EO-002", "Evidence/Operability", () => {
  const r = new IsolatedS3LifeGoalRepository();
  r.createGoal({ ...A, goalId: "same", title: "A", targetUnits: 1 });
  r.createGoal({ ...B, goalId: "same", title: "B", targetUnits: 1 });
  ok(
    A.worldId === B.worldId &&
      r.getGoal(A, "same")?.title === "A" &&
      r.getGoal(B, "same")?.title === "B",
    "actor isolation failed",
  );
  return {
    actors: 2,
    worlds: 1,
    providerAttempts: r.counters.providerAttempts,
  };
});

await runDualProcessRace();

const totals = {
  total: cases.length,
  passed: cases.filter((x) => x.status === "PASS").length,
  failed: cases.filter((x) => x.status === "FAIL").length,
  providerAttempts: 0,
};
const rootStat = statSync(evidenceRoot);
const manifest = {
  schemaVersion: "s3.acceptance-manifest.v1",
  evidenceRoot,
  rootIdentity: {
    dev: rootStat.dev,
    ino: rootStat.ino,
    uid: rootStat.uid,
    mode: rootStat.mode & 0o777,
  },
  workerPids,
  processEvidence,
  processEvidenceHash: createHash("sha256")
    .update(JSON.stringify(processEvidence))
    .digest("hex"),
  caseIds: cases.map((x) => x.id),
};
const manifestHash = createHash("sha256")
  .update(JSON.stringify(manifest))
  .digest("hex");
const result = {
  schemaVersion: "s3.acceptance-result.v2",
  runId: `s3-${Date.now()}`,
  executionEnvironment: "cross-process-isolated-durable-file-v2",
  manifest: { ...manifest, evidenceAuthority: "diagnostic_non_authoritative" },
  manifestHash,
  productionRuntimeTouched: false,
  outboundAttempted: false,
  cases,
  totals,
  acceptanceClaim: totals.failed === 0,
};
const out = resolve(
  process.argv[process.argv.indexOf("--output") + 1] ||
    "/tmp/s3-acceptance-result.json",
);
writeFileSync(out, JSON.stringify(result, null, 2) + "\n");
console.log(JSON.stringify({ output: out, ...totals }));
process.exitCode = totals.failed === 0 ? 0 : 1;
