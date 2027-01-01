import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { EmaPersonalMemoStore } from "@prism-shadow/ema-action/notebook.js";
import {
  loadOrCreateCognitiveState, readCognitiveState, saveCognitiveState,
} from "@prism-shadow/ema-persona/state.js";
import { restoreFullActivityBackup } from "@prism-shadow/ema-action/activity-archive.js";
import { sceneWindow } from "@prism-shadow/ema-memory";
import { handleWorkbenchRequest } from "../src/module.js";

const tempDirs: string[] = [];
function makeTmpDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ema-archive-view-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("ArchiveView & Personal Memo integration (sol-reviewed)", () => {
  it("keeps archived scenes, journal and personal memos distinct while editing memory", async () => {
    const dir = makeTmpDir();
    const runtime = { dataRoot: dir };

    const health = await handleWorkbenchRequest({ method: "GET", path: "/health" }, undefined, runtime);
    expect(health.status).toBe(200);
    const personasDir = (health.body as any).personasDir as string;
    const personaDir = path.join(personasDir, "sakana-test");
    fs.mkdirSync(personaDir, { recursive: true });
    fs.writeFileSync(
      path.join(personaDir, "package.json"),
      JSON.stringify({ name: "sakana-test", fullName: "测试小鱼" }),
      "utf8",
    );

    const agentStateDir = path.join(dir, "projects", "default_project", "agents", "sakana_test", "agent_state");
    fs.mkdirSync(agentStateDir, { recursive: true });
    const statePath = path.join(personaDir, "cognitive-state.json");
    const state = loadOrCreateCognitiveState({
      statePath,
      agentId: "sakana_test",
      companionName: "测试小鱼",
      protagonistName: "主人",
    });
    state.memoryIndex.push({
      sceneId: "scene-001",
      order: 1,
      chapter: "live_runtime",
      title: "初始标题",
      scope: "qqbot:c2c:owner",
      setting: "qqbot:c2c:owner",
      summary: "主人说喜欢喝拿铁（记错了，其实是美式）。",
      innerOSArc: "想记住他的口味。",
      keyFacts: ["喜欢拿铁"],
      archiveRef: "cold://archive-001",
    });
    saveCognitiveState(statePath, state);

    restoreFullActivityBackup(path.join(personaDir, "activities.sqlite"), {
      dreamJournal: [{ id: "coffee", kind: "activity_diary", scope: "qqbot:c2c:owner",
        title: "咖啡口味", content: "一起聊了聊美式咖啡。" }],
    });

    const memoStore = new EmaPersonalMemoStore(path.join(personaDir, "personal-memo.sqlite"));
    memoStore.addItem({ kind: "todo", title: "买咖啡豆", scope: "qqbot:c2c:owner" });
    memoStore.dispose();

    const archive = (id: string) => handleWorkbenchRequest({ method: "GET", path: `/personas/${id}/archive` }, undefined, runtime);
    expect((await archive("ghost-persona")).status).toBe(404);
    const snapRes = await archive("sakana-test");
    expect(snapRes.status).toBe(200);
    const snap = snapRes.body as any;
    expect(snap.memory.state).toBe("ready");
    expect(snap.memory.scenes).toHaveLength(1);
    expect(snap.activities.state).toBe("ready");
    expect(snap.activities.dreamJournal).toMatchObject([{ id: "coffee" }]);
    expect(snap.personalMemos.state).toBe("ready");
    expect(snap.personalMemos.items).toHaveLength(1);

    const scene = "/personas/sakana-test/memory-index/scene-001";
    const patch = (body: object) => handleWorkbenchRequest({ method: "PATCH", path: scene, body }, undefined, runtime);
    expect((await patch({ title: null })).status).toBe(400);
    const editRes = await patch({
      title: "咖啡口味纠偏", summary: "主人其实更喜欢喝冰美式。", keyFacts: ["喜欢冰美式"],
    });
    expect(editRes.status).toBe(200);
    expect((editRes.body as any).committed).toBe(true);
    expect((editRes.body as any).agentsMdSynced).toBe(true);
    expect(fs.existsSync(statePath)).toBe(false);
    const reloaded = readCognitiveState(statePath)!;
    expect(reloaded.memoryIndex[0].title).toBe("咖啡口味纠偏");
    expect(reloaded.memoryIndex[0].archiveRef).toBe("cold://archive-001");
    const recall = (space: string) => sceneWindow({ directory: personaDir, space });
    expect(recall("qqbot:c2c:owner")).toMatchObject([{ summary: "主人其实更喜欢喝冰美式。", keyFacts: ["喜欢冰美式"] }]);
    expect(recall("qqbot:group:elsewhere")).toEqual([]);
    expect(fs.readFileSync(path.join(agentStateDir, "AGENTS.md"), "utf8")).not.toMatch(/咖啡口味纠偏|冰美式/);

    const removeRes = await handleWorkbenchRequest({ method: "DELETE", path: scene }, undefined, runtime);
    expect(removeRes.status).toBe(200);
    expect((removeRes.body as any).scope).toBe("active_memory_index_only");
    expect((removeRes.body as any).coldArchiveUntouched).toBe(true);
    expect((removeRes.body as any).scenesCount).toBe(0);
    expect(recall("qqbot:c2c:owner")).toEqual([]);

    // A stale JSON file cannot replace the committed index or resurrect a removed scene.
    fs.writeFileSync(statePath, "{corrupt json", "utf8");
    const committed = await archive("sakana-test");
    expect((committed.body as any).memory).toMatchObject({ state: "ready", scenes: [] });

    // Corruption of the authoritative archive must not break unrelated sections.
    fs.writeFileSync(statePath, JSON.stringify(state));
    fs.writeFileSync(path.join(personaDir, "cold-archive.sqlite"), "not sqlite");
    const errSnapRes = await archive("sakana-test");
    expect(errSnapRes.status).toBe(200);
    expect((errSnapRes.body as any).memory.state).toBe("read_error");
    expect((errSnapRes.body as any).personalMemos.state).toBe("ready");
  });
});
