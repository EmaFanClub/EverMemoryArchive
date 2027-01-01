import {originRequest} from "../services/origin-store.js";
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
import { readArchiveIndex } from "@prism-shadow/ema-memory/archive/store.js";
import { readPersonalMemoSnapshot } from "@prism-shadow/ema-action/notebook.js";
import { syncCompanionAgentState } from "@prism-shadow/ema-persona/sync.js";
import type { EmaGlobalConfig } from "@prism-shadow/ema-penguin/project.js";
import {
  assertSafeId,
  getAgentStateDir,
  toAgentId,
  toErrorMessage,
  warnNonFatal,
  type UseEmaRuntimeOptions,
  type WorkbenchHost,
  type WorkbenchRequest,
  type WorkbenchResponse,
} from "../shared.js";
import {
  getPersona,
  listPersonaIds,
  personaExists,
  resolveTargetPersonaId,
  sanitizeSingleLineText,
} from "../services/persona-store.js";
import { ActorReader } from "@prism-shadow/ema-transcript/reader.js";
import { studioSource, type PersonaChatMessage } from "../services/chat-session.js";
import { readCompanionActivityStatusSnapshot } from "../services/companion-lifecycle.js";
import { getTrajectory } from "../services/trajectory.js";
import { handleBackupSnapshotRoute } from "./backup-snapshot.js";

