import { afterEach, beforeEach, describe, expect, test } from "vitest";
import * as lancedb from "@lancedb/lancedb";
import * as nodeFs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import {
  DBService,
  createMongo,
  getLanceDbDirectory,
  prepareLanceDbDirectory,
  type Mongo,
} from "..";
import { createBootstrapConfig, GlobalConfig } from "../../config/index";
import { MemFs } from "../../shared/fs";
import {
  createTestGlobalConfigRecord,
  loadTestGlobalConfig,
} from "../../config/tests/helpers";

describe("DBService", () => {
  let fs: MemFs;
  let mongo: Mongo;
  let lance: lancedb.Connection;
  let dbService: DBService;

  beforeEach(async () => {
    fs = await loadTestGlobalConfig();
    mongo = await createMongo("", "db_service_test", "memory");
    await mongo.connect();
    lance = await lancedb.connect("memory://ema-db-service");
    dbService = DBService.createSync(fs, mongo, lance);
  });

  afterEach(async () => {
    await mongo.close();
    await lance.close();
  });

  test("creates indices without throwing", async () => {
    await expect(dbService.createIndices()).resolves.toBeUndefined();
  });

  test("creates and resolves conversations by session", async () => {
    const conversation = await dbService.createConversation(
      1,
      "web-chat-1",
      "Default",
      "测试会话",
      false,
    );

    expect(conversation).toMatchObject({
      actorId: 1,
      session: "web-chat-1",
      name: "Default",
      description: "测试会话",
      allowProactive: false,
    });

    const fetched = await dbService.getConversationBySession(1, "web-chat-1");
    expect(fetched).toMatchObject({
      id: conversation.id,
      actorId: 1,
      session: "web-chat-1",
    });
  });

  test("normalizes legacy actor LLM override when resolving runtime config", async () => {
    await mongo
      .getDb()
      .collection("actors")
      .insertOne({
        id: 1,
        roleId: 1,
        enabled: true,
        llmConfig: {
          provider: "google",
          openai: {
            mode: "responses",
            model: "gpt-5.5",
            baseUrl: "https://api.openai.com/v1",
            apiKey: "sk-legacy",
          },
          google: {
            model: "gemini-3.1-pro-preview",
            baseUrl: " https://generativelanguage.googleapis.com ",
            apiKey: " gemini-key ",
            useVertexAi: false,
            project: "",
            location: "",
            credentialsFile: "",
          },
        },
      });

    await expect(dbService.getActorLLMConfig(1)).resolves.toEqual({
      model: "gemini-3.1-pro-preview",
      baseUrl: "https://generativelanguage.googleapis.com",
      apiKey: "gemini-key",
    });
  });

  test("snapshots and restores managed collections", async () => {
    await dbService.roleDB.upsertRole({
      id: 1,
      name: "EMA",
      prompt: "role-book",
    });
    await dbService.characterDB.createRevision({
      actorId: 1,
      revisionId: "rev-1",
      schemaVersion: 1,
      status: "published",
      source: "user",
      blueprint: {
        identity: {
          canonicalName: "EMA",
          aliases: [],
          nature: "unknown",
          selfDefinition: "role-book",
          immutableFacts: [],
          canonicalBackground: [],
          identityBoundaries: [],
          continuity: "original",
        },
        dialogue: {
          verbosity: 0.5,
          directness: 0.5,
          playfulness: 0.5,
          emotionalExpressiveness: 0.5,
          questionRate: 0.5,
          initiative: 0.5,
          messageSplitPreference: 0.5,
          vocabularyHints: [],
          signaturePatterns: [],
          avoidedPatterns: [],
          dialogueExamples: [],
        },
        lifeSeed: { interests: [] },
        provenance: [],
      },
    });
    await dbService.relationshipDB.appendRelationshipEvent({
      actorId: 1,
      personId: "user:1",
      type: "trust",
      summary: "记得",
      emotionalMeaning: "信任",
      actorInterpretation: "重要",
      confidence: 1,
      occurredAt: 1,
      sourceMessageIds: [1],
      idempotencyKey: "event-1",
      schemaVersion: 1,
    });

    const result = await dbService.snapshot("db-service-snapshot");
    expect(result.fileName).toBe(
      path.join(
        GlobalConfig.paths.dataRoot,
        "mongo-snapshots",
        "db-service-snapshot.json",
      ),
    );

    await mongo.restoreFromSnapshot({ roles: [] });
    expect(await dbService.roleDB.listRoles()).toEqual([]);

    const restored = await dbService.restoreFromSnapshot("db-service-snapshot");
    expect(restored).toBe(true);
    expect(await dbService.roleDB.listRoles()).toMatchObject([
      {
        id: 1,
        name: "EMA",
        prompt: "role-book",
      },
    ]);
    expect(await dbService.characterDB.getRevision(1, "rev-1")).not.toBeNull();
    expect(
      await dbService.relationshipDB.listRelationshipEvents({
        actorId: 1,
        personId: "user:1",
      }),
    ).toHaveLength(1);
  });
});

describe("DBService LanceDB directory", () => {
  let dataRoot: string;

  beforeEach(async () => {
    dataRoot = await nodeFs.mkdtemp(path.join(os.tmpdir(), "ema-lancedb-"));
  });

  afterEach(async () => {
    GlobalConfig.resetForTests();
    await nodeFs.rm(dataRoot, { recursive: true, force: true });
  });

  test("uses the data root LanceDB directory without resetting in dev", async () => {
    await loadGlobalConfigForLanceTest("dev", dataRoot);
    const directory = getLanceDbDirectory();
    const sentinel = path.join(directory, "sentinel.txt");
    await nodeFs.mkdir(directory, { recursive: true });
    await nodeFs.writeFile(sentinel, "stale", "utf8");

    const result = await prepareLanceDbDirectory();

    expect(result).toEqual({
      directory: path.join(dataRoot, "lancedb"),
      reset: false,
    });
    await expect(nodeFs.readFile(sentinel, "utf8")).resolves.toBe("stale");
  });

  test("uses the data root LanceDB directory without resetting in prod", async () => {
    await loadGlobalConfigForLanceTest("prod", dataRoot);
    const directory = getLanceDbDirectory();
    const sentinel = path.join(directory, "sentinel.txt");
    await nodeFs.mkdir(directory, { recursive: true });
    await nodeFs.writeFile(sentinel, "keep", "utf8");

    const result = await prepareLanceDbDirectory();

    expect(result).toEqual({
      directory: path.join(dataRoot, "lancedb"),
      reset: false,
    });
    await expect(nodeFs.readFile(sentinel, "utf8")).resolves.toBe("keep");
  });
});

async function loadGlobalConfigForLanceTest(
  mode: "dev" | "prod",
  dataRoot: string,
): Promise<void> {
  GlobalConfig.resetForTests();
  const fs = new MemFs();
  await GlobalConfig.load(fs, {
    bootstrap: createBootstrapConfig({
      mode,
      dataRoot,
      ...(mode === "dev"
        ? { mongoKind: "memory" as const }
        : { mongoUri: "mongodb://127.0.0.1:27017" }),
    }),
  });
  GlobalConfig.applyRecord(createTestGlobalConfigRecord());
}
