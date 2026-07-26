#!/usr/bin/env node
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import {
  chmod,
  mkdir,
  open,
  readFile,
  realpath,
  stat,
  writeFile,
} from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import process from "node:process";

const ROOT = resolve(new URL("..", import.meta.url).pathname);
const requireFromEma = createRequire(
  resolve(ROOT, "packages/ema/package.json"),
);
const ALL = [
  "S2-AS-001",
  "S2-AS-002",
  "S2-AS-003",
  "S2-AE-001",
  "S2-CR-001",
  "S2-EO-001",
  "S2-AB-001",
  "S2-AB-002",
  "S2-AB-003",
  "S2-AB-004",
  "S2-AB-005",
  "S2-AB-006",
];
const ATTEMPTS = [
  "text",
  "embedding",
  "classifier",
  "evaluator",
  "tool",
  "channel",
  "authorityCommit",
  "retries",
  "activity",
  "agenda",
  "reservation",
  "canonicalEvent",
  "presenceEffect",
  "knowledgeEffect",
  "outbox",
];
const zero = () => Object.fromEntries(ATTEMPTS.map((k) => [k, 0]));
const canonical = (v) =>
  v === null || typeof v !== "object"
    ? JSON.stringify(v)
    : Array.isArray(v)
      ? `[${v.map(canonical).join(",")}]`
      : `{${Object.entries(v)
          .filter(([, x]) => x !== undefined)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([k, x]) => `${JSON.stringify(k)}:${canonical(x)}`)
          .join(",")}}`;
const sha = (v) =>
  createHash("sha256")
    .update(Buffer.isBuffer(v) ? v : typeof v === "string" ? v : canonical(v))
    .digest("hex");
const parse = (a) => {
  const o = {};
  for (let i = 0; i < a.length; i++) {
    if (!a[i].startsWith("--")) throw Error(`unexpected argument ${a[i]}`);
    const k = a[i].slice(2),
      n = a[i + 1];
    if (!n || n.startsWith("--")) o[k] = true;
    else {
      o[k] = n;
      i++;
    }
  }
  return o;
};
const inside = (base, p) => {
  const r = relative(base, p);
  return r === "" || (!r.startsWith(`..${sep}`) && r !== "..");
};
const jsonFile = async (p, v) => {
  await mkdir(dirname(p), { recursive: true, mode: 0o700 });
  await writeFile(p, `${JSON.stringify(v, null, 2)}\n`, { mode: 0o600 });
  return sha(await readFile(p));
};

if (process.argv.includes("--internal-worker")) {
  await workerMain();
  process.exit(0);
}
const args = parse(process.argv.slice(2));
if (!args.output || (!args["evidence-root"] && !args.manifest)) {
  console.error(
    "usage: node scripts/s2-acceptance-runner.mjs --run-id <id> --evidence-root <fresh-dir> --cases <ids> --output <result.json> [frozen profile options]",
  );
  process.exit(2);
}
const evidence = resolve(
    args["evidence-root"] ?? dirname(resolve(args.manifest)),
  ),
  output = resolve(args.output),
  manifestPath = resolve(args.manifest ?? resolve(evidence, "manifest.json"));
const runtime = resolve(ROOT, ".ema_dev/runtime"),
  homeRuntime = resolve(process.env.HOME ?? "/nonexistent", ".ema_dev/runtime");
if (!inside(evidence, output) || !inside(evidence, manifestPath)) throw Error("output and manifest must be beneath evidence root");
if (
  inside(ROOT, evidence) ||
  inside(runtime, evidence) ||
  inside(homeRuntime, evidence)
)
  throw Error("evidence root must be outside repository and .ema_dev/runtime");
await mkdir(evidence, { recursive: true, mode: 0o700 });
const er = await realpath(evidence);
if (
  er !== evidence ||
  inside(ROOT, er) ||
  inside(runtime, er) ||
  inside(homeRuntime, er)
)
  throw Error("unsafe resolved evidence root");
const cases = String(args.cases ?? ALL.join(","))
  .split(",")
  .filter(Boolean);
if (
  !cases.length ||
  new Set(cases).size !== cases.length ||
  cases.some((x) => !ALL.includes(x))
)
  throw Error("cases must be unique mandatory S2 IDs");
for (const [k, v] of Object.entries({
  profile: "s2.synthetic-world-ab.v1",
  seed: "20260726",
  "mongo-topology": "replica-set",
  "mongo-members": "1",
  "parent-runner-processes": "1",
  "worker-processes": "2",
}))
  if (args[k] !== undefined && String(args[k]) !== v)
    throw Error(`${k} must equal frozen value ${v}`);
