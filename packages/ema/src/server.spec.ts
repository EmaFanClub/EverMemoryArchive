import path from "node:path";

import { afterEach, expect, test, describe, vi } from "vitest";
import * as lancedb from "@lancedb/lancedb";

import { Server } from "./server";
import { MemFs } from "./shared/fs";
import { createMongo, DBService, type Mongo } from "./db";
import { AgendaScheduler } from "./scheduler";
import { MemoryManager } from "./memory/manager";
import { Gateway } from "./gateway";
import { ActorRegistry } from "./actor";
import { PromptStore } from "./prompts/loader";
import { buildSession, ChannelRegistry } from "./channel";
import {
  createTestActorFixture,
  loadTestGlobalConfig,
} from "./config/tests/helpers";
import { createBootstrapConfig, GlobalConfig } from "./config/index";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const createServerForTest = async (
  fs: MemFs,
  mongo: Mongo,
  lance: lancedb.Connection,
) => {
  await loadTestGlobalConfig(fs);
  const server = new (Server as any)() as Server;
  (server as any).fs = fs;
  server.dbService = DBService.createSync(fs, mongo, lance);
  server.actorRegistry = new ActorRegistry(server);
  server.gateway = new Gateway(server);
  server.promptStore = new PromptStore();
  server.memoryManager = new MemoryManager(server);
  return server;
};

