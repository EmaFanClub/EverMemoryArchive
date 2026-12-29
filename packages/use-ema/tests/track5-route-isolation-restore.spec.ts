import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  EmaChannelDeferManager,
  EmaPersonalMemoStore,
  appendColdArchiveRecord,
  exportFullActivityBackup,
  formatMemoryIndexMarkdown,
  loadOrCreateCognitiveState,
  readColdArchiveRecords,
  restoreFullActivityBackup,
  saveCognitiveState,
} from "@prism-shadow/EverMemoryArchive";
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