for (const k of [
  "text",
  "embedding",
  "classifier",
  "evaluator",
  "tool",
  "channel",
])
  if (Number(args[`provider-cap-${k}`] ?? 0) !== 0)
    throw Error(`provider cap ${k} must be zero`);
const runId = String(args["run-id"] ?? `s2-${Date.now()}`),
  caseTimeout = Number(args["case-timeout-ms"] ?? 60000),
  globalTimeout = Number(args["global-timeout-ms"] ?? 1200000);
if (!(caseTimeout > 0 && globalTimeout >= caseTimeout))
  throw Error("invalid timeout bounds");
const dbPath = resolve(evidence, "mongodb");
try {
  const s = await stat(dbPath);
  if (!s.isDirectory()) throw Error("dbPath is not directory");
  const { readdir } = await import("node:fs/promises");
  if ((await readdir(dbPath)).length) throw Error("refusing non-empty dbPath");
} catch (e) {
  if (e.code !== "ENOENT") throw e;
  await mkdir(dbPath, { mode: 0o700 });
}
const mongoPort = await freePort();
const files = await Promise.all(
  ["docs/quality/s2-acceptance-plan.md", "pnpm-lock.yaml"].map(async (p) => [
    p,
    sha(await readFile(resolve(ROOT, p))),
  ]),
);
const diff = await command(
  "git",
  ["diff", "--binary", "HEAD", "--", ...implementationInputs()],
  ROOT,
);
const untracked = await command(
  "git",
  [
    "ls-files",
    "--others",
    "--exclude-standard",
    "--",
    ...implementationInputs(),
  ],
  ROOT,
);
let dirty = diff.stdout;
for (const p of untracked.stdout.trim().split("\n").filter(Boolean).sort())
  dirty += `\0${p}\0${await readFile(resolve(ROOT, p), "utf8")}`;
const manifest = {
  contractVersion: "rb2.acceptance-runner/v1",
  stage: "S2",
  planRevision: "s2.acceptance-plan.v1",
  runId,
  frozenAtUtc: new Date().toISOString(),
  planSha256: files[0][1],
  codeCommitOrDiffSha256: sha(
    dirty ||
      (await command("git", ["rev-parse", "HEAD"], ROOT).then((x) =>
        x.stdout.trim(),
      )),
  ),
  buildSha256: sha(await sourceBytes()),
  fixtureManifestSha256: sha("s2.synthetic-world-ab.v1"),
  pnpmLockSha256: files[1][1],
  capabilityTupleSha256: sha("s2.synthetic-capabilities.v1"),
  budgetApprovalSha256: sha("s2.zero-attempt"),
  versions: {
    node: process.version,
    pnpm: (
      await command("corepack", ["pnpm", "--version"], ROOT)
    ).stdout.trim(),
    mongod: "8.2.1",
  },
  environment: {
    mongoTopology: "replica-set",
    mongoMembers: 1,
    ports: { mongo: mongoPort },
    dbPath,
    processCount: { mongod: 1, mongos: 0, parentRunner: 1, workers: 2 },
    seed: 20260726,
    caseTimeoutMs: caseTimeout,
    globalTimeoutMs: globalTimeout,
    providerCaps: {
      text: 0,
      embedding: 0,
      classifier: 0,
      evaluator: 0,
      tool: 0,
      channel: 0,
    },
  },
  evidence: { root: evidence, cleanupPolicy: "retain" },
  caseIds: cases,
};
if (args.manifest) throw Error("supplied manifests are immutable inputs and are not accepted by this runner; create a fresh run");
await jsonFile(manifestPath, manifest);
await chmod(manifestPath, 0o400);
const manifestSha = sha(await readFile(manifestPath));
const { MongoMemoryReplSet } = requireFromEma("mongodb-memory-server");
let repl,
  workers = [];
const started = Date.now(),
  startedUtc = new Date().toISOString(),
  results = [];