export interface ArchiveRouteContext {
  req: WorkbenchRequest;
  routePath: string;
  personasDir: string;
  globalCfg: EmaGlobalConfig;
  host?: WorkbenchHost;
  runtime?: UseEmaRuntimeOptions;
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

export async function handleArchiveAndBackupRoute(
  ctx: ArchiveRouteContext,
): Promise<WorkbenchResponse | null> {
  const { req, routePath, personasDir, globalCfg } = ctx;

  if (routePath === "/persona/backup" || routePath === "/persona/backup/restore") {
    return handleBackupSnapshotRoute(ctx);
  }

  if(routePath==="/persona/origin-taste"){
    let id:string;
    try{id=assertSafeId(req.query?.id??"","persona id")}catch{return {status:400,body:{error:"需要有效的角色。"}}}
    if(!personaExists(id,personasDir))return {status:404,body:{error:"角色不存在。"}};
    return originRequest(path.join(personasDir,id),req.method,req.body);
  }

  // ArchiveView unified read-only inspection (Memory Index + Open Loops + Dream Journal + Personal Memos)
  if (req.method === "GET" && (routePath === "/persona/archive" || routePath === "/persona/trajectory")) {
    const rawId = req.query?.id?.trim();
    if (!rawId) {
      return {
        status: 400,
        headers: { "cache-control": "no-store" },
        body: { error: "Missing required 'id' query parameter." },
      };
    }
    let safeId: string;
    try {
      safeId = assertSafeId(rawId, "persona id");
    } catch (err) {
      return {
        status: 400,
        headers: { "cache-control": "no-store" },
        body: { error: err instanceof Error ? err.message : "Invalid persona id." },
      };
    }
    if (!listPersonaIds(personasDir).includes(safeId)) {
      return {
        status: 404,
        headers: { "cache-control": "no-store" },
        body: { error: `Persona "${safeId}" not found.` },
      };
    }

    const personaDir = path.join(personasDir, safeId);
    if (routePath === "/persona/trajectory") {
      const weeks = Number(req.query?.weeks ?? 4);
      const headers = { "cache-control": "no-store" };
      if (![4, 8, 12].includes(weeks)) return { status: 400, headers, body: { error: "Choose 4, 8 or 12 weeks." } };
      if (!fs.lstatSync(personaDir).isDirectory()) return { status: 404, headers, body: { error: "Persona unavailable." } };
      const report = getTrajectory(personaDir, safeId, globalCfg.activities?.personas[safeId], weeks);
      return { status: 200, headers, body: report };
    }
    let memoryStatus: "ready" | "empty" | "read_error" = "empty";
    let index;
    let indexBytes = 0;
    try {
      index = readArchiveIndex(personaDir);
      if (index) {
        indexBytes = measureMemoryIndexBytes(index.memoryIndex, index.l1MemoryIndex);
        memoryStatus = "ready";
      }
    } catch {
      memoryStatus = "read_error";
    }

    let activitiesSection: {
      state: "ready" | "empty" | "read_error";
      openLoops: unknown[];
      dreamJournal: unknown[];
      status: unknown;
    } = { state: "empty", openLoops: [], dreamJournal: [], status: null };
    try {
      const actSnap = readCompanionActivityStatusSnapshot({
        personaId: safeId,
        personasDir,
        globalCfg,
      });
      if (actSnap) {
        activitiesSection = {
          state: "ready",
          openLoops: actSnap.openLoops,
          dreamJournal: actSnap.recentJournal,
          status: actSnap.status,
        };
      }
    } catch {
      activitiesSection = { state: "read_error", openLoops: [], dreamJournal: [], status: null };
    }

    const memoDbPath = path.join(personaDir, "personal-memo.sqlite");
    let memosSection: {
      state: "ready" | "empty" | "read_error";
      items: unknown[];
      summary: unknown;
    } = {
      state: "empty",
      items: [],
      summary: { total: 0, openTodos: 0, doneTodos: 0, memos: 0, bookmarks: 0, overdueTodos: 0 },
    };
    try {
      const memoSnap = readPersonalMemoSnapshot(memoDbPath, { limit: 100 });
      memosSection = {
        state: fs.existsSync(memoDbPath) ? "ready" : "empty",
        items: memoSnap.items,
        summary: memoSnap.summary,
      };
    } catch {
      memosSection = {
        state: "read_error",
        items: [],
        summary: null,
      };
    }

    return {
      status: 200,
      headers: { "cache-control": "no-store" },
      body: {
        ok: true,
        personaId: safeId,
        memory: {
          state: memoryStatus,
          updatedAt: index?.updatedAt ?? null,
          indexBytes,
          maxIndexBytes: DEFAULT_D1_MAX_INDEX_BYTES,
          targetIndexBytes: DEFAULT_D1_TARGET_INDEX_BYTES,
          overBudget: indexBytes > DEFAULT_D1_MAX_INDEX_BYTES,
          scenes: index?.memoryIndex ?? [],
          l1Epochs: index?.l1MemoryIndex ?? [],
        },
        activities: activitiesSection,
        personalMemos: memosSection,
      },
    };
  }

  // Correct the archive index atomically; AGENTS.md is a separate projection.
  if (req.method === "POST" && routePath === "/persona/archive/memory-edit") {
    const body = (req.body && typeof req.body === "object" && !Array.isArray(req.body)
      ? req.body
      : {}) as {
      id?: unknown;
      sceneId?: unknown;
      action?: unknown;
      title?: unknown;
      summary?: unknown;
      innerOSArc?: unknown;
      keyFacts?: unknown;
    };
    const rawId = typeof body.id === "string" ? body.id.trim() : "";
    const sceneId = typeof body.sceneId === "string" ? body.sceneId.trim() : "";
    const rawAction = typeof body.action === "string" ? body.action.trim() : "";
    const action =
      rawAction === "remove_from_index" || rawAction === "forget"
        ? "remove_from_index"
        : rawAction === "edit"
          ? "edit"
          : "";
    if (!rawId || !sceneId || !action) {
      return {
        status: 400,
        body: { error: "id, sceneId, and action ('edit' | 'remove_from_index') are required." },
      };
    }
    let safeId: string;
    try {
      safeId = assertSafeId(rawId, "persona id");
    } catch (err) {
      return {
        status: 400,
        body: { error: err instanceof Error ? err.message : "Invalid persona id." },
      };
    }
    if (!listPersonaIds(personasDir).includes(safeId)) {
      return { status: 404, body: { error: `Persona "${safeId}" not found.` } };
    }

    // Validate input before opening the archive.
    if (action === "edit") {
      if (body.title !== undefined && typeof body.title !== "string") {
        return { status: 400, body: { error: "title must be a string." } };
      }
      if (body.summary !== undefined && typeof body.summary !== "string") {
        return { status: 400, body: { error: "summary must be a string." } };
      }
      if (body.innerOSArc !== undefined && typeof body.innerOSArc !== "string") {
        return { status: 400, body: { error: "innerOSArc must be a string." } };
      }
      if (
        body.keyFacts !== undefined &&
        (!Array.isArray(body.keyFacts) ||
          body.keyFacts.length > 20 ||
          body.keyFacts.some((f) => typeof f !== "string" || Array.from(f.trim()).length > 200))
      ) {
        return {
          status: 400,
          body: { error: "keyFacts must be an array of at most 20 strings (<= 200 chars each)." },
        };
      }
    }

    const personaDir = path.join(personasDir, safeId);
    const archive = coldArchive(personaDir);
    try {
      const stored = readCognitiveState(archive);
      if (!stored) {
        return { status: 404, body: { error: "No cognitive state found for this persona." } };
      }

      // Sparse pre-migration JSON may be missing the persona defaults needed on its first commit.
      const fallback = stored.agentId && stored.personality && stored.protagonistName
        ? stored
        : loadOrCreateCognitiveState({ ...archive, agentId: toAgentId(safeId), companionName: safeId });

      const { state: committed, result: mutationOutcome } = mutateCognitiveStateAtomic<
        { status: "ok" } | { status: "not_found" } | { status: "invalid"; error: string }
      >(
        archive,
        fallback,
        (latest) => {
          const idx = latest.memoryIndex.findIndex((m) => m.sceneId === sceneId);
          if (idx < 0) {
            return { nextState: latest, result: { status: "not_found" as const } };
          }
          const nextMemoryIndex = [...latest.memoryIndex];
          if (action === "remove_from_index") {
            nextMemoryIndex.splice(idx, 1);
            return {
              nextState: { ...latest, memoryIndex: nextMemoryIndex },
              result: { status: "ok" as const },
            };
          }
          const cur = nextMemoryIndex[idx];
          const nextTitle =
            typeof body.title === "string" ? body.title.trim() : cur.title;
          const nextSummary =
            typeof body.summary === "string" ? body.summary.trim() : cur.summary;
          const nextArc =
            typeof body.innerOSArc === "string" ? body.innerOSArc.trim() : cur.innerOSArc;
          if (!nextTitle || Array.from(nextTitle).length > 200) {
            return {
              nextState: latest,
              result: { status: "invalid" as const, error: "title must be 1..200 characters." },
            };
          }
          if (!nextSummary || Array.from(nextSummary).length > 1500) {
            return {
              nextState: latest,
              result: { status: "invalid" as const, error: "summary must be 1..1500 characters." },
            };
          }
          if (Array.from(nextArc).length > 300) {
            return {
              nextState: latest,
              result: { status: "invalid" as const, error: "innerOSArc must be <= 300 characters." },
            };
          }
          const nextKeyFacts =
            Array.isArray(body.keyFacts)
              ? (body.keyFacts as string[]).map((f) => f.trim()).filter(Boolean)
              : cur.keyFacts;

          // Always preserve original archiveRef so lossless cold-archive link is never broken.
          nextMemoryIndex[idx] = {
            ...cur,
            title: nextTitle,
            summary: nextSummary,
            innerOSArc: nextArc,
            keyFacts: nextKeyFacts,
            archiveRef: cur.archiveRef,
          };
          return {
            nextState: { ...latest, memoryIndex: nextMemoryIndex },
            result: { status: "ok" as const },
          };
        },
      );

      if (mutationOutcome.status === "not_found") {
        return { status: 404, body: { error: `Memory scene "${sceneId}" not found.` } };
      }
      if (mutationOutcome.status === "invalid") {
        return { status: 400, body: { error: mutationOutcome.error } };
      }

      // A projection failure must not be reported as a failed archive commit.
      let agentsMdSynced = true;
      let syncError: string | undefined;
      try {
        syncCompanionAgentState({
          personality: committed.personality,
          memoryIndex: committed.memoryIndex,
          l1MemoryIndex: committed.l1MemoryIndex,
          agentId: toAgentId(safeId),
          protagonistName: committed.protagonistName,
          appDataDir: globalCfg.appDataDir,
          personaTomlPath: path.join(personaDir, "persona.toml"),
          preserveProtocolBlocks: true,
        });
      } catch {
        agentsMdSynced = false;
        syncError = "projection_sync_failed";
      }

      const indexBytes = measureMemoryIndexBytes(committed.memoryIndex, committed.l1MemoryIndex);
      return {
        status: 200,
        headers: { "cache-control": "no-store" },
        body: {
          ok: true,
          committed: true,
          agentsMdSynced,
          ...(syncError ? { syncError } : {}),
          personaId: safeId,
          action,
          scope: "active_memory_index_only",
          coldArchiveUntouched: true,
          sceneId,
          updatedAt: committed.updatedAt,
          indexBytes,
          overBudget: indexBytes > DEFAULT_D1_MAX_INDEX_BYTES,
          scenesCount: committed.memoryIndex.length,
        },
      };
    } catch {
      return {
        status: 500,
        body: { error: "Failed to commit memory archive edit." },
      };
    }
  }

  // ArchiveView Open-Loop resolution/dismissal
  if (req.method === "POST" && routePath === "/persona/archive/open-loop") {
    const body = (req.body && typeof req.body === "object" && !Array.isArray(req.body)
      ? req.body
      : {}) as {
      id?: unknown;
      loopId?: unknown;
      action?: unknown;
    };
    const rawId = typeof body.id === "string" ? body.id.trim() : "";
    const loopId = typeof body.loopId === "string" ? body.loopId.trim() : "";
    const action = body.action === "resolve" || body.action === "dismiss" ? body.action : "";
    if (!rawId || !loopId || !action) {
      return {
        status: 400,
        body: { error: "id, loopId, and action ('resolve' | 'dismiss') are required." },
      };
    }
    let safeId: string;
    try {
      safeId = assertSafeId(rawId, "persona id");
    } catch (err) {
      return {
        status: 400,
        body: { error: err instanceof Error ? err.message : "Invalid persona id." },
      };
    }
    if (!listPersonaIds(personasDir).includes(safeId)) {
      return { status: 404, body: { error: `Persona "${safeId}" not found.` } };
    }
    const personaDir = path.join(personasDir, safeId);
    const activityDbPath = path.join(personaDir, "activities.sqlite");
    if (!fs.existsSync(activityDbPath)) {
      return { status: 404, body: { error: `Open loop "${loopId}" not found.` } };
    }
    let store: EmaActivityStore | null = null;
    try {
      store = new EmaActivityStore(activityDbPath);
      const outcome = store.setOpenLoopTerminalStatusById(
        loopId,
        action === "resolve" ? "resolved" : "expired",
      );
      if (outcome === "not_found") {
        return { status: 404, body: { error: `Open loop "${loopId}" not found.` } };
      }
      if (outcome === "conflict_terminal") {
        return {
          status: 409,
          body: { error: `Open loop "${loopId}" is already closed with a different terminal status.` },
        };
      }
      return {
        status: 200,
        headers: { "cache-control": "no-store" },
        body: {
          ok: true,
          personaId: safeId,
          loopId,
          action,
          alreadyTerminal: outcome === "already_same",
        },
      };
    } catch {
      return { status: 500, body: { error: "Failed to update open loop." } };
    } finally {
      if (store) {
        try {
          store.dispose();
        } catch (err) {
    warnNonFatal("routes:archive-backup", err);
  }
      }
    }
  }

  // Memory & Workspace Management (Step 3: Use Drawer)
  if (req.method === "POST" && routePath === "/persona/memory") {
    const body = (req.body || {}) as {
      id?: string;
      action?: "add" | "delete" | "consolidate" | "workspace";
      title?: string;
      content?: string;
      memoryId?: string;
      workspacePath?: string;
      workspaceMode?: "gallery" | "repo";
    };
    const personaId = resolveTargetPersonaId(body.id, personasDir);
    if (!personaId) {
      return { status: 400, body: { error: "Missing required 'id' parameter." } };
    }
    try {
      const safeId = assertSafeId(personaId, "persona id");
      if (!personaExists(safeId, personasDir)) {
        return { status: 404, body: { error: `Persona '${safeId}' not found.` } };
      }
      const excerpt = body.action === "consolidate";
      const note = excerpt ? recentNote(path.join(personasDir, safeId)) : body;
      if (!note) return { status: 409, body: { error: "暂无可摘录的来信。" } };
      const agentStateDir = getAgentStateDir(safeId, globalCfg);
      const memDir = path.join(agentStateDir, "memory", "user");
      fs.mkdirSync(memDir, { recursive: true });

      if (body.action === "workspace") {
        const rawWorkspace = (body.workspacePath || "").trim();
        const candidateWorkspace = rawWorkspace
          ? path.resolve(rawWorkspace)
          : path.join(os.homedir(), "work", "ema-gallery", safeId);
        const parsedRoot = path.parse(candidateWorkspace).root;
        const resolvedHome = path.resolve(os.homedir());
        const forbiddenRoots = [
          path.resolve(globalCfg.appDataDir),
          path.resolve(personasDir),
          path.join(resolvedHome, ".penguin"),
          path.join(resolvedHome, ".ssh"),
          "/etc",
        ];
        const isInside = (child: string, parent: string) => {
          const rel = path.relative(parent, child);
          return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
        };
        if (
          candidateWorkspace === parsedRoot ||
          candidateWorkspace === resolvedHome ||
          forbiddenRoots.some((f) => isInside(candidateWorkspace, f))
        ) {
          return {
            status: 400,
            body: { error: "Workspace path cannot point to system root, home root, or Penguin/EMA internal directories." },
          };
        }

        const agentCfgPath = path.join(agentStateDir, "config.toml");
        let cfg: any = {};
        if (fs.existsSync(agentCfgPath)) {
          try {
            cfg = parseToml(fs.readFileSync(agentCfgPath, "utf-8"));
          } catch {
            cfg = {};
          }
        }
        cfg.workspace = {
          path: candidateWorkspace,
          mode: body.workspaceMode === "repo" ? "repo" : "gallery",
        };
        fs.writeFileSync(agentCfgPath, stringifyToml(cfg), "utf-8");
        return { status: 200, body: { success: true, workspace: cfg.workspace } };
      }

      if (body.action === "delete" && body.memoryId) {
        const safeMemId = assertSafeId(body.memoryId, "memoryId");
        const target = path.join(memDir, `${safeMemId}.md`);
        const changed = fs.existsSync(target);
        if (changed) fs.rmSync(target);
        return {
          status: 200,
          body: { success: true, changed, persona: getPersona(safeId, personasDir, globalCfg) },
        };
      }

      const title = sanitizeSingleLineText(note.title || "");
      const content = (note.content || "").trim();
      if (!title || !content) {
        return { status: 400, body: { error: "请填写记忆标题与内容" } };
      }
      const slug = `${excerpt ? "session-note" : "mem"}-${Date.now().toString(36)}`;
      const today = new Date().toISOString().slice(0, 10);
      const md = [
        `---`,
        `name: ${title}`,
        `description: ${sanitizeSingleLineText(excerpt ? content : content.slice(0, 100))}`,
        `updated_at: ${today}`,
        `---`,
        ``,
        content,
      ].join("\n");
      fs.writeFileSync(path.join(memDir, `${slug}.md`), md, "utf-8");
      return {
        status: 200,
        body: { success: true, persona: getPersona(safeId, personasDir, globalCfg) },
      };
    } catch (err: unknown) {
      return { status: 400, body: { error: toErrorMessage(err) } };
    }
  }

  // Preview Training / Playscript Artifact File (Step 2)
  if (req.method === "GET" && routePath === "/persona/artifact") {
    const personaId = resolveTargetPersonaId(req.query?.id, personasDir);
    if (!personaId) {
      return { status: 404, body: { error: "No persona found." } };
    }
    const relFile = (req.query?.file || "persona.toml").trim();
    const details = getPersona(personaId, personasDir, globalCfg);
    if (!details) {
      return { status: 404, body: { error: `Persona '${personaId}' not found.` } };
    }
    if (relFile === "script-chapters" || relFile === "script-and-constraints") {
      const content = [
        `# 剧本 (${details.profile?.displayName || personaId})`,
        `剧本总规模: ${details.stats?.chapterCount || 0} 幕剧情 (${details.stats?.lineCount || 0} 行台词/动作)`,
        ``,
        `## 一、日常主线剧本 (script/chapters.toml)`,
        (details.chaptersToml || "").slice(0, 16000),
        details.autonomyToml
          ? `\n## 二、独立生活剧本 (script/autonomy.toml)\n${details.autonomyToml.slice(0, 8000)}`
          : "",
      ]
        .filter(Boolean)
        .join("\n");
      return {
        status: 200,
        body: { success: true, file: "剧本", path: `${details.path}/script/chapters.toml`, content },
      };
    }
    if (relFile === "training-constraints") {
      const content = [
        `# 约束 (${details.profile?.displayName || personaId})`,
        ``,
        `## 一、角色与训练约束配置 (persona.toml)`,
        (details.personaToml || "").trim(),
        details.indexToml
          ? `\n## 二、剧本轨道与权重配置 (script/index.toml)\n${details.indexToml.trim()}`
          : "",
      ]
        .filter(Boolean)
        .join("\n");
      return {
        status: 200,
        body: { success: true, file: "约束", path: `${details.path}/persona.toml`, content },
      };
    }
    if (relFile === "bench-scores") {
      const { initialMeanScore, finalMeanScore } = details.training.scores.overall;
      const content = [
        `# 训练分数 (${details.profile.displayName})`,
        Number.isFinite(initialMeanScore) ? `- 初始基线: ${initialMeanScore} 分` : "",
        Number.isFinite(finalMeanScore) ? `- 最终综合得分: ${finalMeanScore} 分` : "尚无最终评分",
      ].filter(Boolean).join("\n");
      return {
        status: 200,
        body: {
          success: true,
          file: "训练分数",
          path: `${details.path}/trained-checkpoint.json`,
          content,
        },
      };
    }
    if (
      relFile === "checkpoint" ||
      relFile === "prompt-role" ||
      relFile === "prompt-personality" ||
      relFile === "context-memory"
    ) {
      const labelMap: Record<string, string> = {
        checkpoint: "检查点",
        "prompt-role": "系统提示词·角色设定",
        "prompt-personality": "系统提示词·性格设定",
        "context-memory": "上下文·记忆",
      };
      return {
        status: 200,
        body: {
          success: true,
          file: labelMap[relFile],
          path: `${details.path}/${relFile === "checkpoint" ? "trained-checkpoint.json" : "AGENTS.md"}`,
          content:
            details.trainedAgentsMd ||
            details.personaToml ||
            JSON.stringify(details.trainedSummary || {}, null, 2),
        },
      };
    }
    return { status: 400, body: { error: `Unsupported artifact: ${relFile}` } };
  }

  return null;
}
