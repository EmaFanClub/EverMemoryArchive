import { readPersonaSource, readCardProfile, readTraining } from "@prism-shadow/ema-persona/card.js";
import { currentOrigin, setOrigin } from "@prism-shadow/ema-persona/origin-store.js";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { parse as parseToml, stringify as stringifyToml } from "smol-toml";
import {
  DEFAULT_D1_MAX_INDEX_BYTES, DEFAULT_D1_TARGET_INDEX_BYTES, measureMemoryIndexBytes,
} from "@prism-shadow/ema-memory/memory-index.js";
import { EmaActivityStore } from "@prism-shadow/ema-action/delivery-store.js";
import { coldArchive } from "@prism-shadow/ema-memory";
import {
  loadOrCreateCognitiveState, mutateCognitiveStateAtomic, readCognitiveState,
} from "@prism-shadow/ema-persona/state.js";
import { readArchiveIndex, type MemoryState } from "@prism-shadow/ema-memory/archive/store.js";
import { readPersonalMemoSnapshot } from "@prism-shadow/ema-action/notebook.js";
import { syncCompanionAgentState } from "@prism-shadow/ema-persona/sync.js";
import {
  asRecord, assertSafeId, getAgentStateDir, toAgentId, toErrorMessage, warnNonFatal,
  sanitizeSingleLineText,
} from "../shared.js";
import type { WorkbenchContext, WorkbenchRoutes } from "./workbench.js";
import {
  readPersonaMemories, listPersonaIds, personaExists, resolveTargetPersonaId,
} from "../personas/persona-store.js";
import { ActorReader } from "@prism-shadow/ema-transcript/reader.js";
import { studioSource } from "./chat.js";
import type { PersonaChatMessage } from "../actors/chat-session.js";
import { activitySettings } from "../actors/companion-lifecycle.js";
import { getLocalTimeParts } from "@prism-shadow/ema-budget/local-clock.js";
import { readActivityStoreSnapshot } from "./activity-archive.js";
import { getTrajectory } from "./trajectory.js";
import { edit } from "./studio-edits.js";

const noStore = { "cache-control": "no-store" };
const error = (status: number, message: string) => ({ status, headers: noStore, body: { error: message } });
const text = (value: unknown) => typeof value === "string" ? value.trim() : "";

// Archive inspection also covers older directories with no published card.
function archivePersona(personasDir: string, rawId: string) {
  if (!rawId) return error(400, "Missing required 'id' query parameter.");
  let id: string;
  try { id = assertSafeId(rawId, "persona id"); }
  catch (e) { return error(400, toErrorMessage(e)); }
  if (!listPersonaIds(personasDir).includes(id)) return error(404, `Persona "${id}" not found.`);
  return { id, dir: path.join(personasDir, id) };
}

function memoryView(directory: string) {
  const policy = { maxIndexBytes: DEFAULT_D1_MAX_INDEX_BYTES, targetIndexBytes: DEFAULT_D1_TARGET_INDEX_BYTES };
  try {
    const index = readArchiveIndex(directory);
    const indexBytes = index ? measureMemoryIndexBytes(index.memoryIndex, index.l1MemoryIndex) : 0;
    return {
      ...policy, state: index ? "ready" : "empty", updatedAt: index?.updatedAt ?? null,
      indexBytes, overBudget: indexBytes > policy.maxIndexBytes,
      scenes: index?.memoryIndex ?? [], l1Epochs: index?.l1MemoryIndex ?? [],
    };
  } catch {
    return { ...policy, state: "read_error", updatedAt: null, indexBytes: 0, overBudget: false, scenes: [], l1Epochs: [] };
  }
}

function activityView({ personasDir, globalCfg }: WorkbenchContext, personaId: string) {
  const empty = { openLoops: [], dreamJournal: [], status: null };
  try {
    if (!personaExists(personaId, personasDir)) return { state: "empty", ...empty };
    const pin = globalCfg.activities?.personas?.[personaId];
    const { policy, pinnedRoute } = activitySettings(pin);
    const { dayStartMs, dayEndMs } = getLocalTimeParts(Date.now(), policy.timeZone);
    const file = path.join(personasDir, personaId, "activities.sqlite");
    const saved = readActivityStoreSnapshot(file, dayStartMs, dayEndMs, pinnedRoute);
    if (!saved) return { state: "empty", ...empty };
    const { personaSentTodayCount, targetUnansweredStreak, targetLastInboundAtMs, lastActiveRoute } = saved.deliveryStats;
    return {
      state: "ready", openLoops: saved.openLoops, dreamJournal: saved.recentJournal,
      status: {
        openLoopsCount: saved.openLoopsCount, journalCount: saved.journalCount,
        personaSentTodayCount, targetUnansweredStreak, targetLastInboundAtMs, lastActiveRoute,
        pinnedRoute: pinnedRoute ? { ...pinnedRoute, label: pin?.label } : null,
        quietPolicy: policy,
      },
    };
  } catch { return { state: "read_error", ...empty }; }
}