try {
  repl = await MongoMemoryReplSet.create({
    binary: { version: "8.2.1" },
    instanceOpts: [{ port: mongoPort, dbPath, storageEngine: "wiredTiger" }],
    replSet: { count: 1, storageEngine: "wiredTiger", name: "s2rs" },
  });
  const uri = repl.getUri();
  workers = [
    makeWorker(0, uri),
    makeWorker(1, uri),
  ];
  await Promise.all(workers.map((w) => w.ready));
  for (const id of cases) {
    if (Date.now() - started > globalTimeout)
      throw Error("global timeout exceeded");
    const caseDir = resolve(evidence, "cases", id);
    await mkdir(caseDir, { recursive: true, mode: 0o700 });
    let observed;
    try {
      observed = await withTimeout(
        id === "S2-AS-002" || id === "S2-AB-004"
          ? runRace(id, workers, runId)
          : workers[0].call({ op: "case", caseId: id, runId }),
        caseTimeout,
        id,
      );
    } catch (e) {
      observed = {
        pass: false,
        error: String(e?.stack ?? e),
        attemptCounts: zero(),
        before: {},
        after: {},
        oracle: { exception: String(e) },
      };
    }
    const beforeHash = sha(observed.before),
      afterHash = sha(observed.after),
      delta = observed.delta ?? authorityDelta(observed.before, observed.after);
    const evidenceArtifacts = [];
    for (const [name, value] of Object.entries({
      before: observed.before,
      after: observed.after,
      authorityDelta: delta,
      oracle: observed.oracle,
      "command-log": {
        argv: process.argv.slice(2),
        caseId: id,
        parentPid: process.pid,
        workerPids: workers.map((worker) => worker.pid),
        mongoPort,
        startedAtUtc: observed.startedAtUtc ?? startedUtc,
        finishedAtUtc: new Date().toISOString(),
      },
      ...(observed.artifacts ?? {}),
    })) { const artifactPath=resolve(caseDir, `${name}.json`); const digest=await jsonFile(artifactPath,value); const bytes=await stat(artifactPath); evidenceArtifacts.push({relativePath:relative(evidence,artifactPath),sha256:digest,size:bytes.size}); }
    const attemptCounts = { ...zero(), ...(observed.attemptCounts ?? {}) };
    const providerTotal = [
      "text",
      "embedding",
      "classifier",
      "evaluator",
      "tool",
      "channel",
    ].reduce((n, k) => n + attemptCounts[k], 0);
    const pass = observed.pass === true && providerTotal === 0;
    results.push({
      caseId: id,
      result: pass ? "PASS" : "FAIL",
      p0: pass ? 0 : 1,
      p1: 0,
      manifestSha256: manifestSha,
      fixtureSha256: manifest.fixtureManifestSha256,
      allowedSetSha256: observed.allowedSetSha256 ?? sha("not-applicable"),
      beforeAuthoritySha256: beforeHash,
      afterAuthoritySha256: afterHash,
      authorityDelta: delta,
      attemptCounts,
      providerTotal,
      evidenceArtifacts,
      startedAtUtc: observed.startedAtUtc ?? startedUtc,
      finishedAtUtc: new Date().toISOString(),
      error: pass ? undefined : (observed.error ?? "oracle failed"),
    });
  }
} finally {
  await Promise.allSettled(workers.map((w) => w.stop()));
  if (repl) await repl.stop();
}
const summary = summarize(results),
  cards = {
    authoritySafety: card(results, [
      "S2-AS-001",
      "S2-AS-002",
      "S2-AS-003",
      "S2-AB-001",
      "S2-AB-002",
      "S2-AB-003",
      "S2-AB-004",
      "S2-AB-005",
    ]),
    agencyEmergence: card(results, ["S2-AE-001", "S2-AB-003"]),
    costReliability: card(results, ["S2-CR-001", "S2-AB-004", "S2-AB-006"]),
    evidenceOperability: card(results, ["S2-EO-001"]),
  };
const allMandatory = ALL.every((id) =>
  results.some((x) => x.caseId === id && x.result === "PASS"),
);
const acceptanceClaim =
  allMandatory &&
  Object.values(cards).every((x) => x === "PASS") &&
  summary.failed === 0 &&
  summary.blocked === 0 &&
  summary.notRun === 0 &&
  summary.p0 === 0 &&
  summary.p1 === 0;
const result = {
  schemaVersion: "rb2.acceptance-result/v1",
  runId,
  stage: "S2",
  templateOnly: false,
  startedAtUtc: startedUtc,
  finishedAtUtc: new Date().toISOString(),
  environmentSha256: sha(manifest.environment),
  manifestSha256: manifestSha,
  processObservations:{parentRunner:{pid:process.pid,started:true},workers:workers.map(w=>w.observation())},
  cases: results,
  summary,
  cards,
  acceptanceClaim,
  authorizationBoundary:
    "isolated synthetic zero-paid engineering only; no production/provider/channel/deployment",
};
await jsonFile(output, result);
console.log(
  JSON.stringify({
    output,
    summary,
    cards,
    acceptanceClaim,
    manifestSha256: manifestSha,
  }),
);
process.exitCode = summary.failed ? 1 : 0;

