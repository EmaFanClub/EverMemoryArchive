#!/usr/bin/env node
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, realpath, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const caps = Object.freeze({
  review: {
    text: 2,
    embedding: 2,
    input: 64_000,
    output: 8_000,
    retrieval: 16_000,
    context: 64,
  },
  proactive: {
    text: 2,
    embedding: 0,
    input: 32_000,
    output: 4_000,
    retrieval: 8_000,
    context: 48,
  },
  focusWake: {
    text: 6,
    embedding: 4,
    input: 64_000,
    output: 8_000,
    retrieval: 16_000,
    context: 192,
  },
  reconciliation: {
    text: 0,
    embedding: 0,
    input: 0,
    output: 0,
    retrieval: 0,
    context: 0,
  },
});
const dimensions = [
  "text",
  "embedding",
  "input",
  "output",
  "retrieval",
  "context",
];
const zero = () => Object.fromEntries(dimensions.map((key) => [key, 0]));
const add = (left, right) =>
  Object.fromEntries(dimensions.map((key) => [key, left[key] + right[key]]));

function stableKey({ actor, ordinal, type }) {
  return `realm:sandbox|world:primary|actor:${actor}|type:${type}|source:fixture-${ordinal}`;
}

function createTaskState(authority) {
  return {
    authority: { ...authority },
    operational: {
      utcBudgetDate: "2026-07-25",
      sleeping: false,
      wakeCycle: 1,
      offlineDays: 0,
      processEpoch: 1,
      owner: "worker-before-restart",
      projectionRevision: 1,
      activitySequence: 0,
      cloneRequest: false,
      deferCount: 0,
      scheduledAt: "2026-07-25T09:00:00Z",
    },
  };
}

function applyLifecycleTransition(taskState, operation, changes) {
  const next = structuredClone(taskState);
  Object.assign(next.operational, changes);
  if (operation === "sleep-wake") next.operational.sleeping = false;
  assert.deepEqual(next.authority, taskState.authority);
  return next;
}

function resolveTaskKey(taskState) {
  return stableKey(taskState.authority);
}

function openLedgerDatabase(databasePath) {
  const db = new DatabaseSync(databasePath);
  db.exec("PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;");
  db.exec(`
    CREATE TABLE IF NOT EXISTS ledgers (
      task_key TEXT PRIMARY KEY,
      task_type TEXT NOT NULL,
      text_used INTEGER NOT NULL DEFAULT 0,
      embedding_used INTEGER NOT NULL DEFAULT 0,
      input_used INTEGER NOT NULL DEFAULT 0,
      output_used INTEGER NOT NULL DEFAULT 0,
      retrieval_used INTEGER NOT NULL DEFAULT 0,
      context_used INTEGER NOT NULL DEFAULT 0,
      terminal TEXT
    );
    CREATE TABLE IF NOT EXISTS attempt_receipts (
      task_key TEXT NOT NULL,
      attempt_id TEXT NOT NULL,
      owner TEXT NOT NULL,
      fence INTEGER NOT NULL,
      lease_until INTEGER NOT NULL,
      status TEXT NOT NULL,
      PRIMARY KEY (task_key, attempt_id)
    );
  `);
  return db;
}

function rowToLedger(row) {
  return {
    key: row.task_key,
    type: row.task_type,
    used: Object.fromEntries(
      dimensions.map((dimension) => [dimension, row[`${dimension}_used`]]),
    ),
    terminal: row.terminal,
  };
}

function readLedger(db, key) {
  const row = db.prepare("SELECT * FROM ledgers WHERE task_key = ?").get(key);
  return row ? rowToLedger(row) : null;
}