function memoView(directory: string) {
  const db = path.join(directory, "personal-memo.sqlite");
  try {
    const saved = readPersonalMemoSnapshot(db, { limit: 100 });
    return { state: fs.existsSync(db) ? "ready" : "empty", ...saved };
  } catch { return { state: "read_error", items: [], summary: null }; }
}

function archive(ctx: WorkbenchContext) {
  const target = archivePersona(ctx.personasDir, text(ctx.query.id));
  if ("status" in target) return target;
  const { id, dir } = target;
  // A damaged journal must not hide an independent, readable memory index.
  return { status: 200, headers: noStore, body: {
    ok: true, personaId: id, memory: memoryView(dir), activities: activityView(ctx, id), personalMemos: memoView(dir),
  } };
}

function trajectory({ personasDir, query, globalCfg }: WorkbenchContext) {
  const target = archivePersona(personasDir, text(query.id));
  if ("status" in target) return target;
  const { id, dir } = target, weeks = Number(query.weeks ?? 4);
  if (![4, 8, 12].includes(weeks)) return error(400, "Choose 4, 8 or 12 weeks.");
  if (!fs.lstatSync(dir).isDirectory()) return error(404, "Persona unavailable.");
  return { status: 200, headers: noStore, body: getTrajectory(dir, id, globalCfg.activities?.personas[id], weeks) };
}

// Refusals inside the transaction must abort it, not publish a new revision of the old index.
class SceneError extends Error {
  constructor(readonly status: 400 | 404, message: string) { super(message); }
}

function editScene(ctx: WorkbenchContext) {
  const body = asRecord(ctx.body);
  const id = text(body.id), sceneId = text(body.sceneId);
  const action = text(body.action) === "forget" ? "remove_from_index" : text(body.action);
  if (!id || !sceneId || (action !== "edit" && action !== "remove_from_index") ||
      (ctx.studioEdit && (body.action !== action || body.id !== id)))
    return error(400, "id, sceneId, and action ('edit' | 'remove_from_index') are required.");

  return edit(ctx, "memory", id, () => {
    const target = archivePersona(ctx.personasDir, id);
    if ("status" in target) return target;

    const patch: Partial<Pick<MemoryState["memoryIndex"][number], "title" | "summary" | "innerOSArc" | "keyFacts">> = {};
    if (action === "edit") {
      for (const key of ["title", "summary", "innerOSArc"] as const) {
        const value = body[key];
        if (value === undefined) continue;
        if (typeof value !== "string") return error(400, `${key} must be a string.`);
        patch[key] = value.trim();
      }
      if (body.keyFacts !== undefined) {
        const facts = body.keyFacts;
        if (!Array.isArray(facts) || facts.length > 20 ||
            facts.some(f => typeof f !== "string" || Array.from(f.trim()).length > 200))
          return error(400, "keyFacts must be an array of at most 20 strings (<= 200 chars each).");
        patch.keyFacts = facts.map(text).filter(Boolean);
      }
    }

    const location = coldArchive(target.dir), agentId = toAgentId(id);
    try {
      const stored = readCognitiveState(location);
      if (!stored) return error(404, "No cognitive state found for this persona.");
      // Fill missing defaults only for sparse pre-migration JSON.
      const fallback = stored.agentId && stored.personality && stored.protagonistName
        ? stored : loadOrCreateCognitiveState({ ...location, agentId, companionName: id });
      const { state } = mutateCognitiveStateAtomic(location, fallback, latest => {
        const memoryIndex = [...latest.memoryIndex];
        const i = memoryIndex.findIndex(m => m.sceneId === sceneId);
        if (i < 0) throw new SceneError(404, `Memory scene "${sceneId}" not found.`);
        if (action === "remove_from_index") memoryIndex.splice(i, 1);
        else {
          // Only the four editable fields can change. Keep archiveRef, scope and provenance.
          const next = { ...memoryIndex[i], ...patch };
          if (!next.title || Array.from(next.title).length > 200)
            throw new SceneError(400, "title must be 1..200 characters.");
          if (!next.summary || Array.from(next.summary).length > 1500)
            throw new SceneError(400, "summary must be 1..1500 characters.");
          if (Array.from(next.innerOSArc).length > 300)
            throw new SceneError(400, "innerOSArc must be <= 300 characters.");
          memoryIndex[i] = next;
        }
        return { nextState: { ...latest, memoryIndex }, result: undefined };
      });
      // AGENTS.md is a separate projection. A sync failure cannot undo the edit.
      let agentsMdSynced = true;
      try {
        syncCompanionAgentState({
          personality: state.personality, memoryIndex: state.memoryIndex, l1MemoryIndex: state.l1MemoryIndex,
          agentId, protagonistName: state.protagonistName, appDataDir: ctx.globalCfg.appDataDir,
          personaTomlPath: path.join(target.dir, "persona.toml"), preserveProtocolBlocks: true,
        });
      } catch { agentsMdSynced = false; }
      const indexBytes = measureMemoryIndexBytes(state.memoryIndex, state.l1MemoryIndex);
      return {
        status: 200, headers: noStore,
        body: {
          ok: true, committed: true, agentsMdSynced, ...(!agentsMdSynced && { syncError: "projection_sync_failed" }),
          personaId: id, action, scope: "active_memory_index_only", coldArchiveUntouched: true,
          sceneId, updatedAt: state.updatedAt, indexBytes, overBudget: indexBytes > DEFAULT_D1_MAX_INDEX_BYTES,
          scenesCount: state.memoryIndex.length,
        },
        change: { summary: action === "edit" ? "已修改记忆索引" : "已从记忆索引移除" },
      };
    } catch (e) {
      return e instanceof SceneError ? error(e.status, e.message) : error(500, "Failed to commit memory archive edit.");
    }
  });
}

