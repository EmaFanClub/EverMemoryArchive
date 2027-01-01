import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { EmaChannelDeferManager } from "@prism-shadow/ema-cognition/channel-defer.js";
import { EmaPersonalMemoStore } from "@prism-shadow/ema-action/notebook.js";
import { appendColdArchiveRecord, readColdArchiveRecords } from "@prism-shadow/ema-memory/archive/store.js";
import {
  exportFullActivityBackup, restoreFullActivityBackup,
} from "@prism-shadow/EverMemoryArchive/management/activity-archive";
import { formatMemoryIndexMarkdown } from "@prism-shadow/ema-memory/memory-index.js";
import {
  loadOrCreateCognitiveState, readCognitiveState, saveCognitiveState,
} from "@prism-shadow/ema-persona/state.js";
import {
  dispatchWorldInputToAgentSession,
  handleWorkbenchRequest,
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

describe("Track 5: Transport Route Guard, Private Provenance Tagging & Full Verified Backup/Restore", () => {
  it("isolates channel defer timers by (world, channelId) tuple without cross-world collisions", () => {
    const defer = new EmaChannelDeferManager({ onExpire: () => {} });
    try {
      defer.schedule({ world: "qqbot", channelId: "room-1", seconds: 60, reason: "qq wait" });
      defer.schedule({ world: "telegram", channelId: "room-1", seconds: 60, reason: "tg wait" });
      expect(defer.list()).toHaveLength(2);
      expect(defer.cancel("room-1")).toBe(false);
      expect(defer.cancel("room-1", "qqbot")).toBe(true);
      const remaining = defer.list();
      expect(remaining).toHaveLength(1);
      expect(remaining[0].world).toBe("telegram");
      expect(remaining[0].channelId).toBe("room-1");
    } finally {
      defer.dispose();
    }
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

  it("exports legacy JSON without claiming it; rejects a damaged source instead of omitting the index", async () => {
    const runtime = { dataRoot: makeTmpDir() };
    const health = await handleWorkbenchRequest({ method: "GET", path: "/health" }, undefined, runtime);
    const id = "legacy";
    const directory = path.join((health.body as any).personasDir, id);
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(path.join(directory, "package.json"), JSON.stringify({ name: id }));
    const statePath = path.join(directory, "cognitive-state.json");
    const db = path.join(directory, "cold-archive.sqlite");
    const get = (route: string) => handleWorkbenchRequest(
      { method: "GET", path: route, query: { id, includeColdArchive: "true" } }, undefined, runtime,
    );
    const missing = await handleWorkbenchRequest(
      { method: "POST", path: "/persona/archive/memory-edit", body: { id, sceneId: "s", action: "forget" } },
      undefined, runtime,
    );
    expect(missing.status).toBe(404);
    const legacy = JSON.stringify({
      companionName: "旧名", memoryIndex: [{ sceneId: "s", summary: "旧摘要" }],
      sessionTurnCursors: { PRIVATE_SESSION: 3 }, unknownField: "PRIVATE_EXTRA",
    });
    fs.writeFileSync(statePath, legacy);
    const exported = await get("/persona/backup");
    expect(exported.status).toBe(200);
    expect((exported.body as any).cognitiveState.companionName).toBe("旧名");
    expect((exported.body as any).cognitiveState.memoryIndex).toEqual([{ sceneId: "s", summary: "旧摘要" }]);
    expect(JSON.stringify(exported.body)).not.toContain("PRIVATE_");
    expect(fs.readFileSync(statePath, "utf8")).toBe(legacy);
    expect(fs.existsSync(db)).toBe(false);

    fs.writeFileSync(statePath, "{corrupt json");
    expect((await get("/persona/archive")).body).toMatchObject({ memory: { state: "read_error" } });
    expect((await get("/persona/backup")).status).toBe(500);
    fs.writeFileSync(statePath, JSON.stringify({ memoryIndex: "invalid" }));
    expect((await get("/persona/backup")).status).toBe(500);
    expect(fs.existsSync(db)).toBe(false);

    // The first actual edit may claim a sparse legacy archive, not write the old file.
    fs.writeFileSync(statePath, legacy);
    const removed = await handleWorkbenchRequest(
      { method: "POST", path: "/persona/archive/memory-edit", body: { id, sceneId: "s", action: "forget" } },
      undefined, runtime,
    );
    expect(removed.status).toBe(200);
    expect(fs.readFileSync(statePath, "utf8")).toBe(legacy);
    expect(readCognitiveState(statePath)).toMatchObject({ agentId: id, memoryIndex: [] });
    expect((await get("/persona/backup")).body).toMatchObject({ cognitiveState: { memoryIndex: [] } });
  });

  it("restores standalone v1 cold scenes with no prior state and rejects a duplicate before publication", async () => {
    const runtime = { dataRoot: makeTmpDir() };
    const health = await handleWorkbenchRequest({ method: "GET", path: "/health" }, undefined, runtime);
    const personasDir = (health.body as any).personasDir;
    const oldDir = path.join(personasDir, "old");
    fs.mkdirSync(oldDir, { recursive: true });
    fs.writeFileSync(path.join(oldDir, "package.json"), JSON.stringify({ name: "old" }));
    const oldDb = new DatabaseSync(path.join(oldDir, "cold-archive.sqlite"));
    try {
      oldDb.exec("CREATE TABLE cold_archive_items (" +
        "turn_id TEXT, scene_id TEXT, turn_index_in_scene INTEGER, input_text TEXT, archived_at TEXT)");
      oldDb.exec("INSERT INTO cold_archive_items VALUES ('turn-a','a',1,'旧原文','2021-01-02T03:04:05.000Z')");
    } finally {
      oldDb.close();
    }
    const standalone = await handleWorkbenchRequest(
      { method: "GET", path: "/persona/backup", query: { id: "old", includeColdArchive: "1" } },
      undefined, runtime,
    );
    expect(standalone.status).toBe(200);
    expect(standalone.body).toMatchObject({
      cognitiveState: null, coldArchive: [{ sceneId: "a", items: [{ inputText: "旧原文" }] }],
    });

    const record = {
      archiveId: "archive-a", sceneId: "a", title: "旧记录", setting: "test",
      archivedAt: "2021-01-02T03:04:05.000Z",
      items: [{ sceneId: "a", turnId: "turn-a", turnIndexInScene: 1, inputText: "旧原文" }],
    };
    const restore = async (targetPersonaId: string, coldArchive: unknown[]) => {
      const payload = {
        schemaVersion: "ema-portable-snapshot/v1", excludesGlobalConfig: true, containsUserFreeText: true,
        exportedAt: "2021-02-03T01:02:03.000Z", personaId: "old", personaToml: "",
        cognitiveState: null, activities: {}, personalMemos: {}, userMemoryNotes: [], coldArchive,
      };
      const integrity = { algorithm: "sha256", sha256: createHash("sha256").update(JSON.stringify(payload)).digest("hex") };
      return handleWorkbenchRequest(
        { method: "POST", path: "/persona/backup/restore", body: { targetPersonaId, backup: { ...payload, integrity } } },
        undefined, runtime,
      );
    };
    expect((await restore("duplicates", [record, record])).status).toBe(400);
    expect(fs.existsSync(path.join(personasDir, "duplicates"))).toBe(false);
    expect((await restore("old-cold", [record])).status).toBe(201);
    const restored = path.join(personasDir, "old-cold");
    expect(fs.existsSync(path.join(restored, "cognitive-state.json"))).toBe(false);
    expect(readColdArchiveRecords(path.join(restored, "cold-archive.sqlite"))).toEqual([record]);
  });

  it("refuses to label an over-limit cold archive complete but still permits an index-only export", async () => {
    const runtime = { dataRoot: makeTmpDir() };
    const health = await handleWorkbenchRequest({ method: "GET", path: "/health" }, undefined, runtime);
    const id = "over-limit";
    const directory = path.join((health.body as any).personasDir, id);
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(path.join(directory, "package.json"), JSON.stringify({ name: id }));
    const statePath = path.join(directory, "cognitive-state.json");
    const state = loadOrCreateCognitiveState({ statePath, agentId: "over_limit" });
    saveCognitiveState(statePath, state, Array.from({ length: 501 }, (_, i) => ({
      archiveId: "archive-" + i, sceneId: "scene-" + i, title: "", setting: "", items: [],
    })));
    const get = (includeColdArchive: string) => handleWorkbenchRequest(
      { method: "GET", path: "/persona/backup", query: { id, includeColdArchive } }, undefined, runtime,
    );
    const full = await get("1");
    expect(full.status).toBe(413);
    expect(full.headers?.["cache-control"]).toBe("no-store");
    expect(full.body).not.toHaveProperty("coldArchive");
    expect((await get("0")).status).toBe(200);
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
      scope: "qqbot:group:G1",
      reflectionScore: 87,
      rolledUpIntoEpochId: "epoch-1",
    });
    state.l1MemoryIndex.push({
      epochId: "epoch-1", order: 1, title: "初夏", timeSpan: "五月",
      sourceSceneIds: ["scene-full-1"], summary: "抹茶之约",
      emotionalEvolutionArc: "期待", consolidatedKeyFacts: ["喜欢抹茶"],
    });
    state.sessionTurnCursors = { PRIVATE_SESSION: 12 };
    saveCognitiveState(statePath, state);
    expect(fs.existsSync(statePath)).toBe(false);
    for (const file of ["places.sqlite", "reading.sqlite", "public-shelf-bili.json"]) {
      fs.writeFileSync(path.join(srcDir, file), "PRIVATE_PATH_OR_BOOK_TEXT");
    }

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
          predictedOS: "",
          committedOS: "我也喜欢",
          predictedAction: "",
          gtActionText: "下次再去吃！",
          osConsistent: null, osScore: null, actionScore: null, combinedScore: null, diagnostic: "",
        },
      ],
    });

    const dbPath = path.join(srcDir, "activities.sqlite");
    const loop = {
      id: "loop_restore_matcha",
      title: "抹茶圣代之约",
      summary: "周末记得约吃抹茶",
      scope: "qqbot:group:G1",
      world: "qqbot",
      channelId: "qqbot:group:G1",
      sourceRef: "archive://L0/scene-full-1",
    };
    // Restore an existing follow-up and journal, not a simulated World delivery.
    restoreFullActivityBackup(dbPath, {
      openLoops: [{ ...loop, status: "followed_up", followUpCount: 1 }],
      dreamJournal: [{
        id: "matcha-diary", kind: "open_loop_note", scope: loop.scope,
        relatedLoopId: loop.id, mood: "happy", delivered: true,
        title: "关于抹茶的小手账",
        content: "今天和测试用户聊起抹茶圣代好开心。",
      }],
    });

    const memoStore = new EmaPersonalMemoStore(path.join(srcDir, "personal-memo.sqlite"));
    const m1 = memoStore.addItem({ kind: "todo", title: "买抹茶粉", scope: "qqbot:group:G1" });
    memoStore.completeItem(m1.id, "qqbot:group:G1");
    memoStore.addItem({ kind: "memo", title: "店名记录", content: "宇治茶寮", scope: "qqbot:group:G1" });
    memoStore.dispose();

    const memDir = path.join(dir, "projects", "default_project", "agents", "sakana_src", "agent_state", "memory", "user");
    fs.mkdirSync(memDir, { recursive: true });
    fs.writeFileSync(path.join(memDir, "taste.md"), "# 口味\n不吃香菜");

    // A light backup never copies verbatim turns or local permissions.
    const light = await handleWorkbenchRequest(
      { method: "GET", path: "/persona/backup", query: { id: "sakana-src" } },
      undefined,
      runtime,
    );
    expect(light.status).toBe(200);
    expect(light.body).not.toHaveProperty("coldArchive");
    expect(JSON.stringify(light.body)).not.toMatch(/今天抹茶好好吃|PRIVATE_/);

    // 1. Export full backup with coldArchive
    const exportRes = await handleWorkbenchRequest(
      { method: "GET", path: "/persona/backup", query: { id: "sakana-src", includeColdArchive: "1" } },
      undefined,
      runtime,
    );
    expect(exportRes.status).toBe(200);
    const backup = exportRes.body as any;
    expect(backup.manifest.coldArchiveIncluded).toBe(true);
    expect(backup.cognitiveState.sessionTurnCursors).toEqual({});
    expect(JSON.stringify(backup)).not.toContain("PRIVATE_");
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
      l1Epochs: 1,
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
    expect(restoredAct.dreamJournal[0]).toMatchObject({
      id: "matcha-diary", title: "关于抹茶的小手账", relatedLoopId: loop.id, delivered: true,
    });
    const restoredAgentStateDir = path.join(dir, "projects", "default_project", "agents", "sakana_restored", "agent_state");
    expect(fs.existsSync(path.join(restoredAgentStateDir, "system_config.yaml"))).toBe(true);
    expect(fs.existsSync(path.join(restoredAgentStateDir, "AGENTS.md"))).toBe(true);

    // Verify restored cold archive + ArchiveView API
    const restoredCold = readColdArchiveRecords(path.join(personasDir, "sakana-restored", "cold-archive.sqlite"));
    expect(restoredCold).toHaveLength(1);
    expect(restoredCold[0].sceneId).toBe("scene-full-1");
    expect(restoredCold).toEqual(backup.coldArchive);
    const restoredStatePath = path.join(personasDir, "sakana-restored", "cognitive-state.json");
    expect(fs.existsSync(restoredStatePath)).toBe(false);
    expect(readCognitiveState(restoredStatePath)).toMatchObject({
      agentId: "sakana_restored",
      memoryIndex: state.memoryIndex,
      l1MemoryIndex: state.l1MemoryIndex,
      personality: state.personality,
      sessionTurnCursors: {},
    });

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

    // 5. Preserves private :c2c: scenes in unified memory with explicit 私域 provenance marker
    //    so the LM knows provenance and filters organically without amnesia.
    const renderedUnified = formatMemoryIndexMarkdown([
      {
        sceneId: "s-priv",
        order: 1,
        chapter: "live_runtime",
        title: "私聊悄悄话",
        setting: "qqbot:c2c:OWNER",
        summary: "明天有重要面试，有点紧张",
        innerOSArc: "",
        keyFacts: ["明天面试"],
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
    ]);
    expect(renderedUnified).toContain("s-priv | 私聊悄悄话 (qqbot:c2c:OWNER · 私域)");
    expect(renderedUnified).toContain("明天面试");
    expect(renderedUnified).toContain("s-grp | 群聊日常 (qqbot:group:G1)]");
    expect(renderedUnified).toContain("周五吃拉面");
  });
});