function admit(db, { key, type, attemptId, requested, owner, leaseUntil }) {
  assert.deepEqual(Object.keys(requested).sort(), [...dimensions].sort());
  db.exec("BEGIN IMMEDIATE");
  try {
    const receipt = db
      .prepare(
        "SELECT owner, fence, status FROM attempt_receipts WHERE task_key = ? AND attempt_id = ?",
      )
      .get(key, attemptId);
    if (receipt) {
      db.exec("COMMIT");
      return { won: false, reason: "duplicate_attempt", receipt };
    }

    db.prepare(
      "INSERT OR IGNORE INTO ledgers (task_key, task_type) VALUES (?, ?)",
    ).run(key, type);
    const before = readLedger(db, key);
    assert.equal(before.type, type, "stable natural key changed task type");
    if (before.terminal) {
      db.exec("COMMIT");
      return { won: false, reason: "terminal" };
    }

    for (const dimension of dimensions) {
      assert.ok(
        Number.isSafeInteger(requested[dimension]) && requested[dimension] >= 0,
        `invalid ${dimension} debit`,
      );
    }
    const next = add(before.used, requested);
    if (
      dimensions.some((dimension) => next[dimension] > caps[type][dimension])
    ) {
      db.prepare("UPDATE ledgers SET terminal = ? WHERE task_key = ?").run(
        "needs_attention",
        key,
      );
      db.exec("COMMIT");
      return { won: false, reason: "cap_exceeded" };
    }

    const terminal = dimensions.some(
      (dimension) => next[dimension] === caps[type][dimension],
    )
      ? type === "reconciliation"
        ? "deterministic_fallback"
        : "needs_attention"
      : null;
    const fence = Number(
      db
        .prepare(
          "SELECT COALESCE(MAX(fence), 0) + 1 AS fence FROM attempt_receipts",
        )
        .get().fence,
    );
    db.prepare(
      `UPDATE ledgers SET
        text_used = ?, embedding_used = ?, input_used = ?, output_used = ?,
        retrieval_used = ?, context_used = ?, terminal = ?
       WHERE task_key = ?`,
    ).run(
      next.text,
      next.embedding,
      next.input,
      next.output,
      next.retrieval,
      next.context,
      terminal,
      key,
    );
    db.prepare(
      `INSERT INTO attempt_receipts
       (task_key, attempt_id, owner, fence, lease_until, status)
       VALUES (?, ?, ?, ?, ?, 'admitted')`,
    ).run(key, attemptId, owner, fence, leaseUntil);
    db.exec("COMMIT");
    return { won: true, fence, terminal };
  } catch (error) {
    try {
      db.exec("ROLLBACK");
    } catch {
      // The original error is more useful if SQLite already rolled back.
    }
    throw error;
  }
}

function finalizeTimeout(db, { key, attemptId, owner, fence }) {
  const result = db
    .prepare(
      `UPDATE attempt_receipts SET status = 'timeout'
       WHERE task_key = ? AND attempt_id = ? AND owner = ? AND fence = ?`,
    )
    .run(key, attemptId, owner, fence);
  return Number(result.changes) === 1;
}

async function runCompetitionWorker() {
  const [, databasePath, key, owner, delayText, leaseText] =
    process.argv.slice(2);
  const delay = Number(delayText);
  const leaseMs = Number(leaseText);
  await new Promise((resolve) => setTimeout(resolve, delay));
  const db = openLedgerDatabase(databasePath);
  const admitted = admit(db, {
    key,
    type: "focusWake",
    attemptId: "long-request-attempt",
    requested: {
      text: 1,
      embedding: 1,
      input: 8_000,
      output: 1_000,
      retrieval: 2_000,
      context: 16,
    },
    owner,
    leaseUntil: Date.now() + leaseMs,
  });
  if (admitted.won) {
    // Deliberately cross the lease boundary: the unique receipt remains the
    // admission authority, so expiry cannot mint another debit or winner.
    await new Promise((resolve) => setTimeout(resolve, leaseMs * 3));
    assert.equal(
      finalizeTimeout(db, {
        key,
        attemptId: "long-request-attempt",
        owner,
        fence: admitted.fence,
      }),
      true,
    );
  }
  db.close();
  process.stdout.write(`${JSON.stringify({ owner, ...admitted })}\n`);
}

if (process.argv[2] === "--competition-worker") {
  await runCompetitionWorker();
  process.exit(0);
}

const workspace = await realpath(process.cwd());
const protectedRoot = await realpath(path.join(workspace, ".ema_dev/runtime"));
const runId = `s0-bounds-${new Date().toISOString().replace(/\D/g, "").slice(0, 14)}-${process.pid}`;
const runRoot = path.join(workspace, ".ema_sandbox/runs", runId);
await mkdir(runRoot, { recursive: false });
const isolatedRoot = await realpath(runRoot);
const inside = (child, parent) =>
  child === parent || child.startsWith(`${parent}${path.sep}`);
