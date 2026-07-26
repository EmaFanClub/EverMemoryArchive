import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import { MongoMemoryServer } from "mongodb-memory-server";
import { MongoClient, type Document } from "mongodb";

interface G2MongoRuntimeRecord {
  schemaVersion: 1;
  runIdHash: string;
  replSetName: string;
  host: "127.0.0.1";
  port: number;
  dbPathHash: string;
  recordHash: string;
}

export interface G2MongoRuntime {
  readonly uri: string;
  readonly port: number;
  readonly replSetName: string;
  stop(): Promise<void>;
}

/**
 * Starts a stage-scoped, isolated mongod while retaining its WiredTiger data and
 * replica-set identity between CLI invocations. No daemon is left behind.
 *
 * A previous runner selected a different ephemeral port on every invocation.
 * This owner also repairs that one-member configuration, through a direct
 * connection, before waiting for PRIMARY; no data export or ledger reset occurs.
 */
export async function startPersistentG2Mongo(
  runDir: string,
  runId: string,
): Promise<G2MongoRuntime> {
  const root = path.resolve(runDir);
  const dbPath = path.join(root, "mongodb");
  const lockPath = path.join(root, ".mongodb-stage-owner");
  await fs.mkdir(dbPath, { recursive: true, mode: 0o700 });
  await acquireOwnerLock(lockPath);

  let server: MongoMemoryServer | undefined;
  try {
    const record = await loadOrCreateRecord(root, dbPath, runId);
    server = new MongoMemoryServer({
      instance: {
        dbPath,
        port: record.port,
        ip: record.host,
        replSet: record.replSetName,
        storageEngine: "wiredTiger",
      },
    });
    // MongoMemoryServer.create calls start(false), which treats the persisted
    // port only as a hint and can silently choose another port on every CLI.
    await server.start(true);
    const directUri = `mongodb://${record.host}:${record.port}/?directConnection=true`;
    const direct = new MongoClient(directUri, { serverSelectionTimeoutMS: 10_000 });
    await direct.connect();
    try {
      await ensureSingleMemberConfig(direct, record);
      await waitForPrimary(direct);
    } finally {
      await direct.close();
    }
    const uri = `mongodb://${record.host}:${record.port}/?replicaSet=${encodeURIComponent(record.replSetName)}`;
    let stopped = false;
    return {
      uri,
      port: record.port,
      replSetName: record.replSetName,
      async stop() {
        if (stopped) return;
        stopped = true;
        try {
          await server!.stop({ doCleanup: false, force: false });
        } finally {
          await fs.rm(lockPath, { recursive: true, force: true });
        }
      },
    };
  } catch (error) {
    if (server) await server.stop({ doCleanup: false, force: false }).catch(() => false);
    await fs.rm(lockPath, { recursive: true, force: true });
    throw error;
  }
}

async function ensureSingleMemberConfig(
  client: MongoClient,
  record: G2MongoRuntimeRecord,
): Promise<void> {
  const admin = client.db("admin");
  const host = `${record.host}:${record.port}`;
  try {
    const current = (await admin.command({ replSetGetConfig: 1 })) as {
      config: Document & { version: number; _id: string; members: Document[] };
    };
    const config = current.config;
    const alreadyStable =
      config._id === record.replSetName &&
      config.members.length === 1 &&
      config.members[0]?.host === host;
    if (alreadyStable) return;
    if (config._id !== record.replSetName)
      throw new Error("G2 Mongo replica-set identity drift");
    await admin.command({
      replSetReconfig: {
        ...config,
        version: config.version + 1,
        members: [{ _id: 0, host }],
      },
      force: true,
    });
  } catch (error) {
    const codeName = (error as { codeName?: string }).codeName;
    const code = (error as { code?: number }).code;
    if (codeName !== "NotYetInitialized" && code !== 94) throw error;
    await admin.command({
      replSetInitiate: {
        _id: record.replSetName,
        members: [{ _id: 0, host }],
        settings: { electionTimeoutMillis: 500 },
      },
    });
  }
}

async function waitForPrimary(client: MongoClient): Promise<void> {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    const hello = await client.db("admin").command({ hello: 1 });
    if (hello.isWritablePrimary === true) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("G2 isolated Mongo did not become PRIMARY");
}

async function loadOrCreateRecord(
  root: string,
  dbPath: string,
  runId: string,
): Promise<G2MongoRuntimeRecord> {
  const file = path.join(root, "mongodb-runtime-v1.json");
  const runIdHash = sha256(runId);
  const dbPathHash = sha256(dbPath);
  try {
    const parsed = JSON.parse(await fs.readFile(file, "utf8")) as G2MongoRuntimeRecord;
    const { recordHash, ...unsigned } = parsed;
    if (
      parsed.schemaVersion !== 1 ||
      parsed.runIdHash !== runIdHash ||
      parsed.dbPathHash !== dbPathHash ||
      parsed.host !== "127.0.0.1" ||
      !Number.isSafeInteger(parsed.port) ||
      parsed.port < 1024 ||
      parsed.port > 65535 ||
      recordHash !== sha256(JSON.stringify(unsigned))
    ) throw new Error("G2 Mongo runtime record integrity/binding failure");
    return parsed;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  const unsigned = {
    schemaVersion: 1 as const,
    runIdHash,
    replSetName: `g2-${runIdHash.slice(0, 20)}`,
    host: "127.0.0.1" as const,
    port: await allocateLoopbackPort(),
    dbPathHash,
  };
  const record = { ...unsigned, recordHash: sha256(JSON.stringify(unsigned)) };
  await writeAtomic(file, record);
  return record;
}

async function acquireOwnerLock(lockPath: string): Promise<void> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      await fs.mkdir(lockPath, { mode: 0o700 });
      await writeAtomic(path.join(lockPath, "owner.json"), { pid: process.pid });
      return;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      const owner: { pid?: number } = await fs
        .readFile(path.join(lockPath, "owner.json"), "utf8")
        .then((raw) => JSON.parse(raw) as { pid?: number })
        .catch(() => ({}));
      if (owner.pid && processExists(owner.pid))
        throw new Error("another G2 stage owns the isolated Mongo data directory");
      // A CLI crash may leave only the mkdir lock. Reclaim it without touching
      // Mongo data; an unparseable owner fails closed rather than risking overlap.
      if (!Number.isSafeInteger(owner.pid) || owner.pid! <= 0)
        throw new Error("G2 Mongo owner lock integrity failure");
      await fs.rm(lockPath, { recursive: true, force: true });
    }
  }
  throw new Error("failed to acquire G2 Mongo owner lock");
}

function processExists(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

async function allocateLoopbackPort(): Promise<number> {
  const server = net.createServer();
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("failed to allocate Mongo port");
  const port = address.port;
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  return port;
}

async function writeAtomic(file: string, value: unknown): Promise<void> {
  const temporary = `${file}.${process.pid}.tmp`;
  await fs.writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600, flag: "wx" });
  await fs.rename(temporary, file);
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}
