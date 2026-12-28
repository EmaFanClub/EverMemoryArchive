import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { parse as parseToml, stringify as stringifyToml } from "smol-toml";
import { ACTOR_STORE_FILE, ActorStore, ActorStoreError, type EmaGlobalConfig } from "@prism-shadow/EverMemoryArchive";
import type { BuiltinPersonaEntry } from "../persona-contract.js";
import {
  SAFE_SEGMENT_RE,
  assertSafeId,
  getAgentStateDir,
  getPersonasDir,
  toAgentId,
  toErrorMessage,
  warnNonFatal,
} from "../shared.js";
import { compileAndSyncPersonaDetails } from "./persona-sync.js";

export { patchCompanionSystemConfigYaml, syncCompanionWorldSkill } from "./persona-sync.js";

const MAX_AVATAR_BYTES = 512 * 1024;
const ALLOWED_AVATAR_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp"]);

export function sanitizeSingleLineText(value: string, fallback = ""): string {
  const cleaned = String(value ?? "")
    .replace(/[\r\n\u0000-\u001f\u007f\u0085\u2028\u2029]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned || fallback;
}

// Preferences and autonomous activity belong to a published creation, not to a reusable folder name.
export function publishedInstance(personasDir: string, id: string): string | undefined {
  if (!SAFE_SEGMENT_RE.test(id)) return;
  try { return new ActorStore(path.join(personasDir, id)).instance || undefined; }
  catch (err) {
    if (err instanceof ActorStoreError && err.code === "changed") return;
    throw err;
  }
}

export function personaExists(personaId: string, personasDir = getPersonasDir()): boolean {
  const trimmed = (personaId || "").trim();
  if (!trimmed || !SAFE_SEGMENT_RE.test(trimmed)) return false;
  const dir = path.join(personasDir, trimmed);
  try {
    if (!fs.statSync(dir).isDirectory()) return false;
  } catch {
    return false;
  }
  return (
    fs.existsSync(path.join(dir, "persona.toml")) ||
    fs.existsSync(path.join(dir, "package.json"))
  );
}

export function readAvatarDataUrl(filePath: string, allowedRootDir?: string): string | null {
  if (typeof filePath !== "string" || !filePath.trim()) return null;
  const ext = path.extname(filePath).toLowerCase();
  if (!ALLOWED_AVATAR_EXTS.has(ext)) return null;

  const resolvedPath = path.resolve(filePath);
  if (allowedRootDir) {
    try {
      const realRoot = fs.realpathSync(path.resolve(allowedRootDir));
      const realFile = fs.realpathSync(resolvedPath);
      const rel = path.relative(realRoot, realFile);
      if (rel.startsWith("..") || path.isAbsolute(rel)) return null;
    } catch {
      return null;
    }
  }

  let fd: number;
  try {
    const flags =
      fs.constants.O_RDONLY |
      (fs.constants.O_NOFOLLOW ?? 0) |
      (fs.constants.O_NONBLOCK ?? 0);
    fd = fs.openSync(resolvedPath, flags);
  } catch {
    return null;
  }
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.size <= 0 || stat.size > MAX_AVATAR_BYTES) return null;
    const chunks: Buffer[] = [];
    let total = 0;
    const tmp = Buffer.allocUnsafe(Math.min(64 * 1024, MAX_AVATAR_BYTES + 1));
    for (;;) {
      const n = fs.readSync(fd, tmp, 0, tmp.length, null);
      if (n <= 0) break;
      total += n;
      if (total > MAX_AVATAR_BYTES) return null;
      chunks.push(Buffer.from(tmp.subarray(0, n)));
    }
    const mime =
      ext === ".webp"
        ? "image/webp"
        : ext === ".jpg" || ext === ".jpeg"
          ? "image/jpeg"
          : "image/png";
    return `data:${mime};base64,${Buffer.concat(chunks, total).toString("base64")}`;
  } catch {
    return null;
  } finally {
    try {
      fs.closeSync(fd);
    } catch {
      // Ignore close error
    }
  }
}

export function resolvePersonaAvatarDataUrl(personaPath: string, pkg?: any): string | null {
  const candidates: string[] = [];
  if (typeof pkg?.avatar === "string") {
    const rawAvatar = pkg.avatar.trim();
    if (
      rawAvatar &&
      !/[/\\]|\.\.|\0/.test(rawAvatar) &&
      ALLOWED_AVATAR_EXTS.has(path.extname(rawAvatar).toLowerCase())
    ) {
      candidates.push(path.join(personaPath, rawAvatar));
    }
  }
  candidates.push(
    path.join(personaPath, "avatar.png"),
    path.join(personaPath, "avatar.webp"),
    path.join(personaPath, "avatar.jpg"),
  );
  for (const c of candidates) {
    const dataUrl = readAvatarDataUrl(c, personaPath);
    if (dataUrl) return dataUrl;
  }
  return null;
}