function closeLoop(ctx: WorkbenchContext) {
  const body = asRecord(ctx.body), { action } = body;
  const id = text(body.id), loopId = text(body.loopId);
  if (!id || !loopId || (action !== "resolve" && action !== "dismiss") || (ctx.studioEdit && body.id !== id))
    return error(400, "id, loopId, and action ('resolve' | 'dismiss') are required.");
  return edit(ctx, "memory", id, () => {
    const target = archivePersona(ctx.personasDir, id);
    if ("status" in target) return target;
    const db = path.join(target.dir, "activities.sqlite");
    const missing = () => error(404, `Open loop "${loopId}" not found.`);
    if (!fs.existsSync(db)) return missing();
    let store: EmaActivityStore | undefined;
    try {
      store = new EmaActivityStore(db);
      const outcome = store.setOpenLoopTerminalStatusById(loopId, action === "resolve" ? "resolved" : "expired");
      if (outcome === "not_found") return missing();
      if (outcome === "conflict_terminal")
        return error(409, `Open loop "${loopId}" is already closed with a different terminal status.`);
      return {
        status: 200, headers: noStore,
        body: { ok: true, personaId: id, loopId, action, alreadyTerminal: outcome === "already_same" },
        change: outcome === "updated" ? { summary: action === "resolve" ? "已完成待办" : "已忽略待办" } : undefined,
      };
    } catch { return error(500, "Failed to update open loop."); }
    finally {
      try { store?.dispose(); } catch (e) { warnNonFatal("routes:archive-backup", e); }
    }
  });
}

function recentNote(directory: string) {
  let last: PersonaChatMessage | undefined;
  new ActorReader<PersonaChatMessage>(directory).scan(m => {
    if (m.role === "user" && typeof m.text === "string" && m.text.trim()) last = m;
  });
  if (!last) return;
  const { source, name } = studioSource(last);
  let content = "", count = 0;
  for (const { segment } of new Intl.Segmenter("zh", { granularity: "grapheme" }).segment(last.text.trim())) {
    content += segment;
    if (++count === 60) break;
  }
  return { title: ["来信摘录", source, name].filter(Boolean).join(" · "), content };
}