assert.equal(inside(isolatedRoot, protectedRoot), false);
assert.equal(inside(protectedRoot, isolatedRoot), false);

const provider = { attempts: 0 };
const channel = { attempts: 0 };
const databasePath = path.join(isolatedRoot, "ledger.sqlite");
const scenarioDb = openLedgerDatabase(databasePath);

// Failure modes are separate fenced attempts on one lifetime ledger. No real
// provider/channel is imported or called by this verifier.
const failureKey = stableKey({
  actor: 1,
  ordinal: "failures",
  type: "focusWake",
});
const failureAttempts = [
  [
    "timeout",
    {
      text: 1,
      embedding: 0,
      input: 10_000,
      output: 500,
      retrieval: 2_000,
      context: 16,
    },
  ],
  [
    "provider-retry",
    {
      text: 1,
      embedding: 0,
      input: 10_000,
      output: 500,
      retrieval: 2_000,
      context: 16,
    },
  ],
  [
    "schema-invalid",
    {
      text: 1,
      embedding: 0,
      input: 10_000,
      output: 1_000,
      retrieval: 2_000,
      context: 32,
    },
  ],
  [
    "tool-follow-up",
    {
      text: 1,
      embedding: 0,
      input: 10_000,
      output: 1_000,
      retrieval: 4_000,
      context: 32,
    },
  ],
  [
    "evaluator",
    {
      text: 1,
      embedding: 0,
      input: 10_000,
      output: 2_000,
      retrieval: 3_000,
      context: 48,
    },
  ],
  [
    "rewrite",
    {
      text: 1,
      embedding: 4,
      input: 14_000,
      output: 3_000,
      retrieval: 3_000,
      context: 48,
    },
  ],
];
let expectedFailureUsage = zero();
for (const [attemptId, requested] of failureAttempts) {
  const result = admit(scenarioDb, {
    key: failureKey,
    type: "focusWake",
    attemptId,
    requested,
    owner: "failure-worker",
    leaseUntil: 1_800_000_000_000,
  });
  assert.equal(result.won, true, `${attemptId} was not debited`);
  expectedFailureUsage = add(expectedFailureUsage, requested);
  assert.deepEqual(
    readLedger(scenarioDb, failureKey).used,
    expectedFailureUsage,
  );
}
assert.deepEqual(expectedFailureUsage, caps.focusWake);
const exhaustedFailureLedger = structuredClone(
  readLedger(scenarioDb, failureKey),
);
assert.equal(exhaustedFailureLedger.terminal, "needs_attention");
assert.equal(
  admit(scenarioDb, {
    key: failureKey,
    type: "focusWake",
    attemptId: "retry-after-terminal",
    requested: zero(),
    owner: "failure-worker",
    leaseUntil: 1_800_000_000_000,
  }).won,
  false,
);
assert.deepEqual(readLedger(scenarioDb, failureKey), exhaustedFailureLedger);

