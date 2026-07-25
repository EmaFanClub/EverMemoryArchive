#!/usr/bin/env node
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { MongoClient } from "mongodb";

const args = process.argv.slice(2);
const APPLY = args.includes("--apply");
const SELF_TEST = args.includes("--self-test");
const actorArg = args.find((item) => item.startsWith("--actor="));
const selectedArg = args.find((item) => item.startsWith("--select="));
const ACTOR_ID = Number(actorArg?.slice("--actor=".length));
const selectedIds = new Set(
  (selectedArg?.slice("--select=".length) ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean),
);

function canonicalDate(kind, timestamp) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(timestamp));
  const value = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  if (kind === "year") return value.year;
  if (kind === "month") return `${value.year}-${value.month}`;
  return `${value.year}-${value.month}-${value.day}`;
}
function isValid(kind, date) {
  if (kind === "year") return /^\d{4}$/.test(date);
  if (kind === "month") return /^\d{4}-(0[1-9]|1[0-2])$/.test(date);
  if (!/^\d{4}-(0[1-9]|1[0-2])-\d{2}$/.test(date)) return false;
  const [year, month, day] = date.split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day;
}
function proposalFor(record, records) {
  if (isValid(record.kind, record.date)) return null;
  const correctedDate = canonicalDate(record.kind, record.createdAt);
  const collision = record.kind !== "activity" && records.some((item) =>
    item.id !== record.id && item.actorId === record.actorId && item.kind === record.kind && item.date === correctedDate,
  );
  // Rollup buckets are unique. A malformed duplicate correction cannot take the
  // canonical day/month key without overwriting the existing rollup, so retain
  // it as a point-in-time activity record rather than merging or deleting it.
  const proposedKind = collision ? "activity" : record.kind;
  const naturalKey = `short-memory-date-v1:${record.actorId}:${record.id}:${proposedKind}:${correctedDate}`;
  return {
    proposalId: createHash("sha256").update(naturalKey).digest("hex").slice(0, 20),
    naturalKey,
    actorId: record.actorId,
    sourceMemoryId: record.id,
    kind: record.kind,
    proposedKind,
    currentDate: record.date,
    proposedDate: correctedDate,
    action: "canonicalize_date_with_audit",
    policyVersion: 1,
  };
}
function plan(records) {
  return records.map((record) => proposalFor(record, records)).filter(Boolean).sort((a, b) => a.sourceMemoryId - b.sourceMemoryId);
}

if (SELF_TEST) {
  const fixture = [
    { id: 20, actorId: 1, kind: "activity", date: "remediation:key", createdAt: Date.parse("2026-07-24T13:42:33.829Z") },
    { id: 22, actorId: 1, kind: "day", date: "2026-07-24", createdAt: Date.parse("2026-07-24T13:55:07.954Z") },
    { id: 23, actorId: 1, kind: "day", date: "remediation:key", createdAt: Date.parse("2026-07-24T13:55:07.954Z") },
    { id: 24, actorId: 1, kind: "month", date: "2026-07", createdAt: Date.parse("2026-07-24T13:55:07.954Z") },
    { id: 9, actorId: 2, kind: "day", date: "2026-07-24", createdAt: Date.now() },
  ];
  const proposals = plan(fixture.filter((item) => item.actorId === 1));
  if (proposals.length !== 2 || proposals.some((item) => item.proposedDate !== "2026-07-24")) {
    throw new Error("Isolated fixture failed.");
  }
  console.log(JSON.stringify({ fixture: "passed", actorId: 1, proposals: proposals.map(metadataOnly) }, null, 2));
  process.exit(0);
}
if (!Number.isSafeInteger(ACTOR_ID) || ACTOR_ID <= 0) throw new Error("A positive explicit --actor is required.");
if (APPLY && selectedIds.size === 0) throw new Error("--apply requires explicit --select proposal IDs.");

const root = path.resolve(new URL("../..", import.meta.url).pathname);
const dbPath = path.join(root, ".ema_dev/runtime/mongodb");
const lock = (await readFile(path.join(dbPath, "mongod.lock"), "utf8")).trim();
if (!/^\d+$/.test(lock)) throw new Error("Persistent mongod lock is missing.");
const cmd = (await readFile(`/proc/${lock}/cmdline`, "utf8")).split("\0");
const option = (name) => cmd[cmd.indexOf(name) + 1];
if (path.resolve(option("--dbpath") ?? "") !== path.resolve(dbPath)) throw new Error("Refusing to connect: mongod does not own .ema_dev/runtime/mongodb.");
const port = Number(option("--port"));
if (!Number.isSafeInteger(port)) throw new Error("Persistent mongod port is invalid.");

const client = new MongoClient(`mongodb://127.0.0.1:${port}`);
await client.connect();
try {
  const collection = client.db("ema").collection("short_term_memories");
  const records = await collection.find(
    { actorId: ACTOR_ID },
    { projection: { _id: 0, id: 1, actorId: 1, kind: 1, date: 1, createdAt: 1, dateRemediationAudit: 1 } },
  ).toArray();
  const proposals = plan(records);
  console.log(JSON.stringify({ mode: APPLY ? "apply" : "dry-run", actorId: ACTOR_ID, proposalCount: proposals.length, proposals: proposals.map(metadataOnly) }, null, 2));
  if (!APPLY) process.exitCode = 0;
  else {
    const known = new Set(proposals.map((item) => item.proposalId));
    const unknown = [...selectedIds].filter((id) => !known.has(id));
    if (unknown.length) throw new Error(`Unknown or already-applied proposal IDs: ${unknown.join(",")}`);
    let modified = 0;
    for (const proposal of proposals.filter((item) => selectedIds.has(item.proposalId))) {
      const result = await collection.updateOne(
        { actorId: ACTOR_ID, id: proposal.sourceMemoryId, kind: proposal.kind, date: proposal.currentDate },
        {
          $set: { kind: proposal.proposedKind, date: proposal.proposedDate, updatedAt: Date.now() },
          $push: { dateRemediationAudit: { naturalKey: proposal.naturalKey, policyVersion: 1, previousKind: proposal.kind, correctedKind: proposal.proposedKind, previousDate: proposal.currentDate, correctedDate: proposal.proposedDate, appliedAt: Date.now() } },
        },
      );
      modified += result.modifiedCount;
    }
    console.log(JSON.stringify({ applied: true, selected: selectedIds.size, modified, originalRecordsRetained: true, auditAppended: modified }, null, 2));
  }
} finally { await client.close(); }

function metadataOnly(item) {
  return {
    proposalId: item.proposalId,
    naturalKey: item.naturalKey,
    actorId: item.actorId,
    sourceMemoryId: item.sourceMemoryId,
    kind: item.kind,
    proposedKind: item.proposedKind,
    currentDate: item.currentDate,
    proposedDate: item.proposedDate,
    action: item.action,
    policyVersion: item.policyVersion,
  };
}