export interface PersonaCardCatalogItem {
  id: string;
  name: string;
  displayName: string;
  description: string;
  archetype: string;
  avatarDataUrl: string | null;
  hasScript: boolean;
  hasConstraints: boolean;
  packageName?: string;
  imported: boolean;
}

/**
 * Lists built-in persona cards registered via `UseEmaPlugin.personas` contribution slot.
 * Contributed cards stay in the import catalog until the user explicitly imports them.
 */
export function listPersonaCards(
  personasDir = getPersonasDir(),
  builtinPersonas?: readonly BuiltinPersonaEntry[],
): PersonaCardCatalogItem[] {
  const cards: PersonaCardCatalogItem[] = [];
  const seen = new Set<string>();
  for (const entry of builtinPersonas ?? []) {
    if (!SAFE_SEGMENT_RE.test(entry.personaId)) continue;
    if (seen.has(entry.personaId)) continue;
    if (!fs.existsSync(entry.personaDir)) continue;
    seen.add(entry.personaId);

    let pkg: any = {};
    const pkgPath = path.join(entry.personaDir, "package.json");
    if (fs.existsSync(pkgPath)) {
      try {
        pkg = JSON.parse(fs.readFileSync(pkgPath, "utf-8"));
      } catch {
        pkg = {};
      }
    }
    const personaTomlPath = path.join(entry.personaDir, "persona.toml");
    const scriptIndexPath = path.join(entry.personaDir, "script", "index.toml");
    const scriptChaptersPath = path.join(entry.personaDir, "script", "chapters.toml");

    cards.push({
      id: entry.personaId,
      name: entry.name || pkg.name || entry.personaId,
      displayName: entry.displayName || pkg.fullName || entry.name || entry.personaId,
      description: entry.description || pkg.description || "",
      archetype: pkg.archetype || "",
      avatarDataUrl: resolvePersonaAvatarDataUrl(entry.personaDir, pkg),
      hasScript: fs.existsSync(scriptIndexPath) && fs.existsSync(scriptChaptersPath),
      hasConstraints: fs.existsSync(personaTomlPath),
      ...(entry.packageName ? { packageName: entry.packageName } : {}),
      imported: fs.existsSync(path.join(personasDir, entry.personaId)),
    });
  }
  return cards;
}

// Registration, chat, receipts and their SQLite sidecars belong to the
// installation. Never inherit them from a card or replace them on import.
function localArchive(name: string) {
  const key = name.toLowerCase();
  return [".creation.json", "chat-session.json", ".turns", ACTOR_STORE_FILE].includes(key) ||
    key.startsWith(ACTOR_STORE_FILE + "-") || key.startsWith(".chat-session.") ||
    (key.startsWith(".actor-") && key.includes(".sqlite"));
}

/**
 * Explicitly imports a contributed persona card into the user's writable `personasDir`.
 * Package assets remain immutable; the user receives an independent editable copy.
 */
export function importPersonaCard(
  cardId: string,
  personasDir = getPersonasDir(),
  builtinPersonas?: readonly BuiltinPersonaEntry[],
  cfg?: EmaGlobalConfig,
  options?: { targetId?: string; overwrite?: boolean },
) {
  const safeCardId = assertSafeId(cardId, "card id");
  const entry = (builtinPersonas ?? []).find((b) => b.personaId === safeCardId);
  if (!entry || !fs.existsSync(entry.personaDir)) {
    throw new Error(`Persona card '${safeCardId}' not found`);
  }

  const targetId = assertSafeId(options?.targetId?.trim() || safeCardId, "persona id");
  const targetDir = path.join(personasDir, targetId);
  const target = fs.lstatSync(targetDir, { throwIfNoEntry: false });
  if (target && (!target.isDirectory() || !options?.overwrite)) {
    throw new Error(`Persona '${targetId}' already exists`);
  }
  if (target && fs.readdirSync(targetDir).some(localArchive)) {
    throw new Error("已有注册、聊天或投递记录，请为角色卡选择新的 ID。");
  }
  const targetAgentId = toAgentId(targetId);
  assertNotProvisioning(personasDir, targetAgentId);
  const collidingPersona = listPersonaIds(personasDir).find(
    id => id !== targetId && toAgentId(id) === targetAgentId,
  );
  if (collidingPersona) {
    throw new Error(
      `Persona '${targetId}' maps to the same agent ID '${targetAgentId}' as existing persona '${collidingPersona}'`,
    );
  }

  fs.mkdirSync(personasDir, { recursive: true });
  if (target) fs.rmSync(targetDir, { recursive: true, force: true });
  fs.cpSync(entry.personaDir, targetDir, {
    recursive: true, filter: source => source === entry.personaDir || !localArchive(path.basename(source)),
  });

  return {
    success: true,
    id: targetId,
    importedFrom: entry.packageName || entry.contributionId,
    persona: getPersona(targetId, personasDir, cfg),
  };
}