describe("Server", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    GlobalConfig.resetForTests();
  });

  test("system prompt injects conversation map and current conversation", async () => {
    const fs = new MemFs();
    const mongo = await createMongo("", "test_prompt_conversation", "memory");
    await mongo.connect();
    const lance = await lancedb.connect("memory://ema-prompt-conversation");
    const server = await createServerForTest(fs, mongo, lance);
    try {
      const conversation = await createTestActorFixture(server.dbService);
      expect(conversation?.id).toBeTypeOf("number");
      await server.dbService.createConversation(
        1,
        buildSession("qq", "group", "123456"),
        "小群",
        "日常闲聊群，可以偶尔冒泡。",
        false,
      );

      const prompt = await server.memoryManager.buildSystemPromptForChat(
        1,
        conversation!.id!,
      );
      expect(prompt).not.toContain("# 思考方式（Thinking）");
      expect(prompt).toContain("# 固定身份（Identity Anchor）");
      expect(prompt).toContain("正式名称：苍星怜");
      expect(prompt).toMatch(/身份版本：char-[a-f0-9]{16}/);
      expect(prompt).toContain("# 会话心理连续性（Conversation State）");
      expect(prompt).toContain("# 对话（Conversation）");
      expect(prompt).toContain("## 会话列表");
      expect(prompt).toContain(
        "- 和alice的网页聊天｜私聊｜session：web-chat-1｜主动联系：允许",
      );
      expect(prompt).toContain(
        "- 小群｜群聊｜session：qq-group-123456｜主动联系：禁止",
      );
      expect(prompt).toContain("日常闲聊群，可以偶尔冒泡。");
      expect(prompt).toContain(
        "## 当前会话：和alice的网页聊天｜私聊｜session：web-chat-1",
      );
    } finally {
      await mongo.close();
      await lance.close();
    }
  });

  test("system prompt should include actor schedules", async () => {
    const fs = new MemFs();
    const mongo = await createMongo("", "test_prompt_schedule", "memory");
    await mongo.connect();
    const lance = await lancedb.connect("memory://ema-prompt-schedule");
    const server = await createServerForTest(fs, mongo, lance);
    server.scheduler = await AgendaScheduler.create(mongo, {
      processEvery: 20,
    });
    try {
      const conversation = await createTestActorFixture(server.dbService);
      expect(conversation?.id).toBeTypeOf("number");

      await server.getActorScheduler(1).add([
        {
          task: "wake",
          interval: "0 8 * * *",
        },
        {
          type: "once",
          task: "chat",
          runAt: Date.now() + 60_000,
          summary: "问问最近过得怎么样",
          prompt:
            "完整任务说明：问问最近过得怎么样，并根据当时状态决定是否继续聊。",
          conversationId: conversation!.id!,
        },
        {
          task: "focus",
          conversationId: conversation!.id!,
        },
      ]);
      await server.scheduler.schedule({
        name: "actor_background",
        runAt: Date.now() + 120_000,
        data: {
          actorId: 1,
          task: "activity",
          prompt: "旧格式日程没有摘要时使用完整任务说明回退",
        },
      });

      const prompt = await server.memoryManager.buildSystemPromptForChat(
        1,
        conversation!.id!,
      );
      expect(prompt).toContain("# 日程（Schedule）");
      expect(prompt).toContain("## 未来日程");
      expect(prompt).toMatch(
        /- id=[^｜\n]+｜\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}｜chat｜session=web-chat-1｜问问最近过得怎么样/,
      );
      expect(prompt).toContain("## 周期日程");
      expect(prompt).toMatch(
        /- id=[^｜\n]+｜下次 [^｜\n]+｜wake｜周期：0 8 \* \* \*/,
      );
      expect(prompt).toContain("## 关注会话");
      expect(prompt).toMatch(
        /- id=[^｜\n]+｜下次 [^｜\n]+｜focus｜session=web-chat-1｜周期：5min/,
      );
      expect(prompt).toMatch(
        /- id=[^｜\n]+｜\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}｜activity｜旧格式日程没有摘要时使用完整任务说明回退/,
      );
      expect(prompt).not.toContain(
        "完整任务说明：问问最近过得怎么样，并根据当时状态决定是否继续聊。",
      );
    } finally {
      await server.scheduler.stop();
      await mongo.close();
      await lance.close();
    }
  });

  test("background system prompt includes conversation map without current conversation", async () => {
    const fs = new MemFs();
    const mongo = await createMongo("", "test_prompt_background", "memory");
    await mongo.connect();
    const lance = await lancedb.connect("memory://ema-prompt-background");
    const server = await createServerForTest(fs, mongo, lance);
    try {
      const conversation = await createTestActorFixture(server.dbService);
      expect(conversation?.id).toBeTypeOf("number");

      const detachedPrompt =
        await server.memoryManager.buildSystemPromptForBackground(1);
      expect(detachedPrompt).not.toContain("# 思考方式（Thinking）");
      expect(detachedPrompt).toContain("# 固定身份（Identity Anchor）");
      expect(detachedPrompt).toContain("正式名称：苍星怜");
      expect(detachedPrompt).toContain("# 对话（Conversation）");
      expect(detachedPrompt).toContain(
        "- 和alice的网页聊天｜私聊｜session：web-chat-1｜主动联系：允许",
      );
      expect(detachedPrompt).toContain("## 当前会话：None.");

      const conversationPrompt =
        await server.memoryManager.buildSystemPromptForBackground(1, {
          conversationId: conversation!.id!,
          bufferMessages: [],
        });
      expect(conversationPrompt).toContain("# 对话（Conversation）");
      expect(conversationPrompt).toContain(
        "## 当前会话：和alice的网页聊天｜私聊｜session：web-chat-1",
      );
    } finally {
      await mongo.close();
      await lance.close();
    }
  });

  test("rolls back a started channel before boot failure is rejected", async () => {
    const fs = new MemFs();
    const bootstrap = createBootstrapConfig({
      mode: "test",
      mongoKind: "memory",
    });
    let activeWriters = 0;
    let maxActiveWriters = 0;
    const cleanupGate = deferred<void>();
    const scheduler = { stop: vi.fn(async () => {}) };
    const mongoClose = vi.fn(async () => {});
    const lanceClose = vi.fn(async () => {
      await cleanupGate.promise;
    });
    const dbService = {
      createIndices: vi.fn(async () => {}),
      longTermMemoryDB: {
        ensureVectorIndex: vi.fn(async () => ({ state: "ready" })),
      },
      mongo: { close: mongoClose },
      lancedb: { close: lanceClose },
    };

    vi.spyOn(Server.prototype, "initializeStorage").mockImplementation(
      async function (this: Server) {
        this.dbService = dbService as never;
      },
    );
    vi.spyOn(
      Server.prototype,
      "restoreDevelopmentDataIfNeeded",
    ).mockResolvedValue(false);
    vi.spyOn(Server.prototype, "loadGlobalConfig").mockResolvedValue(true);
    vi.spyOn(Server.prototype, "start").mockImplementation(async function (
      this: Server,
    ) {
      this.scheduler = scheduler as never;
      this.gateway = new Gateway(this);
      this.actorRegistry = new ActorRegistry(this);
      activeWriters += 1;
      maxActiveWriters = Math.max(maxActiveWriters, activeWriters);
      throw new Error("boot failed");
    });
    const closeChannels = vi
      .spyOn(ChannelRegistry.prototype, "closeAll")
      .mockImplementation(async () => {
        activeWriters -= 1;
      });

    const startup = Server.create(fs, { bootstrap });
    let rejected = false;
    void startup.catch(() => {
      rejected = true;
    });

    await vi.waitFor(() => expect(lanceClose).toHaveBeenCalledTimes(1));
    expect(rejected).toBe(false);
    expect(activeWriters).toBe(0);
    expect(maxActiveWriters).toBe(1);
    expect(scheduler.stop).toHaveBeenCalledTimes(1);
    expect(closeChannels).toHaveBeenCalledTimes(1);
    expect(mongoClose).toHaveBeenCalledTimes(1);

    cleanupGate.resolve();
    await expect(startup).rejects.toThrow("boot failed");
  });

  test("stop is idempotent and concurrent callers share complete cleanup", async () => {
    const server = new (Server as any)() as Server;
    const schedulerGate = deferred<void>();
    const schedulerStop = vi.fn(async () => schedulerGate.promise);
    const disposeActors = vi.fn(async () => {});
    const closeChannels = vi.fn(async () => {});
    const mongoClose = vi.fn(async () => {});
    const lanceClose = vi.fn(async () => {});
    server.scheduler = { stop: schedulerStop } as never;
    server.actorRegistry = { disposeAll: disposeActors } as never;
    server.gateway = {
      channelRegistry: { closeAll: closeChannels },
    } as never;
    server.dbService = {
      mongo: { close: mongoClose },
      lancedb: { close: lanceClose },
    } as never;

    const first = server.stop();
    const second = server.stop();
    await vi.waitFor(() => expect(schedulerStop).toHaveBeenCalledTimes(1));
    expect(disposeActors).toHaveBeenCalledTimes(1);
    expect(closeChannels).toHaveBeenCalledTimes(1);
    expect(mongoClose).toHaveBeenCalledTimes(1);
    expect(lanceClose).toHaveBeenCalledTimes(1);

    schedulerGate.resolve();
    await Promise.all([first, second]);
    await server.stop();

    expect(schedulerStop).toHaveBeenCalledTimes(1);
    expect(disposeActors).toHaveBeenCalledTimes(1);
    expect(closeChannels).toHaveBeenCalledTimes(1);
    expect(mongoClose).toHaveBeenCalledTimes(1);
    expect(lanceClose).toHaveBeenCalledTimes(1);
  });

  test.each([
    ["scheduler", "sync"],
    ["actors", "async"],
    ["channels", "sync"],
    ["index", "async"],
    ["mongo", "sync"],
    ["lance", "async"],
  ] as const)(
    "isolates %s %s cleanup failure and waits for every lifecycle item",
    async (failedName, failureKind) => {
      const server = new (Server as any)() as Server;
      const calls: string[] = [];
      const cleanup = (name: string) => () => {
        calls.push(name);
        if (name !== failedName) return Promise.resolve();
        const error = new Error(`${name} cleanup failed`);
        if (failureKind === "sync") throw error;
        return Promise.reject(error);
      };
      server.scheduler = { stop: cleanup("scheduler") } as never;
      server.actorRegistry = { disposeAll: cleanup("actors") } as never;
      server.gateway = {
        channelRegistry: { closeAll: cleanup("channels") },
      } as never;
      (server as any).backgroundTasks.add(
        Promise.resolve().then(cleanup("index")),
      );
      server.dbService = {
        mongo: { close: cleanup("mongo") },
        lancedb: { close: cleanup("lance") },
      } as never;

      const rejection = server.stop().catch((error) => error);
      const error = await rejection;

      expect(calls).toEqual(
        expect.arrayContaining([
          "scheduler",
          "actors",
          "channels",
          "index",
          "mongo",
          "lance",
        ]),
      );
      expect(calls).toHaveLength(6);
      expect(error).toBeInstanceOf(AggregateError);
      expect((error as AggregateError).errors).toEqual([
        expect.objectContaining({ message: `${failedName} cleanup failed` }),
      ]);
      await expect(server.stop()).rejects.toBe(error);
      expect(calls).toHaveLength(6);
    },
  );

  test("startup rollback preserves startup error as cause and flattens cleanup errors", async () => {
    const startupError = new Error("startup original");
    const schedulerError = new Error("scheduler cleanup");
    const mongoError = new Error("mongo cleanup");
    const fs = new MemFs();
    vi.spyOn(Server.prototype, "initializeStorage").mockImplementation(
      async function (this: Server) {
        this.dbService = {
          createIndices: vi.fn(async () => {}),
          longTermMemoryDB: { ensureVectorIndex: vi.fn() },
          mongo: { close: () => { throw mongoError; } },
          lancedb: { close: vi.fn(async () => {}) },
        } as never;
      },
    );
    vi.spyOn(Server.prototype, "restoreDevelopmentDataIfNeeded").mockResolvedValue(false);
    vi.spyOn(Server.prototype, "loadGlobalConfig").mockResolvedValue(true);
    vi.spyOn(Server.prototype, "start").mockImplementation(async function (this: Server) {
      this.scheduler = { stop: () => { throw schedulerError; } } as never;
      throw startupError;
    });

    const error = await Server.create(fs, {
      bootstrap: createBootstrapConfig({ mode: "test", mongoKind: "memory" }),
    }).catch((reason) => reason);
    expect(error).toBeInstanceOf(AggregateError);
    expect(error.cause).toBe(startupError);
    expect(error.errors).toEqual([schedulerError, mongoError]);
  });

  test("does not restore default snapshot by default in dev", async () => {
    const fs = new MemFs();
    const bootstrap = createBootstrapConfig({
      mode: "dev",
      mongoKind: "memory",
    });
    await fs.write(
      path.join(bootstrap.paths.dataRoot, "mongo-snapshots", "default.json"),
      JSON.stringify({
        roles: [
          {
            id: 123,
            name: "Snapshot Role",
            prompt: "should not restore",
          },
        ],
      }),
    );

    const server = await Server.create(fs, { bootstrap });

    try {
      await expect(server.dbService.roleDB.getRole(123)).resolves.toBeNull();
    } finally {
      await sleep(50);
      await server.stop();
    }
  });
});

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}