function saveWorkspace(ctx: WorkbenchContext, id: string, body: Record<string, unknown>) {
  const home = path.resolve(os.homedir()), raw = text(body.workspacePath);
  const directory = raw ? path.resolve(raw) : path.join(home, "work", "ema-gallery", id);
  const forbidden = [path.resolve(ctx.globalCfg.appDataDir), path.resolve(ctx.personasDir),
    path.join(home, ".penguin"), path.join(home, ".ssh"), "/etc"];
  if (directory === path.parse(directory).root || directory === home || forbidden.some(root => {
    const rel = path.relative(root, directory);
    return !rel.startsWith("..") && !path.isAbsolute(rel);
  })) return error(400, "Workspace path cannot point to system root, home root, or Penguin/EMA internal directories.");

  const agent = getAgentStateDir(id, ctx.globalCfg), file = path.join(agent, "config.toml");
  const config = fs.existsSync(file) ? parseToml(fs.readFileSync(file, "utf8")) : {};
  const workspace = { path: directory, mode: body.workspaceMode === "repo" ? "repo" : "gallery" };
  fs.mkdirSync(agent, { recursive: true });
  fs.writeFileSync(file, stringifyToml({ ...config, workspace }), "utf8");
  return { status: 200, body: { success: true, workspace }, change: { summary: "已保存工作区设置" } };
}

function userMemory(ctx: WorkbenchContext) {
  const { personasDir, globalCfg } = ctx;
  const body = asRecord(ctx.body), { action } = body;
  if (body.id != null && typeof body.id !== "string") return error(400, "Invalid persona id.");
  const requested = body.id ?? undefined;
  if (ctx.studioEdit && (!requested || requested !== requested.trim() ||
      !(action === "workspace" || action === "add" || action === "consolidate" || action === "delete" && body.memoryId)))
    return error(400, "修改信息不完整。");
  const id = resolveTargetPersonaId(requested, personasDir);
  if (!id) return error(400, "Missing required 'id' parameter.");
  return edit(ctx, action === "workspace" ? "workspace" : "memory", id, () => {
    try {
      assertSafeId(id, "persona id");
      if (!personaExists(id, personasDir)) return error(404, `Persona '${id}' not found.`);
      if (action === "workspace") return saveWorkspace(ctx, id, body);
      const directory = path.join(getAgentStateDir(id, globalCfg), "memory", "user");
      if (action === "delete" && body.memoryId) {
        const key = assertSafeId(typeof body.memoryId === "string" ? body.memoryId : "", "memoryId");
        const target = path.join(directory, key + ".md");
        const changed = fs.existsSync(target);
        const persona = readPersonaMemories(id, personasDir, globalCfg, { id: key });
        if (changed) fs.rmSync(target);
        return {
          status: 200, body: { success: true, changed, persona },
          change: changed ? { summary: "已删除笔记" } : undefined,
        };
      }
      const excerpt = action === "consolidate";
      const note = excerpt ? recentNote(path.join(personasDir, id)) : body;
      if (!note) return error(409, "暂无可摘录的来信。");
      const title = sanitizeSingleLineText(text(note.title)), content = text(note.content);
      if (!title || !content) return error(400, "请填写记忆标题与内容");
      const slug = `${excerpt ? "session-note" : "mem"}-${Date.now().toString(36)}`;
      const description = sanitizeSingleLineText(excerpt ? content : content.slice(0, 100));
      const md = ["---", `name: ${title}`, `description: ${description}`,
        `updated_at: ${new Date().toISOString().slice(0, 10)}`, "---", "", content].join("\n");
      const persona = readPersonaMemories(id, personasDir, globalCfg, { id: slug, text: md });
      fs.mkdirSync(directory, { recursive: true });
      fs.writeFileSync(path.join(directory, slug + ".md"), md, "utf8");
      return {
        status: 200, body: { success: true, persona },
        change: { summary: excerpt ? "已摘录最近一条来信" : "已添加笔记" },
      };
    } catch (e) { return error(400, toErrorMessage(e)); }
  });
}

function origin(ctx: WorkbenchContext) {
  const { personasDir, method, query, body } = ctx;
  let id: string;
  try { id = assertSafeId(query.id ?? "", "persona id"); }
  catch { return error(400, "需要有效的角色。"); }
  const input = asRecord(body);
  if (ctx.studioEdit && (method !== "POST" || input.confirm !== true || query.id !== id || id !== input.id || typeof input.revision !== "number"))
    return error(400, "修改信息不完整。");
  return edit(ctx, "origin", id, () => {
    if (!personaExists(id, personasDir)) return error(404, "角色不存在。");
    const directory = path.join(personasDir, id);
    const unavailable = () => error(409, "无法安全读写出场设定，原有内容未覆盖。");
    if (method === "GET") {
      const state = currentOrigin(directory);
      return state ? { status: 200, headers: noStore, body: state } : unavailable();
    }
    if (method !== "POST") return error(405, "仅支持读取和确认应用。");
    try {
      const result = setOrigin(directory, body);
      if (result === "invalid") return error(400, "请核对角色、设定和确认状态。");
      if (result === "stale") return error(409, "另一处已更新设定，请重新加载后核对。");
      return {
        status: 200, headers: noStore, body: result.state,
        change: result.changed ? { summary: "已更新出场设定" } : undefined,
      };
    } catch { return unavailable(); }
  });
}

