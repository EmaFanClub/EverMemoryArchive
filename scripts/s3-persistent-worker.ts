import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { statSync } from "node:fs";
import {
  IsolatedS3FileStore,
  IsolatedS3LifeGoalRepository,
  type ActivityCommand,
  type SoloScope,
} from "../packages/ema/src/s3-life-goal/index";
const value = (name: string, required = true) => {
  const i = process.argv.indexOf(name);
  if (i < 0 || !process.argv[i + 1]) {
    if (required) throw new Error(`missing ${name}`);
    return "";
  }
  return process.argv[i + 1]!;
};
const root = value("--root"),
  operation = value("--operation"),
  suffix = value("--suffix"),
  challenge = value("--challenge"),
  nonce = randomBytes(24).toString("hex"),
  statText = readFileSync(`/proc/${process.pid}/stat`, "utf8").trim(),
  starttime = statText.slice(statText.lastIndexOf(")") + 2).split(/\s+/)[19]!,
  bootId = readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim();
const scope: SoloScope = {
    realmId: "s3-synthetic",
    worldId: "canonical-primary",
    actorId: 101,
    authorityEpoch: 7,
  },
  command: ActivityCommand = {
    ...scope,
    commandNaturalKey: `command:${suffix}`,
    activityId: `activity:${suffix}`,
    aggregateId: `activity:${suffix}`,
    participants: [101],
    kind: "read_short_book",
    expectedRevision: 0,
  };
const store = new IsolatedS3FileStore(root, {
    resolveInitialAuthorityEpoch: () => 7,
  }),
  repository = new IsolatedS3LifeGoalRepository(undefined, store);
let observation: Record<string, unknown>;
if (operation === "admit") {
  const receipt = repository.admitActivity(command);
  observation = { receipt, replayed: receipt?.replayed };
} else if (operation === "settle") {
  const receipt = repository.admitActivity(command);
  if (!receipt) throw new Error("admission denied");
  const obs = repository.issueOutcomeObservation(
    receipt.receiptId,
    "synthetic:activity-adapter:v1",
    {
      observationId: `obs:${suffix}`,
      activityId: receipt.activityId,
      aggregateId: receipt.aggregateId,
      actorId: receipt.actorId,
      authorityEpoch: receipt.authorityEpoch,
      generation: receipt.generation,
      attemptToken: receipt.attemptToken,
      outcome: "completed",
      progressUnits: 1,
      occurredAt: 2000,
    },
  );
  observation = {
    receipt,
    result: repository.commitOutcome({
      receiptId: receipt.receiptId,
      observation: obs,
    }),
  };
} else if (operation === "inspect")
  observation = { inspection: store.inspectPersistentState() };
else throw new Error("unknown operation");
const st = statSync(root),
  observationHash = createHash("sha256")
    .update(JSON.stringify(observation))
    .digest("hex"),
  evidence = {
    challenge,
    nonce,
    pid: process.pid,
    starttime,
    bootId,
    operation,
    suffix,
    root: { dev: st.dev, ino: st.ino },
    observationHash,
  },
  commit = createHash("sha256").update(JSON.stringify(evidence)).digest("hex");
console.log(JSON.stringify({ evidence, commit, observation }));