// Every lifecycle mutation resolves from authority identity, not operational
// date, wake cycle, projection revision, activity sequence, or worker owner.
const lifecycleIdentity = { actor: 1, ordinal: "lifecycle", type: "review" };
let lifecycleTaskState = createTaskState(lifecycleIdentity);
const lifecycleKey = resolveTaskKey(lifecycleTaskState);
const lifecycleDebit = {
  text: 1,
  embedding: 1,
  input: 8_000,
  output: 1_000,
  retrieval: 2_000,
  context: 16,
};
assert.equal(
  admit(scenarioDb, {
    key: lifecycleKey,
    type: "review",
    attemptId: "authority-attempt-1",
    requested: lifecycleDebit,
    owner: "worker-before-restart",
    leaseUntil: 1_800_000_000_000,
  }).won,
  true,
);
const lifecycleBefore = structuredClone(readLedger(scenarioDb, lifecycleKey));
const lifecycleTransitions = [
  ["midnight-rollover", { utcBudgetDate: "next-day" }],
  ["sleep-wake", { wakeCycle: 2 }],
  ["long-offline", { offlineDays: 90 }],
  ["restart-1", { processEpoch: 2 }],
  ["restart-2", { processEpoch: 3 }],
  ["worker-takeover", { owner: "worker-after-restart" }],
  ["projection-replay", { projectionRevision: 99 }],
  ["activity-increment", { activitySequence: 2_691 }],
  ["clone", { cloneRequest: true }],
  ["defer", { deferCount: 8 }],
  ["reschedule", { scheduledAt: "next-day" }],
];
for (const [operation, operationalMetadata] of lifecycleTransitions) {
  lifecycleTaskState = applyLifecycleTransition(
    lifecycleTaskState,
    operation,
    operationalMetadata,
  );
  const resolvedKey = resolveTaskKey(lifecycleTaskState);
  assert.equal(resolvedKey, lifecycleKey, `${operation} changed natural key`);
  const replay = admit(scenarioDb, {
    key: resolvedKey,
    type: "review",
    attemptId: "authority-attempt-1",
    requested: lifecycleDebit,
    owner: `replay:${operation}`,
    leaseUntil: 1_900_000_000_000,
  });
  assert.equal(replay.won, false, `${operation} duplicated its debit`);
  assert.equal(replay.reason, "duplicate_attempt");
  assert.deepEqual(readLedger(scenarioDb, lifecycleKey), lifecycleBefore);
}

const reconciliationKey = stableKey({
  actor: 1,
  ordinal: "reconciliation",
  type: "reconciliation",
});
const reconciliation = admit(scenarioDb, {
  key: reconciliationKey,
  type: "reconciliation",
  attemptId: "projection-reconciliation",
  requested: zero(),
  owner: "reconciler",
  leaseUntil: 1_800_000_000_000,
});
assert.equal(reconciliation.won, true);
assert.deepEqual(readLedger(scenarioDb, reconciliationKey).used, zero());
assert.equal(provider.attempts, 0);
assert.equal(channel.attempts, 0);
scenarioDb.close();

function spawnWorker(owner, delay) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [
        fileURLToPath(import.meta.url),
        "--competition-worker",
        databasePath,
        stableKey({ actor: 2, ordinal: "competition", type: "focusWake" }),
        owner,
        String(delay),
        "50",
      ],
      { cwd: workspace, stdio: ["ignore", "pipe", "pipe"] },
    );
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) {
        reject(
          new Error(`competition worker ${owner} exited ${code}: ${stderr}`),
        );
        return;
      }
      resolve(JSON.parse(stdout.trim()));
    });
  });
}

const competitionResults = await Promise.all([
  spawnWorker("instance-a", 0),
  spawnWorker("instance-b", 0),
]);
assert.equal(competitionResults.filter((result) => result.won).length, 1);
assert.equal(
  competitionResults.filter((result) => !result.won)[0].reason,
  "duplicate_attempt",
);
const competitionDb = openLedgerDatabase(databasePath);
const competitionKey = stableKey({
  actor: 2,
  ordinal: "competition",
  type: "focusWake",
});
const postTimeoutTakeover = admit(competitionDb, {
  key: competitionKey,
  type: "focusWake",
  attemptId: "long-request-attempt",
  requested: {
    text: 1,
    embedding: 1,
    input: 8_000,
    output: 1_000,
    retrieval: 2_000,
    context: 16,
  },
  owner: "instance-after-timeout",
  leaseUntil: Date.now() + 50,
});
assert.equal(postTimeoutTakeover.won, false);
assert.equal(postTimeoutTakeover.reason, "duplicate_attempt");
const competitionLedger = readLedger(competitionDb, competitionKey);
assert.deepEqual(competitionLedger.used, {
  text: 1,
  embedding: 1,
  input: 8_000,
  output: 1_000,
  retrieval: 2_000,
  context: 16,
});
const competitionReceipts = Number(
  competitionDb
    .prepare(
      "SELECT COUNT(*) AS count FROM attempt_receipts WHERE task_key = ?",
    )
    .get(competitionKey).count,
);
assert.equal(competitionReceipts, 1);
assert.equal(
  competitionDb
    .prepare("SELECT status FROM attempt_receipts WHERE task_key = ?")
    .get(competitionKey).status,
  "timeout",
);
competitionDb.close();