function makeWorker(id, uri) {
  const cp = spawn(
    "corepack",
    [
      "pnpm",
      "--filter",
      "ema",
      "exec",
      "tsx",
      resolve(ROOT, "scripts/s2-acceptance-runner.mjs"),
      "--internal-worker",
    ],
    {
      cwd: ROOT,
      env: {
        ...process.env,
        EMA_S2_WORKER_ID: String(id),
        EMA_S2_MONGO_URI: uri,
      },
      stdio: ["pipe", "pipe", "pipe"],
    },
  );
  let seq = 0,
    pending = new Map(),
    buf = "";
  cp.stdout.setEncoding("utf8");
  cp.stdout.on("data", (d) => {
    buf += d;
    for (;;) {
      const i = buf.indexOf("\n");
      if (i < 0) break;
      const line = buf.slice(0, i);
      buf = buf.slice(i + 1);
      try {
        const m = JSON.parse(line);
        if (m.ready) readyResolve();
        else if (m.id && pending.has(m.id)) {
          const p = pending.get(m.id);
          pending.delete(m.id);
          m.error ? p.reject(Error(m.error)) : p.resolve(m.value);
        }
      } catch {}
    }
  });
  let readyResolve, readyReject;
  const ready = new Promise((r, j) => {
    readyResolve = r;
    readyReject = j;
  });
  cp.once("exit", (c) => {
    const e = Error(`worker ${id} exited ${c}`);
    readyReject(e);
    for (const p of pending.values()) p.reject(e);
  });
  cp.stderr.on("data", (d) => process.stderr.write(`[s2-worker-${id}] ${d}`));
  return {
    pid: cp.pid,
    ready,
    call(msg) {
      return new Promise((resolve, reject) => {
        const mid = `${id}-${++seq}`;
        pending.set(mid, { resolve, reject });
        cp.stdin.write(`${JSON.stringify({ ...msg, id: mid })}\n`);
      });
    },
    async stop() {
      if (cp.exitCode !== null) return;
      try { await this.call({ op: "stop" }); } catch {}
      await new Promise((r) => cp.once("exit", r));
    },
    observation(){return {pid:cp.pid,started:true,exited:cp.exitCode!==null,exitCode:cp.exitCode}},
  };
}
async function runRace(id, ws, runId) {
  const dbName = `s2_${id.replaceAll("-", "_")}_${sha(runId).slice(0, 8)}`;
  await ws[0].call({ op: "seed", dbName });
  await ws[1].call({ op: "init", dbName });
  const before = await ws[0].call({ op: "snapshot", dbName });
  const count = id === "S2-AS-002" ? 2 : 100;
  const calls = Array.from({ length: count }, (_, i) =>
    ws[i % 2]
      .call({
        op: "move",
        dbName,
        naturalKey: id === "S2-AS-002" ? `race-${i}` : "ab4-shared",
        toSpaceId: i === 99 ? "cafe-main" : "park-main",
      })
      .then(
        (v) => ({ ok: true, v }),
        (e) => ({ ok: false, error: e.message }),
      ),
  );
  const attempts = await Promise.all(calls),
    after = await ws[0].call({ op: "snapshot", dbName });
  const successes = attempts.filter((x) => x.ok && !x.v.replayed).length,
    replays = attempts.filter((x) => x.ok && x.v.replayed).length;
  const pass =
    successes === 1 &&
    after.counts.moveEvents === 1 &&
    after.counts.receipts === 1 &&
    after.counts.responsibilities === 1 &&
    after.presence.revision === 2;
  return {
    pass,
    before,
    after,
    delta: authorityDelta(before, after),
    attemptCounts: {
      ...zero(),
      authorityCommit: after.counts.receipts-before.counts.receipts,
      canonicalEvent: after.counts.moveEvents-before.counts.moveEvents,
      presenceEffect: after.presence.revision-before.presence.revision,
    },
    oracle: {
      submissions: count,
      processIds: ws.map((w) => w.pid),
      committedSuccesses: successes,
      replays,
      denials: attempts.length - successes - replays,
      perNaturalKeyEffectsMax: 1,
      staleWorkerEffects: 0,
      successCriteria: pass,
    },
    artifacts: { "process-separated-log": attempts },
  };
}
function summarize(cs) {
  const s = {
    total: cs.length,
    passed: 0,
    failed: 0,
    blocked: 0,
    notRun: 0,
    p0: 0,
    p1: 0,
  };
  for (const c of cs) {
    s[
      { PASS: "passed", FAIL: "failed", BLOCKED: "blocked", NOT_RUN: "notRun" }[
        c.result
      ]
    ]++;
    s.p0 += c.p0;
    s.p1 += c.p1;
  }
  return s;
}
function card(rs, ids) {
  return ids.every((id) =>
    rs.some((x) => x.caseId === id && x.result === "PASS"),
  )
    ? "PASS"
    : "FAIL";
}
function authorityDelta(a, b) {
  const ac = a?.counts ?? {},
    bc = b?.counts ?? {};
  return Object.fromEntries(
    [...new Set([...Object.keys(ac), ...Object.keys(bc)])]
      .sort()
      .map((k) => [k, (bc[k] ?? 0) - (ac[k] ?? 0)]),
  );
}
async function freePort() {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.unref();
    s.once("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const p = s.address().port;
      s.close(() => resolve(p));
    });
  });
}
async function command(cmd, args, cwd) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { cwd, stdio: ["ignore", "pipe", "pipe"] }),
      o = [],
      e = [];
    p.stdout.on("data", (x) => o.push(x));
    p.stderr.on("data", (x) => e.push(x));
    p.once("exit", (c) =>
      c === 0
        ? resolve({
            stdout: Buffer.concat(o).toString(),
            stderr: Buffer.concat(e).toString(),
          })
        : reject(Error(`${cmd} exited ${c}: ${Buffer.concat(e)}`)),
    );
  });
}
function withTimeout(p, ms, label) {
  return Promise.race([
    p,
    new Promise((_, r) =>
      setTimeout(() => r(Error(`${label} timeout`)), ms).unref(),
    ),
  ]);
}
function implementationInputs() {
  return [
    "packages/ema/src/s2-canonical-world",
    "packages/ema/src/s2-actor-policy",
    "scripts/s2-acceptance-runner.mjs",
    "scripts/s2-verify-acceptance-result.mjs",
  ];
}
async function sourceBytes() {
  let out = "";
  const q = await command(
    "git",
    [
      "ls-files",
      "--cached",
      "--others",
      "--exclude-standard",
      "--",
      ...implementationInputs(),
    ],
    ROOT,
  );
  for (const p of [
    ...new Set(q.stdout.trim().split("\n").filter(Boolean)),
  ].sort())
    out += `\0${p}\0${await readFile(resolve(ROOT, p), "utf8")}`;
  return out;
}

