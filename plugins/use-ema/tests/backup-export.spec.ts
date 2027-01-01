import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { EmaPersonalMemoStore } from "@prism-shadow/ema-action/notebook.js";
import { ensureEmaGlobalConfig } from "@prism-shadow/ema-penguin/project.js";
import { loadOrCreateCognitiveState, saveCognitiveState } from "@prism-shadow/ema-persona/state.js";
import { restoreFullActivityBackup } from "@prism-shadow/EverMemoryArchive/management/activity-archive";
import { updateEmaSensesSection, updateEmaWorldSection } from "@prism-shadow/ema-penguin/project-write.js";
import { handleWorkbenchRequest } from "../src/module.js";

const tempDirs: string[] = [];
function makeTmpDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ema-backup-export-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("ArchiveView Portable Secret-Free Backup API (/persona/backup)", () => {
  it("exports persona.toml, cognitiveState, activities, personalMemos, and user notes while excluding ALL config secrets", async () => {
    const dir = makeTmpDir();
    const runtime = { dataRoot: dir };
    const cfg = ensureEmaGlobalConfig({ dataRoot: dir });

    // Inject secrets into global config.toml to verify they NEVER leak into backup exports
    updateEmaWorldSection(cfg.configPath, "qqbot", (prev) => ({
      ...prev,
      app_id: "1020001",
      app_secret: "TOP_SECRET_QQBOT_APP_SECRET_XYZ",
      observer_token: "TOP_SECRET_OBSERVER_TOKEN_XYZ",
    }));
    updateEmaSensesSection(cfg.configPath, "tts", () => ({
      provider: "minimax",
      api_key: "TOP_SECRET_MINIMAX_TTS_KEY_XYZ",
      voice_id: "Chinese_TestVoice",
    }));
    updateEmaSensesSection(cfg.configPath, "stt", () => ({
      provider: "openai-compatible",
      base_url: "https://api.openai.com/v1",
      api_key: "TOP_SECRET_STT_KEY_XYZ",
    }));

    const health = await handleWorkbenchRequest({ method: "GET", path: "/health" }, undefined, runtime);
    expect(health.status).toBe(200);
    const personasDir = (health.body as any).personasDir as string;
    const personaDir = path.join(personasDir, "sakana-backup");
    fs.mkdirSync(personaDir, { recursive: true });
    fs.writeFileSync(
      path.join(personaDir, "package.json"),
      JSON.stringify({ name: "sakana-backup", fullName: "备份小鱼" }),
      "utf8",
    );
    fs.writeFileSync(
      path.join(personaDir, "persona.toml"),
      '[identity]\nname = "备份小鱼"\n',
      "utf8",
    );

    const statePath = path.join(personaDir, "cognitive-state.json");
    const state = loadOrCreateCognitiveState({
      statePath,
      agentId: "sakana_backup",
      companionName: "备份小鱼",
      protagonistName: "测试用户",
    });
    state.memoryIndex.push({
      sceneId: "scene-b1",
      order: 1,
      chapter: "live_runtime",
      title: "一起看星星",
      setting: "qqbot:group:G1",
      summary: "约好周末去看流星雨。",
      innerOSArc: "好期待！",
      keyFacts: ["周末看流星雨"],
      archiveRef: "cold://b1",
    });
    saveCognitiveState(statePath, state);

    const loop = {
      id: "loop_export_meteors",
      title: "流星雨约定",
      summary: "周末记得提醒看流星雨",
      scope: "qqbot:group:G1",
      world: "qqbot",
      channelId: "qqbot:group:G1",
      sourceRef: "cold://b1",
    };
    restoreFullActivityBackup(path.join(personaDir, "activities.sqlite"), { openLoops: [loop] });

    const memoStore = new EmaPersonalMemoStore(path.join(personaDir, "personal-memo.sqlite"));
    memoStore.addItem({
      kind: "todo",
      title: "买望远镜电池",
      scope: "qqbot:group:G1",
    });
    memoStore.dispose();

    const memDir = path.join(dir, "projects", "default_project", "agents", "sakana_backup", "agent_state", "memory", "user");
    fs.mkdirSync(memDir, { recursive: true });
    fs.writeFileSync(path.join(memDir, "note-1.md"), "# 偏好\n喜欢喝热可可", "utf8");
    // Symlink inside memory/user pointing at global config.toml MUST be rejected by O_NOFOLLOW!
    fs.symlinkSync(cfg.configPath, path.join(memDir, "evil-link.md"));

    const res = await handleWorkbenchRequest(
      { method: "GET", path: "/persona/backup", query: { id: "sakana-backup" } },
      undefined,
      runtime,
    );
    expect(res.status).toBe(200);
    expect(res.headers?.["cache-control"]).toBe("no-store");
    expect(res.headers?.["content-disposition"]).toMatch(/^attachment; filename="ema-snapshot-sakana-backup-\d{4}-\d{2}-\d{2}\.json"$/);

    const body = res.body as any;
    expect(body.schemaVersion).toBe("ema-portable-snapshot/v1");
    expect(body.excludesGlobalConfig).toBe(true);
    expect(body.containsUserFreeText).toBe(true);
    expect(body.manifest.partialSnapshot).toBe(true);
    expect(body.manifest.coldArchiveIncluded).toBe(false);
    expect(body.manifest.warnings.some((w: string) => w.includes("evil-link.md"))).toBe(true);
    expect(body.personaId).toBe("sakana-backup");
    expect(body.personaToml).toContain('name = "备份小鱼"');
    expect(body.cognitiveState.memoryIndex).toHaveLength(1);
    expect(body.activities.openLoops).toHaveLength(1);
    expect(body.personalMemos.items).toHaveLength(1);
    expect(body.userMemoryNotes).toHaveLength(1);

    const serialized = JSON.stringify(body);
    expect(serialized).not.toContain("TOP_SECRET_QQBOT_APP_SECRET_XYZ");
    expect(serialized).not.toContain("TOP_SECRET_OBSERVER_TOKEN_XYZ");
    expect(serialized).not.toContain("TOP_SECRET_MINIMAX_TTS_KEY_XYZ");
    expect(serialized).not.toContain("TOP_SECRET_STT_KEY_XYZ");

    // Validation & 404 guards
    const badId = await handleWorkbenchRequest(
      { method: "GET", path: "/persona/backup", query: { id: "../etc/passwd" } },
      undefined,
      runtime,
    );
    expect(badId.status).toBe(400);

    const missing = await handleWorkbenchRequest(
      { method: "GET", path: "/persona/backup", query: { id: "nonexistent-persona" } },
      undefined,
      runtime,
    );
    expect(missing.status).toBe(404);
  });
});
