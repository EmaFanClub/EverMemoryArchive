import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  EmaActivityStore,
  EmaMicroDreamCoordinator,
  EmaPersonalMemoStore,
  appendColdArchiveRecord,
  exportFullActivityBackup,
  formatMemoryIndexMarkdown,
  loadOrCreateCognitiveState,
  readColdArchiveRecords,
  saveCognitiveState,
} from "@prism-shadow/EverMemoryArchive";
import {
  buildWorldRouteSessionKey,
  dispatchWorldInputToAgentSession,
  handleWorkbenchRequest,
  readRouteSessionsStore,
  resolveWorldRouteSessionSlot,
  upsertRouteSessionSlotAtomic,
  type PersonaChatSession,
} from "../src/module.js";

const tempDirs: string[] = [];
function makeTmpDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ema-track5-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("Track 5: Per-Route Session Isolation & Full Verified Backup/Restore", () => {
  it("isolates route session slots strictly by (projectId, world, channelId) and never falls back to legacy mixed worldRouteSessionId", () => {
    const chat: PersonaChatSession = {
      personaId: "sakana",
      agentId: "sakana",
      worldRouteSessionId: "legacy-mixed-session-do-not-reuse",
      worldRouteSessions: {
        [buildWorldRouteSessionKey({
          projectId: "default_project",
          world: "qqbot",
          channelId: "qqbot:group:GROUP_A",
        })]: {
          sessionId: "sess-group-a",
          world: "qqbot",
          channelId: "qqbot:group:GROUP_A",
          projectId: "default_project",
          updatedAt: "2026-12-07T10:00:00.000Z",
        },
        [buildWorldRouteSessionKey({
          projectId: "default_project",
          world: "qqbot",
          channelId: "qqbot:c2c:OWNER_1",
        })]: {
          sessionId: "sess-dm-owner",
          world: "qqbot",
          channelId: "qqbot:c2c:OWNER_1",
          projectId: "default_project",
          updatedAt: "2026-12-07T10:01:00.000Z",
        },
      },
      title: "Sakana",
      updatedAt: "2026-12-07T10:01:00.000Z",
      messages: [],
    };

    expect(
      resolveWorldRouteSessionSlot(chat, {
        projectId: "default_project",
        world: "qqbot",
        channelId: "qqbot:group:GROUP_A",
      })?.sessionId,
    ).toBe("sess-group-a");

    expect(
      resolveWorldRouteSessionSlot(chat, {
        projectId: "default_project",
        world: "qqbot",
        channelId: "qqbot:c2c:OWNER_1",
      })?.sessionId,
    ).toBe("sess-dm-owner");

    // Group B has never been seen -> MUST return null (start fresh session), never legacy mixed or Group A!
    expect(
      resolveWorldRouteSessionSlot(chat, {
        projectId: "default_project",
        world: "qqbot",
        channelId: "qqbot:group:GROUP_B",
      }),
    ).toBeNull();

    // Different projectId MUST NOT share session with default_project
    expect(
      resolveWorldRouteSessionSlot(chat, {
        projectId: "other_project",
        world: "qqbot",
        channelId: "qqbot:group:GROUP_A",
      }),
    ).toBeNull();
  });

  it("refuses mixed-route batches inside dispatchWorldInputToAgentSession", async () => {
    const dir = makeTmpDir();
    const health = await handleWorkbenchRequest({ method: "GET", path: "/health" }, undefined, { dataRoot: dir });
    const personasDir = (health.body as any).personasDir as string;
    const personaDir = path.join(personasDir, "sakana-mix");
    fs.mkdirSync(personaDir, { recursive: true });
    fs.writeFileSync(path.join(personaDir, "package.json"), JSON.stringify({ name: "sakana-mix" }));

    await expect(
      dispatchWorldInputToAgentSession(
        "sakana-mix",
        [
          {
            id: "m1",
            world: "qqbot",
            partId: "qqbot:c2c:OWNER",
            sender: { id: "u1", name: "测试用户" },
            content: "私聊",
            timestamp: Date.now(),
          },
          {
            id: "m2",
            world: "qqbot",
            partId: "qqbot:group:GROUP_A",
            sender: { id: "u2", name: "群友" },
            content: "群聊",
            timestamp: Date.now(),
          },
        ],
        personasDir,
        {
          provider: "mock",
          modelId: "mock",
          runtime: { dataRoot: dir },
        },
      ),
    ).rejects.toThrow(/Refusing mixed-route batch dispatch/);
  });

  it("round-trips full companion backup with cold archive + checksum verification and rejects tamper/conflict/path-traversal", async () => {
    const dir = makeTmpDir();
    const runtime = { dataRoot: dir };
    const health = await handleWorkbenchRequest({ method: "GET", path: "/health" }, undefined, runtime);
    const personasDir = (health.body as any).personasDir as string;

    const srcDir = path.join(personasDir, "sakana-src");
    fs.mkdirSync(srcDir, { recursive: true });
    fs.writeFileSync(path.join(srcDir, "package.json"), JSON.stringify({ name: "sakana-src", fullName: "原版小鱼" }));
    fs.writeFileSync(path.join(srcDir, "persona.toml"), '[persona]\nname = "原版小鱼"\nowner = "测试用户"\n');

    const statePath = path.join(srcDir, "cognitive-state.json");
    const state = loadOrCreateCognitiveState({
      statePath,
      agentId: "sakana_src",
      companionName: "原版小鱼",
      protagonistName: "测试用户",
    });
    state.memoryIndex.push({
      sceneId: "scene-full-1",
      order: 1,
      chapter: "live_runtime",
      title: "一起吃抹茶冰淇淋",
      setting: "qqbot:group:G1",
      summary: "约定下次再去吃抹茶圣代。",
      innerOSArc: "超开心",
      keyFacts: ["喜欢抹茶"],
      archiveRef: "archive://L0/scene-full-1",
    });
    saveCognitiveState(statePath, state);

    appendColdArchiveRecord(path.join(srcDir, "cold-archive.sqlite"), {
      archiveId: "arc_scene-full-1",
      sceneId: "scene-full-1",
      title: "一起吃抹茶冰淇淋",
      setting: "qqbot:group:G1",
      items: [
        {
          turnId: "turn-1",
          sceneId: "scene-full-1",
          turnIndexInScene: 1,
          inputText: "今天抹茶好好吃",
          committedOS: "我也喜欢",
          gtActionText: "下次再去吃！",
        },
      ],
    });

    const actStore = new EmaActivityStore(path.join(srcDir, "activities.sqlite"));
    const loop = actStore.upsertOpenLoop({
      title: "抹茶圣代之约",
      summary: "周末记得约吃抹茶",
      scope: "qqbot:group:G1",
      world: "qqbot",
      channelId: "qqbot:group:G1",
      sourceRef: "archive://L0/scene-full-1",
    });
    actStore.commitProactiveDelivery({
      intentId: "pro-matcha-1",
      world: "qqbot",
      channelId: "qqbot:group:G1",
      scope: "qqbot:group:G1",
      activityId: "builtin-open-loop-ambient",
      loopId: loop.id,
      mood: "happy",
      title: "关于抹茶的小手账",
      messagePreview: "周末记得一起吃抹茶圣代哦！",
      diaryNote: "今天和测试用户聊起抹茶圣代好开心。",
    });
    actStore.dispose();

    const memoStore = new EmaPersonalMemoStore(path.join(srcDir, "personal-memo.sqlite"));
    const m1 = memoStore.addItem({ kind: "todo", title: "买抹茶粉", scope: "qqbot:group:G1" });
    memoStore.completeItem(m1.id, "qqbot:group:G1");
    memoStore.addItem({ kind: "memo", title: "店名记录", content: "宇治茶寮", scope: "qqbot:group:G1" });
    memoStore.dispose();

    const memDir = path.join(dir, "projects", "default_project", "agents", "sakana_src", "agent_state", "memory", "user");
    fs.mkdirSync(memDir, { recursive: true });
    fs.writeFileSync(path.join(memDir, "taste.md"), "# 口味\n不吃香菜");

    // 1. Export full backup with coldArchive
    const exportRes = await handleWorkbenchRequest(
      { method: "GET", path: "/persona/backup", query: { id: "sakana-src", includeColdArchive: "1" } },
      undefined,
      runtime,
    );
    expect(exportRes.status).toBe(200);
    const backup = exportRes.body as any;
    expect(backup.manifest.coldArchiveIncluded).toBe(true);
    expect(backup.manifest.partialSnapshot).toBe(false);
    expect(backup.manifest.counts.coldArchiveScenes).toBe(1);
    expect(backup.integrity?.sha256).toMatch(/^[a-f0-9]{64}$/);

    // 2. Restore into a brand new persona ID
    const restoreRes = await handleWorkbenchRequest(
      {
        method: "POST",
        path: "/persona/backup/restore",
        body: { targetPersonaId: "sakana-restored", backup },
      },
      undefined,
      runtime,
    );
    expect(restoreRes.status).toBe(201);
    expect((restoreRes.body as any).restored).toEqual({
      memoryIndexScenes: 1,
      l1Epochs: 0,
      coldArchiveScenes: 1,
      openLoops: 1,
      dreamJournal: 1,
      personalMemos: 2,
      userMemoryNotes: 1,
    });

    // Verify lossless loop ID/status/followUpCount, dreamJournal, and first-use system_config.yaml!
    const restoredAct = exportFullActivityBackup(path.join(personasDir, "sakana-restored", "activities.sqlite"));
    expect(restoredAct.openLoops).toHaveLength(1);
    expect(restoredAct.openLoops[0].id).toBe(loop.id);
    expect(restoredAct.openLoops[0].status).toBe("followed_up");
    expect(restoredAct.openLoops[0].followUpCount).toBe(1);
    expect(restoredAct.dreamJournal).toHaveLength(1);
    expect(restoredAct.dreamJournal[0].title).toBe("关于抹茶的小手账");
    const restoredAgentStateDir = path.join(dir, "projects", "default_project", "agents", "sakana_restored", "agent_state");
    expect(fs.existsSync(path.join(restoredAgentStateDir, "system_config.yaml"))).toBe(true);
    expect(fs.existsSync(path.join(restoredAgentStateDir, "AGENTS.md"))).toBe(true);

    // Verify restored cold archive + ArchiveView API
    const restoredCold = readColdArchiveRecords(path.join(personasDir, "sakana-restored", "cold-archive.sqlite"));
    expect(restoredCold).toHaveLength(1);
    expect(restoredCold[0].sceneId).toBe("scene-full-1");

    const archRes = await handleWorkbenchRequest(
      { method: "GET", path: "/persona/archive", query: { id: "sakana-restored" } },
      undefined,
      runtime,
    );
    expect(archRes.status).toBe(200);
    const archBody = archRes.body as any;
    expect(archBody.memory.scenes).toHaveLength(1);
    expect(archBody.activities.openLoops).toHaveLength(1);
    expect(archBody.activities.dreamJournal).toHaveLength(1);
    expect(archBody.personalMemos.items).toHaveLength(2);
    expect(archBody.personalMemos.summary.doneTodos).toBe(1);

    // 3. Refuses overwriting existing persona AND canonical agentId alias (sakana_src collides with sakana-src!)
    const conflictRes = await handleWorkbenchRequest(
      {
        method: "POST",
        path: "/persona/backup/restore",
        body: { targetPersonaId: "sakana-src", backup },
      },
      undefined,
      runtime,
    );
    expect(conflictRes.status).toBe(409);

    const aliasConflictRes = await handleWorkbenchRequest(
      {
        method: "POST",
        path: "/persona/backup/restore",
        body: { targetPersonaId: "sakana_src", backup },
      },
      undefined,
      runtime,
    );
    expect(aliasConflictRes.status).toBe(409);

    // 4. Rejects missing checksum AND tampered checksum (400)
    const unsignedRes = await handleWorkbenchRequest(
      {
        method: "POST",
        path: "/persona/backup/restore",
        body: { targetPersonaId: "sakana-unsigned", backup: { ...backup, integrity: undefined } },
      },
      undefined,
      runtime,
    );
    expect(unsignedRes.status).toBe(400);

    const tampered = { ...backup, personaToml: '[persona]\nname = "被篡改"\n' };
    const tamperRes = await handleWorkbenchRequest(
      {
        method: "POST",
        path: "/persona/backup/restore",
        body: { targetPersonaId: "sakana-tampered", backup: tampered },
      },
      undefined,
      runtime,
    );
    expect(tamperRes.status).toBe(400);
    expect(fs.existsSync(path.join(personasDir, "sakana-tampered"))).toBe(false);

    // 5. Rejects private :c2c: scenes in shared AGENTS.md projection while keeping group scenes
    const renderedShared = formatMemoryIndexMarkdown(
      [
        {
          sceneId: "s-priv",
          order: 1,
          chapter: "live_runtime",
          title: "私聊秘密",
          setting: "qqbot:c2c:OWNER",
          summary: "绝对不能泄露到群聊的私密信息",
          innerOSArc: "",
          keyFacts: ["银行卡密码"],
          scope: "qqbot:c2c:OWNER",
        },
        {
          sceneId: "s-grp",
          order: 2,
          chapter: "live_runtime",
          title: "群聊日常",
          setting: "qqbot:group:G1",
          summary: "大家一起约吃拉面",
          innerOSArc: "",
          keyFacts: ["周五吃拉面"],
          scope: "qqbot:group:G1",
        },
      ],
      [],
      { excludePrivateScopes: true },
    );
    expect(renderedShared).not.toContain("银行卡密码");
    expect(renderedShared).toContain("周五吃拉面");

    // 6. Dedicated route-sessions.json persists independently of chat-session.json
    const rk = buildWorldRouteSessionKey({ projectId: "default_project", world: "qqbot", channelId: "qqbot:group:G1" });
    upsertRouteSessionSlotAtomic("sakana-restored", personasDir, rk, {
      sessionId: "sess-isolated-99",
      world: "qqbot",
      channelId: "qqbot:group:G1",
      projectId: "default_project",
      updatedAt: new Date().toISOString(),
    });
    expect(readRouteSessionsStore("sakana-restored", personasDir)[rk]?.sessionId).toBe("sess-isolated-99");
  });

  it("coalesces D_0 notifications per route without dropping distinct routes A/B/C", async () => {
    const dir = makeTmpDir();
    const state = loadOrCreateCognitiveState({
      statePath: path.join(dir, "state.json"),
      agentId: "sakana_d0",
      companionName: "Sakana",
    });
    const ranSessions: string[] = [];
    const fakeEngine: any = {
      config: { maxIndexBytes: 32768, targetIndexBytes: 24576, syncAgentOnDisk: false },
      selector: { id: "mock" },
      teacher: { id: "mock" },
      runMicroDreamD0: async (_state: any, opts: { routeSessionId: string }) => {
        await new Promise((r) => setTimeout(r, 15));
        ranSessions.push(opts.routeSessionId);
        return {
          status: "committed",
          skipped: false,
          routeSessionId: opts.routeSessionId,
          usedFork: true,
          archivedTurnsCount: 1,
          indexBytesBefore: 0,
          indexBytesAfter: 100,
          agentsMdSynced: false,
          d1Triggered: false,
          metrics: { promptTokens: 0, completionTokens: 0, totalTokens: 0, latencyMs: 1, calls: 1 },
        };
      },
    };
    const coord = new EmaMicroDreamCoordinator({
      engine: fakeEngine,
      state,
      idleFlushMs: 60_000,
      refreshSessionOnIdle: false,
    });
    try {
      coord.notifyBatchProcessed("sess-A");
      coord.notifyBatchProcessed("sess-B");
      coord.notifyBatchProcessed("sess-B"); // duplicate B coalesced
      coord.notifyBatchProcessed("sess-C");
      await coord.flushOnIdle();
      expect(ranSessions).toEqual(["sess-A", "sess-B", "sess-C"]);
    } finally {
      coord.dispose();
    }
  });
});