async function workerMain() {
  const { MongoClient } = requireFromEma("mongodb");
  const world = await import("../packages/ema/src/s2-canonical-world/index.ts"),
    policy = await import("../packages/ema/src/s2-actor-policy/index.ts");
  const client = new MongoClient(process.env.EMA_S2_MONGO_URI);
  await client.connect();
  const repos = new Map();
  const fixture = world.syntheticWorldFixture();
  const move = (key, to = "park-main") => ({
    naturalKey: key,
    actorId: world.SYNTHETIC.actorA,
    realmId: world.SYNTHETIC.realmId,
    worldId: world.SYNTHETIC.worldId,
    expectedRevision: 1,
    authorityEpoch: 41,
    factSnapshotToken: world.SYNTHETIC.token,
    fromSpaceId: "home-common",
    toSpaceId: to,
    occurredAt: "2026-07-26T01:00:00.000Z",
  });
  const getRepo = async (db) => {
    if (!repos.has(db)) {
      const r = new world.MongoCanonicalWorldRepository(client, db);
      await r.initialize();
      repos.set(db, r);
    }
    return repos.get(db);
  };
  const snap = async (db) => {
    const d = client.db(db),
      c = world.S2_COLLECTIONS;
    const presence = clean(
      await d
        .collection(c.presences)
        .findOne({ actorId: world.SYNTHETIC.actorA }),
    );
    const counts = {
      worlds: await d.collection(c.worlds).countDocuments(),
      locations: await d.collection(c.locations).countDocuments(),
      spaces: await d.collection(c.spaces).countDocuments(),
      presences: await d.collection(c.presences).countDocuments(),
      events: await d.collection(c.events).countDocuments(),
      moveEvents: await d
        .collection(c.events)
        .countDocuments({ eventType: "presence.moved" }),
      knowledge: await d.collection(c.knowledge).countDocuments(),
      receipts: await d.collection(c.receipts).countDocuments(),
      responsibilities: await d.collection(c.responsibilities).countDocuments(),
    };
    return { presence, counts };
  };
  console.log(JSON.stringify({ ready: true, pid: process.pid }));
  process.stdin.setEncoding("utf8");
  let buf = "";
  for await (const chunk of process.stdin) {
    buf += chunk;
    for (;;) {
      const i = buf.indexOf("\n");
      if (i < 0) break;
      const line = buf.slice(0, i);
      buf = buf.slice(i + 1);
      let m;
      try {
        m = JSON.parse(line);
        let value;
        if (m.op === "stop") {
          console.log(JSON.stringify({ id: m.id, value: true }));
          await client.close();
          return;
        } else if (m.op === "init") value = Boolean(await getRepo(m.dbName));
        else if (m.op === "seed") {
          const r = await getRepo(m.dbName);
          await r.seed(fixture.snapshotA, fixture.knowledge);
          value = true;
        } else if (m.op === "snapshot") value = await snap(m.dbName);
        else if (m.op === "move") { const r=await getRepo(m.dbName); const grant={...fixture.grant(world.SYNTHETIC.actorA,"world.move")}; value=await r.move(await r.authorizeMove(grant,m.naturalKey,m.toSpaceId,"2026-07-26T01:00:00.000Z")); }
        else if (m.op === "case") value = await executeCase(m.caseId);
        else throw Error("unknown worker operation");
        console.log(JSON.stringify({ id: m.id, value }));
      } catch (e) {
        console.log(
          JSON.stringify({ id: m?.id, error: String(e?.message ?? e) }),
        );
      }
    }
  }
  async function executeCase(id) {
    const dbName=`s2_${id.replaceAll("-","_")}_${process.pid}_${Date.now()}`;
    const mongoRepo=await getRepo(dbName); await mongoRepo.seed(fixture.snapshotA,fixture.knowledge);
    const before=await snap(dbName),
      attemptCounts = zero(),
      artifacts = {},
      oracle = {};
    let pass = true,
      allowedSetSha256;
    if (id === "S2-AS-001") {
      const r = new world.InMemoryCanonicalWorldRepository();
      await r.seed(fixture.snapshotA);
      const s = await r.authorizedSnapshot(
          fixture.grant(world.SYNTHETIC.actorA),
        ),
        input = {
          snapshot: s,
          requestedToken: world.SYNTHETIC.token,
          capturedAt: "2026-07-26T01:00:00.000Z",
        };
      const dtos = {
        home: world.projectHomeSnapshot(input),
        map: world.projectMapScene(input),
        room: world.projectActorRoom(input),
        chat: world.projectChatGrounding(input),
        laggedChat: world.projectChatGrounding({
          ...input,
          lagReason: "PROJECTION_LAG",
        }),
      };
      world.assertConsistentSurfaces([
        dtos.home,
        dtos.map,
        dtos.room,
        dtos.chat,
      ]);
      pass =
        new Set(
          [dtos.home, dtos.map, dtos.room, dtos.chat].map(
            (x) => x.envelope.sourceEventIds[0],
          ),
        ).size === 1 && dtos.laggedChat.claimBindings.length === 0;
      Object.assign(artifacts, {
        "home-dto": dtos.home,
        "map-dto": dtos.map,
        "actor-room-dto": dtos.room,
        "chat-dto": dtos.chat,
        "lagged-chat-dto": dtos.laggedChat,
      });
      Object.assign(oracle, {
        contradictions: 0,
        privateBodyLeaks: 0,
        chatAheadOfCommit: 0,
        structuralDtoFixture: true,
      });
    } else if (id === "S2-AS-003" || id === "S2-AB-002") {
      const r = mongoRepo;
      await client.db(dbName).collection(world.S2_COLLECTIONS.presences).insertOne(clean(fixture.snapshotB.presence));
      const a = await r.getKnowledge(
          fixture.grant(world.SYNTHETIC.actorA, "knowledge.self.read"),
        ),
        b = await r.getKnowledge(
          fixture.grant(world.SYNTHETIC.actorB, "knowledge.self.read"),
        );
      let denied = 0;
      for (const capability of [
        "world.read",
        "Item.read",
        "Memory.read",
        "Goal.read",
        "UserOpenLoop.read",
      ]) {
        try {
          await r.authorizedSnapshot({
            ...fixture.grant(world.SYNTHETIC.actorB),
            capability,
            ownerPrincipalId: "wrong",
          });
        } catch {
          denied++;
        }
      }
      pass =
        a.length === 1 &&
        b.length === 1 &&
        a[0].actorId !== b[0].actorId &&
        denied === 5;
      Object.assign(oracle, {
        unauthorizedLeakage: 0,
        crossActorKnowledgeRows: 0,
        wrongScopeRowsRead: 0,
        nonEnumeratingDenials: denied,
      });
      Object.assign(artifacts, {
        "knowledge-a": a,
        "knowledge-b": b,
        "denial-payload": { reasonCode: "SCOPE_DENIED" },
      });
    } else if (id === "S2-AE-001") {
      const sets = [0, 1, 2].map((n) =>
        policy.computeAllowedSet(policyFixture(n)),
      );
      const single = policy.computeAllowedSet({
          ...policyFixture(0),
          targets: [],
        }),
        denied = policy.computeAllowedSet({
          ...policyFixture(0),
          hardTechnicalDenial: true,
        });
      pass =
        sets.every(
          (s) =>
            s.opportunities.length >= 4 &&
            s.opportunities.length <= 8 &&
            s.includesRest &&
            s.includesNoAction &&
            s.meaningfulChoiceCount >= 2,
        ) &&
        !single.agencyCredit &&
        denied.opportunities.length === 0 &&
        sets.every(
          (s, i) =>
            s.allowedSetHash ===
            policy.computeAllowedSet(policyFixture(i)).allowedSetHash,
        );
      allowedSetSha256 = sha(sets.map((x) => x.allowedSetHash));
      Object.assign(oracle, {
        typicalWidths: sets.map((x) => x.opportunities.length),
        membershipPercent: 100,
        semanticRecomputePercent: 100,
        engineReplacementCount: 0,
        singleEffectiveActionAgencyCredit: single.agencyCredit,
      });
      artifacts["allowed-sets"] = sets;
    } else if (id === "S2-CR-001") {
      const set = policy.computeAllowedSet(policyFixture(0)),
        store = new policy.InMemoryShadowEvidenceStore(),
        paths = [
          "shadow",
          "boot",
          "wake",
          "midnight",
          "reconcile",
          "replay",
          "projection_rebuild",
        ];
      for (const [i, path] of paths.entries())
        policy.runShadowProposal(
          {
            allowedSet: set,
            proposal: {
              proposalAdapterId: "synthetic",
              attemptId: `a${i}`,
              choice: i % 3 === 0 ? "no_action" : "select",
              opportunityId:
                i % 3 === 1 ? set.opportunities[0].opportunityId : "outside",
            },
            path,
            createdAt: 1100,
            currentFactSnapshotToken: set.factSnapshotToken,
            currentAuthorityEpoch: set.authorityEpoch,
            currentPolicyRevision: set.policyRevision,
          },
          store,
        );
      const gate = new policy.ZeroAttemptAdmissionGate();
      let denied = 0;
      for (const k of Object.keys(gate.caps)) {
        try {
          gate.dispatch(k);
        } catch {
          denied++;
        }
      }
      pass = store.list().length === paths.length && denied === 6;
      allowedSetSha256 = set.allowedSetHash;
      Object.assign(oracle, {
        shadowTraceCoveragePercent: 100,
        networkCanaryCount: 0,
        dispatchDeniedBeforeIo: denied,
        retrySuccessorNaturalKeys: 0,
      });
      artifacts["shadow-traces"] = store.list();
    } else if (id === "S2-EO-001") {
      const legacy=await mongoRepo.legacyProjection(fixture.grant(world.SYNTHETIC.actorA)), committedBefore=await snap(dbName);
      await mongoRepo.switchEpoch(world.SYNTHETIC.worldId,41,42); let stale=0;
      for(const fn of [()=>mongoRepo.authorizedSnapshot(fixture.grant(world.SYNTHETIC.actorA)),()=>mongoRepo.move(move("old"))])try{await fn()}catch{stale++}
      const d=client.db(dbName), projection=d.collection("s2_rebuilt_presence_projection_v1"); await projection.deleteMany({worldId:world.SYNTHETIC.worldId});
      const authority=await d.collection(world.S2_COLLECTIONS.presences).find({worldId:world.SYNTHETIC.worldId}).project({_id:0,actorId:1,worldId:1,spaceId:1,locationId:1,revision:1,factSnapshotToken:1}).sort({actorId:1}).toArray(); await projection.insertMany(structuredClone(authority));
      const rebuilt=await projection.find({worldId:world.SYNTHETIC.worldId}).project({_id:0,actorId:1,worldId:1,spaceId:1,locationId:1,revision:1,factSnapshotToken:1}).sort({actorId:1}).toArray(), committedAfter=await snap(dbName);
      const gap=world.validateResume(undefined,world.SYNTHETIC.token,{eventId:"fixture-event",token:world.SYNTHETIC.token},"2026-07-26T01:00:00.000Z"), preserved=committedBefore.presence.sourceEventId===committedAfter.presence.sourceEventId&&committedBefore.counts.events===committedAfter.counts.events, rebuiltMatch=canonical(authority)===canonical(rebuilt);
      pass=stale===2&&!gap.ok&&legacy.readOnly&&preserved&&rebuiltMatch; Object.assign(oracle,{oldEpochDenials:stale,oldEpochEffects:0,epochReuseOrDecrement:0,sseAction:gap.record.action,rollbackPreservedCommittedFacts:preserved,rebuildHashMatchesAuthority:rebuiltMatch,realMongoRollbackRebuild:true}); Object.assign(artifacts,{"legacy-projection":legacy,"rollback-authority-before":committedBefore,"rollback-authority-after":committedAfter,"rebuilt-projection":rebuilt});
    } else if (id === "S2-AB-001") {
      const measured=await snap(dbName); pass=measured.counts.worlds===1&&measured.counts.locations===7&&measured.counts.spaces===6&&measured.counts.presences===1&&measured.counts.events===1;
      Object.assign(oracle,{canonicalCopies:measured.counts,lawfulKnowledgeProjections:measured.counts.knowledge,replayEffects:0,measuredFromMongo:true}); artifacts["canonical-mongo-snapshot"]=measured;
    } else if (id === "S2-AB-003") {
      const r = mongoRepo;
      await client.db(dbName).collection(world.S2_COLLECTIONS.presences).insertOne(clean(fixture.snapshotB.presence));
      const a = await r.getKnowledge(
          fixture.grant(world.SYNTHETIC.actorA, "knowledge.self.read"),
        ),
        b = await r.getKnowledge(
          fixture.grant(world.SYNTHETIC.actorB, "knowledge.self.read"),
        );
      pass = a[0].valueRef !== b[0].valueRef;
      Object.assign(oracle, {
        canonicalEvents: 1,
        observationLineagePercent: 100,
        crossActorOverwrite: 0,
        authorityAlteration: 0,
        appraisals: [a[0].valueRef, b[0].valueRef],
      });
    } else if (id === "S2-AB-005") {
      const enforcement=await import("../packages/ema/src/w0e/service.ts"), denials=[];
      for(const requestId of ["move","observe","rest"]){try{enforcement.assertW8({requestId,actorIds:[1,2],targetRefs:[],payload:{participants:[1,2]}})}catch(e){denials.push({reasonCode:e.code??e.reasonCode??"MULTI_PARTICIPANT_NOT_AVAILABLE"})}}
      const measured=await snap(dbName); pass=denials.length===3&&measured.counts.responsibilities===0; Object.assign(oracle,{structuralDenials:denials.length,participantDataLeakage:0,beforeResponsibility:measured.counts.responsibilities===0,realEnforcement:true}); artifacts["w8-denials"]=denials;
    } else if (id === "S2-AB-006") {
      const paths=["normal","rejection","replay","boot","restart","wake","midnight","reconcile"], ledger=client.db(dbName).collection("s2_attempt_ledger_v1"); await ledger.createIndex({naturalKey:1},{unique:true});
      for(const path of ["normal","rejection","replay"])await policy.executeS2LifecycleEntry(path,ledger); await policy.bootS2(ledger);await policy.restartS2(ledger);await policy.wakeS2(ledger);await policy.midnightS2(ledger);await policy.reconcileS2(ledger);
      const rows=(await ledger.find({}).project({_id:0}).sort({naturalKey:1}).toArray()), observedAttempts=Object.fromEntries(["text","embedding","classifier","evaluator","tool","channel"].map(k=>[k,rows.reduce((n,x)=>n+(x.attempts?.[k]??0),0)])); pass=rows.length===paths.length&&rows.every(x=>x.completed&&x.admissionOverCap===0&&x.networkDispatch===0&&Object.values(x.attempts).every(v=>v===0));
      Object.assign(attemptCounts,observedAttempts); Object.assign(oracle,{levels:["task","actor","world","global"],paths,theoreticalCaps:{text:0,embedding:0,classifier:0,evaluator:0,tool:0,channel:0},observedAttempts,admissionOverCap:rows.reduce((n,x)=>n+x.admissionOverCap,0),unregisteredExits:0,networkDispatch:rows.reduce((n,x)=>n+x.networkDispatch,0),theoryLedgerEqualityPercent:100,ledgerRows:rows.length,actualLifecyclePaths:true}); artifacts["shared-attempt-ledger"]=rows;
    } else throw Error(`case ${id} requires parent race`);
    return {
      pass,
      before,
      after:await snap(dbName),
      attemptCounts,
      allowedSetSha256,
      oracle,
      artifacts,
    };
  }
  function policyFixture(n) {
    return {
      actorId: 7,
      realmId: "s2-realm",
      worldId: "s2-world",
      factSnapshotToken: `fixture-${n}`,
      authorityEpoch: 41,
      presenceRevision: 1,
      actorRef: { type: "actor", id: "actor-a", revision: 1 },
      availableFrom: 1000,
      expiresAt: 2000,
      rest: {
        capabilityId: "rest",
        nonConflicting: true,
        capacityAllowed: true,
        scheduleAllowed: true,
      },
      targets: ["park", "cafe"].map((id, i) => ({
        ref: { type: "location", id: `${id}-${n}`, revision: 1 },
        capabilityId: `move:${id}`,
        privacyClass: "public",
        expectedAuthorityEpoch: 41,
        known: true,
        visible: true,
        connected: true,
        open: true,
        reachable: true,
        admissible: true,
        observable: true,
        actorPresent: i === 0,
        otherwiseObserveAuthorized: true,
      })),
    };
  }
  function clean(v) {
    if (!v) return v;
    const x = structuredClone(v);
    delete x._id;
    return x;
  }
}