// Preserve the full requested capacity matrix while replaying every lifecycle
// transition against terminal ledgers in a deterministic in-memory model.
const matrixLedgers = new Map();
function matrixConsume(key, type, requested) {
  if (!matrixLedgers.has(key))
    matrixLedgers.set(key, { key, type, used: zero(), terminal: null });
  const ledger = matrixLedgers.get(key);
  assert.equal(ledger.type, type);
  if (ledger.terminal) return ledger;
  const next = add(ledger.used, requested);
  assert.ok(
    dimensions.every((dimension) => next[dimension] <= caps[type][dimension]),
  );
  ledger.used = next;
  if (dimensions.some((dimension) => next[dimension] === caps[type][dimension]))
    ledger.terminal = "needs_attention";
  return ledger;
}

const matrix = [];
for (const actors of [1, 3, 10, 100]) {
  for (const backlog of [100, 1000]) {
    matrixLedgers.clear();
    const keys = [];
    for (let ordinal = 0; ordinal < backlog; ordinal++) {
      const actor = (ordinal % actors) + 1;
      const type = ["review", "proactive", "focusWake"][ordinal % 3];
      const identity = { actor, ordinal, type };
      const taskState = createTaskState(identity);
      const key = resolveTaskKey(taskState);
      keys.push({ taskState, key, type });
      matrixConsume(key, type, caps[type]);
    }
    const before = JSON.stringify([...matrixLedgers.values()]);
    for (const [operation, operationalMetadata] of lifecycleTransitions) {
      for (const task of keys) {
        task.taskState = applyLifecycleTransition(
          task.taskState,
          operation,
          operationalMetadata,
        );
        const resolvedKey = resolveTaskKey(task.taskState);
        assert.equal(resolvedKey, task.key, `${operation} changed matrix key`);
        matrixConsume(resolvedKey, task.type, caps[task.type]);
      }
    }
    assert.equal(JSON.stringify([...matrixLedgers.values()]), before);
    for (const ledger of matrixLedgers.values()) {
      for (const dimension of dimensions)
        assert.ok(ledger.used[dimension] <= caps[ledger.type][dimension]);
    }
    assert.equal(provider.attempts, 0);
    assert.equal(channel.attempts, 0);
    matrix.push({
      actors,
      backlog,
      stableTaskKeys: backlog,
      lifecycleScenarios: lifecycleTransitions.length,
      reconciliationProviderAttempts: 0,
      reconciliationChannelAttempts: 0,
      providerAttempts: 0,
      channelAttempts: 0,
      result: "PASS",
    });
  }
}

const evidence = {
  schemaVersion: 2,
  runId,
  isolation: {
    sandboxRunRoot: isolatedRoot,
    protectedRuntimeRoot: protectedRoot,
    disjoint: true,
  },
  caps,
  scenarios: {
    failureRetries: {
      attempts: failureAttempts.map(([attemptId]) => attemptId),
      stableNaturalKey: true,
      finalUsage: expectedFailureUsage,
      terminal: exhaustedFailureLedger.terminal,
      noLifetimeResetOrOverdraft: true,
      result: "PASS",
    },
    lifecycleReplay: {
      operations: lifecycleTransitions.map(([operation]) => operation),
      stableNaturalKey: true,
      unchangedLifetimeLedger: true,
      result: "PASS",
    },
    longRequestLeaseTimeoutCompetition: {
      instances: competitionResults.map(({ owner, won, reason }) => ({
        owner,
        won,
        reason: reason ?? null,
      })),
      admissionWinners: 1,
      receipts: competitionReceipts,
      crossedLeaseBoundary: true,
      timeoutFenced: true,
      noLifetimeResetOrOverdraft: true,
      result: "PASS",
    },
    reconciliation: {
      providerAttempts: 0,
      channelAttempts: 0,
      result: "PASS",
    },
  },
  matrix,
  providerAttempts: provider.attempts,
  channelAttempts: channel.attempts,
  result: "PASS",
};
await writeFile(
  path.join(runRoot, "result.json"),
  `${JSON.stringify(evidence, null, 2)}\n`,
  { flag: "wx", mode: 0o600 },
);
console.log(JSON.stringify(evidence, null, 2));