function artifact({ query, personasDir }: WorkbenchContext) {
  const id = resolveTargetPersonaId(query.id, personasDir);
  if (!id) return error(404, "No persona found.");
  const file = (query.file || "persona.toml").trim();
  try { assertSafeId(id, "persona id"); }
  catch { return error(400, "Invalid persona id."); }
  const dir = path.join(personasDir, id);
  if (!fs.existsSync(dir)) return error(404, `Persona '${id}' not found.`);
  const preview = (label: string, relative: string, ...parts: string[]) => ({
    status: 200, headers: noStore,
    body: { success: true, file: label, path: relative ? path.join(dir, relative) : "", content: parts.filter(Boolean).join("\n") },
  });
  function optional(relative: string) {
    const pathName = path.join(dir, relative);
    return fs.existsSync(pathName) ? fs.readFileSync(pathName, "utf8") : "";
  }
  switch (file) {
    case "script-chapters":
    case "script-and-constraints": {
      const details = readPersonaSource(dir, id, toAgentId(id));
      const name = details.profile.displayName || id;
      return preview("剧本", "script/chapters.toml",
        `# 剧本 (${name})`,
        `剧本总规模: ${details.stats?.chapterCount || 0} 幕剧情 (${details.stats?.lineCount || 0} 行台词/动作)`,
        "## 一、日常主线剧本 (script/chapters.toml)", (details.chaptersToml || "").slice(0, 16000),
        details.autonomyToml ? `\n## 二、独立生活剧本 (script/autonomy.toml)\n${details.autonomyToml.slice(0, 8000)}` : "");
    }
    case "training-constraints": {
      const { profile, personaToml } = readCardProfile(dir, id);
      const name = profile.displayName || id;
      const index = optional("script/index.toml");
      return preview("约束", "persona.toml", `# 约束 (${name})`,
        "## 一、角色与训练约束配置 (persona.toml)", personaToml.trim(),
        index ? `\n## 二、剧本轨道与权重配置 (script/index.toml)\n${index.trim()}` : "");
    }
    case "bench-scores":
    case "checkpoint": {
      const { trainedSummary: saved } = readTraining(dir);
      const checkpoint = file === "checkpoint";
      if (checkpoint && !saved) return error(404, "此伙伴还没有训练检查点。");
      const { initialMeanScore, finalMeanScore } = saved?.overallSummary ?? {};
      // A checkpoint contains private episodes and mutation text. Preview measurements only.
      return preview(checkpoint ? "训练摘要" : "训练分数", "trained-checkpoint.json",
        checkpoint && saved && Number.isSafeInteger(saved.epochsCompleted) ? `训练轮次：${saved.epochsCompleted}` : "",
        Number.isFinite(initialMeanScore) ? `初始基线：${initialMeanScore} 分` : "",
        Number.isFinite(finalMeanScore) ? `最终综合得分：${finalMeanScore} 分` : "尚无最终评分",
        checkpoint && saved ? `保留记忆：${saved.retainedMemoryCount} 条` : "");
    }
    case "prompt-role":
    case "prompt-personality": {
      const { profile, personaToml, packageJson } = readCardProfile(dir, id);
      if (!personaToml && !packageJson) return error(404, "此伙伴还没有角色资料。");
      return preview("当前角色资料", personaToml ? "persona.toml" : "package.json",
        profile.displayName, profile.summary, `称呼：${profile.owner}`,
        profile.tone ? `语气：${profile.tone}` : "", profile.rhythm ? `节奏：${profile.rhythm}` : "");
    }
    case "context-memory":
      return preview("记忆档案", "", "请在工坊的「档案」页查看此伙伴的记忆索引和笔记。");
    default: return error(400, `Unsupported artifact: ${file}`);
  }
}

export const archiveRoutes = {
  "* /persona/origin-taste": { edit: true, json: true, handle: origin },
  "GET /persona/archive": archive,
  "GET /persona/trajectory": trajectory,
  "POST /persona/archive/memory-edit": { edit: true, handle: editScene },
  "POST /persona/archive/open-loop": { edit: true, handle: closeLoop },
  "POST /persona/memory": { edit: true, handle: userMemory },
  "GET /persona/artifact": artifact,
} satisfies WorkbenchRoutes;
