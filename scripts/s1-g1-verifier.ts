/** Isolated G1 verifier. Never accepts or derives the production runtime path. */
import { spawn, type ChildProcess } from "node:child_process";
import { createRequire } from "node:module";
const packageRequire = createRequire(new URL("../packages/ema/package.json", import.meta.url));
const { MongoClient } = packageRequire("mongodb") as typeof import("../packages/ema/node_modules/mongodb");
const { MongoMemoryReplSet } = packageRequire("mongodb-memory-server") as typeof import("../packages/ema/node_modules/mongodb-memory-server");
import { MongoPersistentMutationRepository, W0E_COLLECTIONS } from "../packages/ema/src/w0e/mongo-persistent-repository";

const [mode, uri, dbName, key, countText] = process.argv.slice(2);
if (mode === "worker") {
  const client = new MongoClient(uri);
  try {
    await client.connect();
    const repo = new MongoPersistentMutationRepository(client, dbName);
    for (let i = 0; i < Number(countText); i++)
      await repo.admit({ realmId: "r", worldId: "w", idempotencyKey: key, payloadHash: "same" });
  } finally {
    await client.close();
  }
} else {
  if (process.env.EMA_SERVER_DATA_ROOT?.includes(".ema_dev/runtime"))
    throw new Error("production-like runtime path is forbidden");

  const timeoutMs = Number(process.env.S1_G1_VERIFIER_TIMEOUT_MS ?? 120_000);
  let rejectAbort!: (reason: Error) => void;
  const abort = new Promise<never>((_, reject) => { rejectAbort = reject; });
  // Attach a handler now: a signal/timeout may arrive while replica-set startup is pending.
  abort.catch(() => undefined);
  const stop = (reason: string) => rejectAbort(new Error(reason));
  const onSigint = () => stop("verifier interrupted by SIGINT");
  const onSigterm = () => stop("verifier interrupted by SIGTERM");
  process.once("SIGINT", onSigint);
  process.once("SIGTERM", onSigterm);
  const timer = setTimeout(() => stop(`verifier timed out after ${timeoutMs}ms`), timeoutMs);
  timer.unref();

  let rs: InstanceType<typeof MongoMemoryReplSet> | undefined;
  let rsCreation: Promise<InstanceType<typeof MongoMemoryReplSet>> | undefined;
  let verifierDb = "";
  let client: InstanceType<typeof MongoClient> | undefined;
  let projectionClient: InstanceType<typeof MongoClient> | undefined;
  const children = new Set<ChildProcess>();
  const bounded = <T>(work: Promise<T>): Promise<T> => Promise.race([work, abort]);
  const spawnWorker = (): Promise<void> => {
    const child = spawn(process.execPath, ["--import", "tsx", import.meta.filename, "worker", rs!.getUri(), verifierDb, "100-way", "50"], { stdio: "inherit" });
    children.add(child);
    // Completion/error listeners are installed synchronously with spawn, before another child is started.
    return new Promise<void>((resolve, reject) => {
      child.once("error", reject);
      child.once("exit", (code, signal) => {
        children.delete(child);
        if (code === 0) resolve();
        else reject(new Error(`worker exited code=${String(code)} signal=${String(signal)}`));
      });
    });
  };

  try {
    rsCreation = MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: "wiredTiger" } });
    rs = await bounded(rsCreation);
    client = new MongoClient(rs.getUri());
    await bounded(client.connect());
    verifierDb = `s1_g1_${process.pid}`;
    const repo = new MongoPersistentMutationRepository(client, verifierDb);
    await bounded(repo.migrate({ apply: true }));

    await bounded(Promise.all([spawnWorker(), spawnWorker()]).then(() => undefined));
    const receipts = await bounded(repo.db.collection(W0E_COLLECTIONS.receipts).find({ idempotencyKey: "100-way" }).toArray());
    if (receipts.length !== 1) throw new Error(`cross-process winners=${receipts.length}`);

    const matrix: Array<{ actors: number; backlog: number; processed: number }> = [];
    for (const actors of [1, 3, 10, 100]) for (const backlog of [100, 1000]) {
      const projector = `matrix-${actors}-${backlog}`;
      const docs = Array.from({ length: backlog }, (_, i) => ({
        projector, sourceEventId: `${actors}-${i % actors}-${backlog}-${i}`, cursor: i,
        actorIds: [i % actors], body: { index: i }, policyRevision: 1, state: "queued",
      }));
      for (let i = 0; i < docs.length; i += 1000)
        await bounded(repo.db.collection(W0E_COLLECTIONS.outbox).insertMany(docs.slice(i, i + 1000)));
      let processed = 0;
      while (processed < backlog) {
        // Recreate the repository wrapper every batch to exercise restart recovery from Mongo authority.
        const restarted = new MongoPersistentMutationRepository(client, verifierDb);
        const batch = await bounded(restarted.reconcile(20));
        if (!batch.processed) break;
        processed += batch.processed;
      }
      if (processed !== backlog) throw new Error(`matrix ${actors}x${backlog}: processed=${processed}`);
      const checkpoint = await bounded(repo.db.collection(W0E_COLLECTIONS.checkpoints).findOne({ projector }));
      if (checkpoint?.cursor !== backlog - 1) throw new Error(`matrix ${actors}x${backlog}: checkpoint=${String(checkpoint?.cursor)}`);
      matrix.push({ actors, backlog, processed });
    }
    projectionClient = new MongoClient(rs.getUri());
    await bounded(projectionClient.connect());
    const concurrentRepo = new MongoPersistentMutationRepository(projectionClient, verifierDb);
    const projectionRaces: Array<{ trial: number; dispatched: number }> = [];
    for (let trial = 0; trial < 20; trial++) {
      const projector = `dual-repo-${trial}`;
      await bounded(repo.db.collection(W0E_COLLECTIONS.outbox).insertMany(
        Array.from({ length: 20 }, (_, cursor) => ({
          projector, sourceEventId: `${projector}-${cursor}`, cursor, actorIds: [trial],
          body: { trial, cursor }, policyRevision: 1, state: "queued",
        })),
      ));
      const [a, b] = await bounded(Promise.all([repo.reconcile(20), concurrentRepo.reconcile(20)]));
      if (a.needsAttention + b.needsAttention !== 0)
        throw new Error(`dual repo trial ${trial}: false gap`);
      const dispatched = await bounded(repo.db.collection(W0E_COLLECTIONS.outbox).countDocuments({ projector, state: "dispatched" }));
      const attention = await bounded(repo.db.collection(W0E_COLLECTIONS.outbox).countDocuments({ projector, state: "needs_attention" }));
      const knowledge = await bounded(repo.db.collection(W0E_COLLECTIONS.knowledge).countDocuments({ actorId: trial, sourceEventId: { $regex: `^${projector}-` } }));
      const checkpoint = await bounded(repo.db.collection(W0E_COLLECTIONS.checkpoints).findOne({ projector }));
      if (dispatched !== 20 || attention !== 0 || knowledge !== 20 || checkpoint?.cursor !== 19)
        throw new Error(`dual repo trial ${trial}: dispatched=${dispatched} attention=${attention} knowledge=${knowledge} checkpoint=${String(checkpoint?.cursor)}`);
      projectionRaces.push({ trial, dispatched });
    }
    if (await bounded(repo.providerAuditCount()) !== 0) throw new Error("reconciliation called provider");
    console.log(JSON.stringify({ crossProcessAttempts: 100, winners: 1, matrix, projectionRaces, providerAttempts: 0 }, null, 2));
  } finally {
    clearTimeout(timer);
    process.off("SIGINT", onSigint);
    process.off("SIGTERM", onSigterm);
    for (const child of children) child.kill("SIGTERM");
    await Promise.allSettled([...children].map((child) => new Promise<void>((resolve) => {
      if (child.exitCode !== null || child.signalCode !== null) return resolve();
      const killTimer = setTimeout(() => { child.kill("SIGKILL"); resolve(); }, 2_000);
      child.once("exit", () => { clearTimeout(killTimer); resolve(); });
    })));
    if (projectionClient) await projectionClient.close().catch(() => undefined);
    if (client) await client.close().catch(() => undefined);
    // If timeout/signal won during startup, creation is not cancellable; await and stop it here.
    if (!rs && rsCreation) rs = await rsCreation.catch(() => undefined);
    if (rs) await rs.stop().catch(() => undefined);
  }
}
