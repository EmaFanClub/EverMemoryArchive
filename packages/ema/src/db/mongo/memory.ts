/**
 * In-memory MongoDB implementation for development and testing.
 * Uses mongodb-memory-server to provide a MongoDB instance in memory.
 */

import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { MongoMemoryServer } from "mongodb-memory-server";
import { MongoClient, type Db } from "mongodb";
import type { CreateMongoArgs } from "./base";
import { Mongo } from "./base";

/**
 * In-memory MongoDB implementation
 * Uses mongodb-memory-server for development and testing environments
 */
export class MemoryMongo extends Mongo {
  readonly isSnapshotSupported: boolean = true;

  private mongoServer?: MongoMemoryServer;
  private client?: MongoClient;
  private connectionUri?: string;
  private ownsMongoServer = false;
  private readonly dbPath?: string;

  /**
   * Creates a new MemoryMongo instance
   * @param args - Arguments for creating a MemoryMongo instance
   */
  constructor({ dbName = "ema", dbPath }: CreateMongoArgs) {
    super(dbName);
    this.dbPath = dbPath;
  }

  /**
   * Connects to the in-memory MongoDB instance
   * Creates a new MongoMemoryServer if not already started
   * @returns Promise resolving when connection is established
   */
  async connect(): Promise<void> {
    if (this.client) {
      return;
    }

    let mongoServer: MongoMemoryServer | undefined;
    let client: MongoClient | undefined;

    try {
      if (this.dbPath) {
        await mkdir(this.dbPath, { recursive: true });
        const running = await connectToRunningPersistentMongo(
          this.dbPath,
          this.dbName,
        );
        if (running) {
          client = running.client;
          this.client = running.client;
          this.connectionUri = running.uri;
          this.ownsMongoServer = false;
          return;
        }
      }
      mongoServer = await MongoMemoryServer.create({
        instance: {
          port: 0,
          ...(this.dbPath
            ? { dbPath: this.dbPath, storageEngine: "wiredTiger" }
            : {}),
        },
      });
      const uri = mongoServer.getUri();
      client = new MongoClient(uri);
      await client.connect();

      this.mongoServer = mongoServer;
      this.client = client;
      this.connectionUri = mongoServer.getUri(this.dbName);
      this.ownsMongoServer = true;
    } catch (error) {
      if (client) {
        try {
          await client.close();
        } catch {
          // ignore close errors during cleanup
        }
      }

      if (mongoServer) {
        try {
          await mongoServer.stop();
        } catch {
          // ignore stop errors during cleanup
        }
      }

      this.client = undefined;
      this.connectionUri = undefined;
      this.mongoServer = undefined;
      this.ownsMongoServer = false;

      throw error;
    }
  }

  /**
   * Gets the MongoDB client instance
   * @returns The MongoDB client instance
   * @throws Error if not connected
   */
  getClient(): MongoClient {
    if (!this.client) {
      throw new Error("MongoDB not connected. Call connect() first.");
    }
    return this.client;
  }

  /**
   * Gets the MongoDB connection URI.
   * @returns The MongoDB connection URI
   * @throws Error if not connected
   */
  getUri(): string {
    if (!this.connectionUri) {
      throw new Error("MongoDB not connected. Call connect() first.");
    }
    return this.connectionUri;
  }

  /**
   * Closes the MongoDB connection and stops the in-memory server
   * @returns Promise resolving when connection is closed and server is stopped
   */
  async close(): Promise<void> {
    if (this.client) {
      await this.client.close();
      this.client = undefined;
      this.connectionUri = undefined;
    }
    if (this.mongoServer && this.ownsMongoServer) {
      await this.mongoServer.stop({
        doCleanup: !this.dbPath,
        force: false,
      });
    }
    this.mongoServer = undefined;
    this.ownsMongoServer = false;
  }
}

/**
 * Reconnects to an already-running persistent development mongod after the
 * application process was restarted without getting a chance to stop it.
 * The process is accepted only when its command line points at the exact same
 * database directory; arbitrary processes referenced by a stale lock file are
 * never contacted.
 */
async function connectToRunningPersistentMongo(
  dbPath: string,
  dbName: string,
): Promise<{ client: MongoClient; uri: string } | undefined> {
  if (process.platform !== "linux") {
    return undefined;
  }

  try {
    const lock = await readFile(path.join(dbPath, "mongod.lock"), "utf8");
    const pid = Number.parseInt(lock.trim(), 10);
    if (!Number.isSafeInteger(pid) || pid <= 0) {
      return undefined;
    }

    const commandLine = (
      await readFile(`/proc/${pid}/cmdline`, "utf8")
    ).split("\0");
    const executable = path.basename(commandLine[0] ?? "");
    const port = readCommandLineOption(commandLine, "--port");
    const processDbPath = readCommandLineOption(commandLine, "--dbpath");
    if (
      !executable.startsWith("mongod") ||
      !port ||
      !processDbPath ||
      path.resolve(processDbPath) !== path.resolve(dbPath)
    ) {
      return undefined;
    }

    const numericPort = Number.parseInt(port, 10);
    if (
      !Number.isSafeInteger(numericPort) ||
      numericPort < 1 ||
      numericPort > 65535
    ) {
      return undefined;
    }

    const uri = buildLocalMongoUri(numericPort, dbName);
    const client = new MongoClient(uri, { serverSelectionTimeoutMS: 2_000 });
    try {
      await client.connect();
      await client.db("admin").command({ ping: 1 });
      return { client, uri };
    } catch {
      await client.close().catch(() => undefined);
      return undefined;
    }
  } catch {
    return undefined;
  }
}

function buildLocalMongoUri(port: number, dbName: string) {
  return `mongodb://127.0.0.1:${port}/${encodeURIComponent(dbName)}`;
}

function readCommandLineOption(args: string[], option: string) {
  const index = args.indexOf(option);
  return index >= 0 ? args[index + 1] : undefined;
}