export function getSpeakerAvatarsMap(personasDir = getPersonasDir()): Record<string, string> {
  const result: Record<string, string> = {};
  if (!fs.existsSync(personasDir)) return result;
  for (const entry of fs.readdirSync(personasDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const fromPersona = resolvePersonaAvatarDataUrl(path.join(personasDir, entry.name));
    if (fromPersona) {
      result[entry.name] = fromPersona;
    }
  }
  return result;
}

/** The same directory membership as the gallery, without loading cards or images. */
export function listPersonaIds(personasDir = getPersonasDir()): string[] {
  if (!fs.existsSync(personasDir)) return [];
  return fs.readdirSync(personasDir, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && SAFE_SEGMENT_RE.test(entry.name))
    .map(entry => entry.name);
}

export function listPersonas(personasDir = getPersonasDir()) {
  return listPersonaIds(personasDir).map(id => {
    const personaPath = path.join(personasDir, id);
    let pkg: { name?: string; fullName?: string; description?: string; archetype?: string; avatar?: string } = {};
    const pkgPath = path.join(personaPath, "package.json");
    if (fs.existsSync(pkgPath)) {
      try {
        pkg = JSON.parse(fs.readFileSync(pkgPath, "utf-8"));
      } catch {
        pkg = {};
      }
    }
    const personaTomlPath = path.join(personaPath, "persona.toml");
    const scriptIndexPath = path.join(personaPath, "script", "index.toml");
    const scriptChaptersPath = path.join(personaPath, "script", "chapters.toml");

    return {
      id,
      name: pkg.fullName || pkg.name || id,
      fullName: pkg.fullName || pkg.name || id,
      description: pkg.description || "",
      archetype: pkg.archetype || "",
      avatarDataUrl: resolvePersonaAvatarDataUrl(personaPath, pkg),
      hasScript: fs.existsSync(scriptIndexPath) && fs.existsSync(scriptChaptersPath),
      hasConstraints: fs.existsSync(personaTomlPath),
      path: personaPath,
    };
  });
}

function loadUserMemories(personaId: string, cfg?: EmaGlobalConfig) {
  if (!cfg) return [];
  const memDir = path.join(getAgentStateDir(personaId, cfg), "memory", "user");
  if (!fs.existsSync(memDir)) return [];
  const items: Array<{
    id: string;
    title: string;
    summary: string;
    content: string;
    updatedAt: string;
    source: "user";
  }> = [];
  for (const file of fs.readdirSync(memDir).sort().reverse()) {
    if (!file.endsWith(".md")) continue;
    const raw = fs.readFileSync(path.join(memDir, file), "utf-8");
    const id = file.replace(/\.md$/, "");
    let title = id;
    let summary = "";
    let updatedAt = "";
    let body = raw;
    const fmMatch = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
    if (fmMatch) {
      for (const line of fmMatch[1].split(/\r?\n/)) {
        const idx = line.indexOf(":");
        if (idx <= 0) continue;
        const k = line.slice(0, idx).trim();
        const v = line.slice(idx + 1).trim();
        if (k === "name") title = v;
        else if (k === "description") summary = v;
        else if (k === "updated_at") updatedAt = v;
      }
      body = fmMatch[2].trim();
    }
    items.push({
      id,
      title,
      summary: summary || body.slice(0, 100),
      content: body,
      updatedAt,
      source: "user",
    });
  }
  return items;
}

function loadWorkspaceConfig(personaId: string, cfg?: EmaGlobalConfig) {
  const defaultPath = path.join(os.homedir(), "work", "ema-gallery", personaId);
  if (!cfg) {
    return { path: defaultPath, mode: "gallery" as const };
  }
  const agentCfgPath = path.join(getAgentStateDir(personaId, cfg), "config.toml");
  if (fs.existsSync(agentCfgPath)) {
    try {
      const parsed = parseToml(fs.readFileSync(agentCfgPath, "utf-8")) as any;
      if (parsed?.workspace && typeof parsed.workspace === "object") {
        return {
          path: String(parsed.workspace.path || defaultPath),
          mode: parsed.workspace.mode === "repo" ? ("repo" as const) : ("gallery" as const),
        };
      }
    } catch (err) {
    warnNonFatal("persona-store", err);
  }
  }
  return { path: defaultPath, mode: "gallery" as const };
}

function ownerLabel(pronouns: unknown) {
  const names = Array.isArray(pronouns)
    ? pronouns.filter((p): p is string => typeof p === "string" && !!p.trim()).map(p => p.trim())
    : [];
  const label = names.find(p => p.includes("主人")) || names[0] || "你";
  return label.replace(/^(.+?)[（(][\s\S]*$/, "$1").trim() || label;
}

/** Runtime needs only the authored labels, not the Workbench gallery,
 * training sessions, scripts or user-memory catalogue. */
export function readActorProfile(directory: string) {
  const file = path.join(directory, "persona.toml");
  const card = (fs.existsSync(file) ? parseToml(fs.readFileSync(file, "utf8")) : {}) as {
    persona?: { name?:string; display_name?:string };
    speech_style?: { pronouns_target?:unknown };
    invariants?: object;
  };
  return {
    charName: card.persona?.display_name || card.persona?.name || path.basename(directory),
    protagonistName: ownerLabel(card.speech_style?.pronouns_target),
    noStageBrackets: Object.hasOwn(card.invariants ?? {}, "no_stage_brackets"),
  };
}

/** Only Studio's first view needs the opening line of the authored script. */
export function readActorGreeting(directory: string) {
  const { charName } = readActorProfile(directory);
  const file = path.join(directory, "script", "chapters.toml");
  const script = (fs.existsSync(file) ? parseToml(fs.readFileSync(file, "utf8")) : {}) as {
    chapters?: { lines?: { type: string; text?: string }[] }[];
  };
  const line = script.chapters?.[0]?.lines?.find(l => l.type === "dialogue" && l.text);
  const text = line?.text ? String(line.text).replace(/^[「“]+|[」”]+$/g, "") : `你好，我是${charName}。`;
  return { charName, text };
}

export function getPersona(
  id: string,
  personasDir = getPersonasDir(),
  cfg?: EmaGlobalConfig,
) {
  const safeId = assertSafeId(id, "persona id");
  const personaPath = path.join(personasDir, safeId);
  if (!fs.existsSync(personaPath)) {
    return null;
  }

  const pkgPath = path.join(personaPath, "package.json");
  const personaTomlPath = path.join(personaPath, "persona.toml");
  const scriptIndexPath = path.join(personaPath, "script", "index.toml");
  const scriptChaptersPath = path.join(personaPath, "script", "chapters.toml");
  const scriptAutonomyPath = path.join(personaPath, "script", "autonomy.toml");
  const trainedAgentsMdPath = path.join(personaPath, "AGENTS.md");
  const trainedCheckpointPath = path.join(personaPath, "trained-checkpoint.json");

  const rawPackageJson = fs.existsSync(pkgPath) ? fs.readFileSync(pkgPath, "utf-8") : "";
  const rawPersonaToml = fs.existsSync(personaTomlPath)
    ? fs.readFileSync(personaTomlPath, "utf-8")
    : "";
  const rawIndexToml = fs.existsSync(scriptIndexPath)
    ? fs.readFileSync(scriptIndexPath, "utf-8")
    : "";
  const rawChaptersToml = fs.existsSync(scriptChaptersPath)
    ? fs.readFileSync(scriptChaptersPath, "utf-8")
    : "";
  const rawAutonomyToml = fs.existsSync(scriptAutonomyPath)
    ? fs.readFileSync(scriptAutonomyPath, "utf-8")
    : "";
  const trainedAgentsMd = fs.existsSync(trainedAgentsMdPath)
    ? fs.readFileSync(trainedAgentsMdPath, "utf-8")
    : "";

  let trainedSummary: any = null;
  let episodicMemories: Array<any> = [];
  if (fs.existsSync(trainedCheckpointPath)) {
    const ckpt = JSON.parse(fs.readFileSync(trainedCheckpointPath, "utf-8"));
    const retained = Array.isArray(ckpt.retainedMemoryIndex) ? ckpt.retainedMemoryIndex : [];
    episodicMemories = retained.map((m: any, idx: number) => ({
      id: m.id || `ep-${idx + 1}`,
      title: m.title || m.scene || `记忆 #${idx + 1}`,
      summary: m.summary || m.content || "",
      content: m.content || m.summary || "",
      updatedAt: m.updatedAt || "",
      source: "episodic",
    }));
    trainedSummary = {
      version: ckpt.personality?.version ?? ckpt.trainedPersonality?.version,
      epochsCompleted: ckpt.epochsCompleted,
      overallSummary: ckpt.overallSummary,
      dailyTrackSummary: ckpt.dailyTrackSummary,
      autonomyTrackSummary: ckpt.autonomyTrackSummary,
      mutationCount: ckpt.trainedPersonality?.mutationHistory?.length || 0,
      mutationHistory: ckpt.trainedPersonality?.mutationHistory || [],
      retainedMemoryCount: retained.length,
      totalMemoryCount: ckpt.allSceneMemoryIndex?.length || 0,
    };
  }

  const parsedPackageJson: any = rawPackageJson ? JSON.parse(rawPackageJson) : null;
  const parsedPersona: any = rawPersonaToml ? parseToml(rawPersonaToml) : null;
  const parsedIndex: any = rawIndexToml ? parseToml(rawIndexToml) : null;
  const parsedChapters: any = rawChaptersToml ? parseToml(rawChaptersToml) : null;
  const parsedAutonomy: any = rawAutonomyToml ? parseToml(rawAutonomyToml) : null;

  const dailyChList = Array.isArray(parsedChapters?.chapters) ? parsedChapters.chapters : [];
  const autoChList = Array.isArray(parsedAutonomy?.chapters) ? parsedAutonomy.chapters : [];
  const allChList = [...dailyChList, ...autoChList];
  const lineCount = allChList.reduce(
    (acc: number, c: any) => acc + (Array.isArray(c.lines) ? c.lines.length : 0),
    0,
  );

  const pBlock = parsedPersona?.persona || {};
  const speechObj = parsedPersona?.speech_style || {};
  const ov = trainedSummary?.overallSummary || {};
  const sessionsPath = path.join(personaPath, "training-sessions.json");
  const customSessions = fs.existsSync(sessionsPath)
    ? JSON.parse(fs.readFileSync(sessionsPath, "utf-8"))
    : [];
  const normalizedSessions = Array.isArray(customSessions)
    ? customSessions.map((s: any) => ({
        ...s,
        label: s.label || (s.type === "training" ? "训练" : "剧本"),
      }))
    : [];

  const userMemories = loadUserMemories(safeId, cfg);
  const allMemories = [...userMemories, ...episodicMemories];

  return {
    id: safeId,
    agentId: toAgentId(safeId),
    path: personaPath,
    avatarDataUrl: resolvePersonaAvatarDataUrl(personaPath, parsedPackageJson),
    speakerAvatars: getSpeakerAvatarsMap(personasDir),
    profile: {
      id: safeId,
      name: pBlock.name || parsedPackageJson?.fullName || parsedPackageJson?.name || safeId,
      displayName: pBlock.display_name || parsedPackageJson?.fullName || parsedPackageJson?.name || safeId,
      owner: ownerLabel(speechObj.pronouns_target),
      archetype: pBlock.archetype || parsedPackageJson?.archetype || "companion",
      summary: pBlock.summary || parsedPackageJson?.description || "",
      tone: speechObj.tone || "",
      rhythm: speechObj.rhythm || "",
      traits: pBlock.traits || parsedPersona?.traits || {},
      invariants: parsedPersona?.invariants || {},
    },
    chapters: allChList,
    stats: {
      chapterCount: allChList.length,
      lineCount,
      memoryCount: allMemories.length,
    },
    memories: allMemories,
    workspace: loadWorkspaceConfig(safeId, cfg),
    training: {
      sessions: normalizedSessions,
      scores: {
        hasScores: Number.isFinite(ov.finalMeanScore),
        version: trainedSummary?.version,
        epochsCompleted: trainedSummary?.epochsCompleted,
        overall: ov,
        dailyTrack: trainedSummary?.dailyTrackSummary || null,
        autonomyTrack: trainedSummary?.autonomyTrackSummary || null,
      },
      artifacts: [
        {
          file: "checkpoint",
          label: "检查点",
          skill: "ema-training",
          exists: fs.existsSync(trainedCheckpointPath),
          summary: "",
        },
        {
          file: "prompt-role",
          label: "系统提示词·角色设定",
          skill: "ema-training",
          exists: fs.existsSync(trainedAgentsMdPath) || fs.existsSync(personaTomlPath),
          summary: "",
        },
        {
          file: "prompt-personality",
          label: "系统提示词·性格设定",
          skill: "ema-training",
          exists: fs.existsSync(trainedAgentsMdPath) || fs.existsSync(personaTomlPath),
          summary: "",
        },
        {
          file: "context-memory",
          label: "上下文·记忆",
          skill: "ema-training",
          exists: allMemories.length > 0,
          summary: "",
        },
      ],
    },
    packageJson: rawPackageJson,
    personaToml: rawPersonaToml,
    indexToml: rawIndexToml,
    chaptersToml: rawChaptersToml,
    autonomyToml: rawAutonomyToml,
    trainedAgentsMd,
    trainedSummary,
    parsed: {
      packageJson: parsedPackageJson,
      persona: parsedPersona,
      index: parsedIndex,
      chapters: parsedChapters,
      autonomy: parsedAutonomy,
    },
  };
}

export function compileAndSyncPersona(
  personaId: string,
  personasDir: string,
  cfg?: EmaGlobalConfig,
) {
  const details = getPersona(personaId, personasDir, cfg);
  if (!details) {
    throw new Error(`Persona '${personaId}' not found`);
  }
  return compileAndSyncPersonaDetails(details, cfg);
}

export interface PersonaDraft {
  id?: string;
  name?: string;
  owner?: string;
  summary?: string;
  tone?: string;
  traits?: string[];
  greeting?: string;
  templateId?: string;
  avatarDataUrl?: string;
}

export function pendingPersonaDir(personasDir: string, agentId: string) {
  return path.join(personasDir, ".creating-" + agentId);
}

function assertNotProvisioning(personasDir: string, agentId: string) {
  if (fs.existsSync(pendingPersonaDir(personasDir, agentId))) {
    throw new Error("该 Agent 正在创建，请先完成原请求。");
  }
}

export function newPersonaId(body: PersonaDraft) {
  const normalizedId = (body.id || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "-");
  if (!normalizedId || normalizedId.length < 2 || !SAFE_SEGMENT_RE.test(normalizedId)) {
    throw new Error("请填写有效的角色 ID（仅限字母、数字、连字符或下划线，至少 2 个字符）");
  }

  return normalizedId;
}

export function createPersona(body: PersonaDraft, personasDir = getPersonasDir(), cfg?: EmaGlobalConfig) {
  const normalizedId = newPersonaId(body);
  fs.mkdirSync(personasDir, { recursive: true });
  const targetDir = path.join(personasDir, normalizedId);
  if (fs.existsSync(targetDir)) {
    throw new Error(`角色 ID '${normalizedId}' 已存在，请换一个标识`);
  }
  const targetAgentId = toAgentId(normalizedId);
  assertNotProvisioning(personasDir, targetAgentId);
  const collidingPersona = listPersonaIds(personasDir).find(
    id => id !== normalizedId && toAgentId(id) === targetAgentId,
  );
  if (collidingPersona) {
    throw new Error(
      `角色 ID '${normalizedId}' 与已有角色 '${collidingPersona}' 映射到相同的 Agent ID '${targetAgentId}'，请换一个标识`,
    );
  }

  writePersonaDraft(body, normalizedId, targetDir, personasDir);
  const syncResult = compileAndSyncPersona(normalizedId, personasDir, cfg);
  const persona = getPersona(normalizedId, personasDir, cfg);
  return {
    success: true,
    persona,
    syncResult,
  };
}

export function writePersonaDraft(
  body: PersonaDraft, normalizedId: string, targetDir: string, personasDir: string,
) {
  const displayName = sanitizeSingleLineText(body.name || "", normalizedId);
  const ownerName = (body.owner || "主人").trim();
  const summary = (body.summary || "安静陪伴、共同成长的终身 AI 伴侣。").trim();
  const tone = (body.tone || "自然温和、真诚克制，像熟悉的老朋友一样交流。").trim();
  const greeting = (body.greeting || `你好，${ownerName}，我是${displayName}。以后请多指教。`).trim();

  fs.mkdirSync(path.join(targetDir, "script"), { recursive: true });

  if (body.avatarDataUrl && body.avatarDataUrl.startsWith("data:image/")) {
    const match = /^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(
      body.avatarDataUrl.trim(),
    );
    if (!match) {
      throw new Error("Invalid avatar dataUrl: expected base64-encoded PNG, JPEG, or WebP");
    }
    const buf = Buffer.from(match[2], "base64");
    if (buf.length > 512 * 1024) {
      throw new Error("Avatar file too large (max 512 KiB)");
    }
    fs.writeFileSync(path.join(targetDir, "avatar.png"), buf);
  } else if (body.templateId && SAFE_SEGMENT_RE.test(body.templateId)) {
    const templateAvatar = path.join(personasDir, body.templateId, "avatar.png");
    if (fs.existsSync(templateAvatar)) {
      fs.copyFileSync(templateAvatar, path.join(targetDir, "avatar.png"));
    }
  }

  const pkgJson = {
    name: normalizedId,
    fullName: displayName,
    version: "1.0.0",
    description: summary,
    character: normalizedId,
    avatar: "avatar.png",
    archetype: "custom_companion",
    author: "User",
    license: "MIT",
  };
  fs.writeFileSync(path.join(targetDir, "package.json"), JSON.stringify(pkgJson, null, 2), "utf-8");

  const traitsMap: Record<string, string> = {};
  const inputTraits =
    Array.isArray(body.traits) && body.traits.length > 0 ? body.traits : [summary];
  inputTraits.forEach((t, idx) => {
    if (t && t.trim()) {
      traitsMap[`trait_${idx + 1}`] = t.trim();
    }
  });

  const personaTomlObj = {
    persona: {
      id: normalizedId,
      name: displayName,
      display_name: displayName,
      avatar: "avatar.png",
      archetype: "custom_companion",
      summary,
      traits: traitsMap,
    },
    speech_style: {
      tone,
      rhythm: "自然口语化表达，单次回复简洁有温度。",
      pronouns_self: ["我"],
      pronouns_target: [ownerName, "你"],
    },
    invariants: {
      natural_companion: "保持真实陪伴感，不说教，不使用生硬的客服套话。",
    },
  };
  fs.writeFileSync(path.join(targetDir, "persona.toml"), stringifyToml(personaTomlObj), "utf-8");

  const initialChapters = {
    chapters: [
      {
        id: "ch_01_first_meeting",
        title: "第一幕：初遇",
        setting: "安静的工作桌前",
        time: "初遇之时",
        lines: [
          {
            index: 1,
            global_index: 1,
            type: "monologue",
            speaker: normalizedId,
            text: `终于见到${ownerName}了，要先好好打个招呼才行。`,
          },
          {
            index: 2,
            global_index: 2,
            type: "dialogue",
            speaker: normalizedId,
            text: greeting,
          },
        ],
      },
    ],
  };
  fs.writeFileSync(
    path.join(targetDir, "script", "chapters.toml"),
    stringifyToml(initialChapters),
    "utf-8",
  );
  fs.writeFileSync(
    path.join(targetDir, "script", "index.toml"),
    stringifyToml({
      script: {
        persona_id: normalizedId,
        total_chapters: 1,
        updated_at: new Date().toISOString(),
      },
    }),
    "utf-8",
  );
}

export function updatePersonaProfile(
  body: {
    id?: string;
    displayName?: string;
    owner?: string;
    expected?: { owner?: string; displayName?: string };
    summary?: string;
    tone?: string;
    traits?: Record<string, string>;
    invariants?: Record<string, string>;
  },
  personasDir = getPersonasDir(),
  cfg?: EmaGlobalConfig,
) {
  if (!body.id) {
    throw new Error("Missing required 'id' parameter.");
  }
  const details = getPersona(body.id, personasDir, cfg);
  if (!details) {
    throw new Error(`Persona '${body.id}' not found.`);
  }
  const { expected } = body;
  if ((expected?.owner !== undefined && expected.owner !== details.profile.owner) ||
      (expected?.displayName !== undefined && expected.displayName !== details.profile.displayName)) {
    return { success: false, error: "伙伴资料已变化，请重新核对后再保存。" };
  }
  const pkg = details.parsed.packageJson || { name: details.id };
  const pToml = details.parsed.persona || {};
  if (!pToml.persona) pToml.persona = {};
  if (!pToml.speech_style) pToml.speech_style = {};
  if (!pToml.invariants) pToml.invariants = {};

  if (body.displayName !== undefined) {
    pToml.persona.display_name = sanitizeSingleLineText(body.displayName, details.id);
    pkg.fullName = pToml.persona.display_name;
  }
  if (body.summary !== undefined) {
    pToml.persona.summary = body.summary.trim();
    pkg.description = pToml.persona.summary;
  }
  if (body.owner !== undefined) {
    pToml.speech_style.pronouns_target = [body.owner.trim(), "你"];
  }
  if (body.tone !== undefined) {
    pToml.speech_style.tone = body.tone.trim();
  }
  if (body.traits && typeof body.traits === "object") {
    pToml.persona.traits = body.traits;
  }
  if (body.invariants && typeof body.invariants === "object") {
    pToml.invariants = body.invariants;
  }

  fs.writeFileSync(path.join(details.path, "package.json"), JSON.stringify(pkg, null, 2), "utf-8");
  fs.writeFileSync(path.join(details.path, "persona.toml"), stringifyToml(pToml), "utf-8");

  const syncResult = compileAndSyncPersona(details.id, personasDir, cfg);
  return {
    success: true,
    persona: getPersona(details.id, personasDir, cfg),
    syncResult,
  };
}

export function updatePersonaAvatar(
  id: string,
  dataUrl: string,
  personasDir = getPersonasDir(),
) {
  const safeId = assertSafeId(id, "persona id");
  const personaPath = path.join(personasDir, safeId);
  if (!fs.existsSync(personaPath)) {
    throw new Error(`Persona '${safeId}' not found at ${personaPath}`);
  }
  const match = /^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl.trim());
  if (!match) {
    throw new Error("Invalid avatar dataUrl: expected base64-encoded PNG, JPEG, or WebP");
  }
  const buf = Buffer.from(match[2], "base64");
  if (buf.length > 512 * 1024) {
    throw new Error("Avatar file too large (max 512 KiB)");
  }
  const targetAvatarPath = path.join(personaPath, "avatar.png");
  fs.writeFileSync(targetAvatarPath, buf);

  return {
    success: true,
    id: safeId,
    avatarDataUrl: readAvatarDataUrl(targetAvatarPath),
    timestamp: new Date().toISOString(),
  };
}

export function updatePersona(
  id: string,
  data: {
    packageJson?: string;
    personaToml?: string;
    indexToml?: string;
    chaptersToml?: string;
  },
  personasDir = getPersonasDir(),
) {
  const safeId = assertSafeId(id, "persona id");
  const personaPath = path.join(personasDir, safeId);
  if (!fs.existsSync(personaPath)) {
    throw new Error(`Persona '${safeId}' not found at ${personaPath}`);
  }

  if (data.packageJson !== undefined) {
    try {
      JSON.parse(data.packageJson);
    } catch (err: unknown) {
      throw new Error(`Invalid package.json: ${toErrorMessage(err)}`);
    }
  }
  if (data.personaToml !== undefined) {
    try {
      parseToml(data.personaToml);
    } catch (err: unknown) {
      throw new Error(`Invalid persona.toml: ${toErrorMessage(err)}`);
    }
  }
  if (data.indexToml !== undefined) {
    try {
      parseToml(data.indexToml);
    } catch (err: unknown) {
      throw new Error(`Invalid script/index.toml: ${toErrorMessage(err)}`);
    }
  }
  if (data.chaptersToml !== undefined) {
    try {
      parseToml(data.chaptersToml);
    } catch (err: unknown) {
      throw new Error(`Invalid script/chapters.toml: ${toErrorMessage(err)}`);
    }
  }

  const updatedFiles: string[] = [];
  const scriptDir = path.join(personaPath, "script");
  fs.mkdirSync(scriptDir, { recursive: true });

  if (data.packageJson !== undefined) {
    fs.writeFileSync(path.join(personaPath, "package.json"), data.packageJson, "utf-8");
    updatedFiles.push("package.json");
  }
  if (data.personaToml !== undefined) {
    fs.writeFileSync(path.join(personaPath, "persona.toml"), data.personaToml, "utf-8");
    updatedFiles.push("persona.toml");
  }
  if (data.indexToml !== undefined) {
    fs.writeFileSync(path.join(scriptDir, "index.toml"), data.indexToml, "utf-8");
    updatedFiles.push("script/index.toml");
  }
  if (data.chaptersToml !== undefined) {
    fs.writeFileSync(path.join(scriptDir, "chapters.toml"), data.chaptersToml, "utf-8");
    updatedFiles.push("script/chapters.toml");
  }

  return {
    success: true,
    id: safeId,
    updatedFiles,
    timestamp: new Date().toISOString(),
  };
}

export function appendChapterLine(
  id: string,
  chapterId: string,
  line: {
    type: "dialogue" | "monologue" | "narration" | "choice" | "transition";
    speaker?: string;
    text: string;
  },
  personasDir = getPersonasDir(),
) {
  const current = getPersona(id, personasDir);
  if (!current || !current.chaptersToml) {
    throw new Error(`Persona or chapters.toml not found for '${id}'`);
  }

  const parsed = parseToml(current.chaptersToml) as any;
  if (!parsed.chapters || !Array.isArray(parsed.chapters)) {
    throw new Error(`No chapters array found in chapters.toml`);
  }

  const chapter = parsed.chapters.find((c: any) => c.id === chapterId) || parsed.chapters[0];
  if (!chapter) {
    throw new Error(`Chapter '${chapterId}' not found`);
  }

  if (!chapter.lines) chapter.lines = [];
  const nextIndex = chapter.lines.length + 1;
  const newLine = {
    index: nextIndex,
    global_index: nextIndex,
    type: line.type,
    speaker: line.speaker || "",
    text: line.text,
  };

  chapter.lines.push(newLine);
  updatePersona(current.id, { chaptersToml: stringifyToml(parsed) }, personasDir);

  return {
    success: true,
    chapterId: chapter.id,
    addedLine: newLine,
    totalLines: chapter.lines.length,
  };
}


export function resolveTargetPersonaId(
  requestedId: string | undefined,
  personasDir: string,
): string | null {
  const trimmed = (requestedId || "").trim();
  if (trimmed) return trimmed;
  return listPersonaIds(personasDir)[0] ?? null;
}
