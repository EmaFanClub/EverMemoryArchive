import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { parse as parseToml, stringify as stringifyToml } from "smol-toml";
import { ActorReader, ActorStoreError } from "@prism-shadow/ema-transcript/reader.js";
import type { EmaGlobalConfig } from "@prism-shadow/ema-penguin/project.js";
import type { BuiltinPersonaEntry } from "../persona-contract.js";
import {
  SAFE_SEGMENT_RE,
  assertSafeId,
  getAgentStateDir,
  getPersonasDir,
  toAgentId,
  warnNonFatal,
} from "../shared.js";
import { compileAndSyncPersonaDetails, readPersonaCognition } from "./persona-sync.js";
import {
  AVATAR_EXTS, cardAsset, editProfile, readCardProfile, readPersonaSource,
  updateCardFiles, writeDraftCard, writePersonaCard,
  type CardFiles, type CardPackage, type PersonaDraft, type PersonaSource, type ProfileEdit,
} from "@prism-shadow/ema-persona/card.js";

const MAX_AVATAR_BYTES = 512 * 1024;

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
  try { return new ActorReader(path.join(personasDir, id)).instance || undefined; }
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
  if (!AVATAR_EXTS.has(ext)) return null;

  let fd: number | undefined;
  try {
    const resolved = path.resolve(filePath);
    if (allowedRootDir) {
      const rel = path.relative(fs.realpathSync(allowedRootDir), fs.realpathSync(resolved));
      if (rel.startsWith("..") || path.isAbsolute(rel)) return null;
    }
    fd = fs.openSync(resolved, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || !stat.size || stat.size > MAX_AVATAR_BYTES) return null;
    // Read one bounded snapshot, refusing a file that grew or shrank during the read.
    const data = Buffer.allocUnsafe(stat.size + 1);
    let n = 0;
    while (n < data.length) {
      const bytes = fs.readSync(fd, data, n, data.length - n, null);
      if (!bytes) break;
      n += bytes;
    }
    if (n !== stat.size) return null;
    const mime = ext === ".webp" ? "webp" : ext === ".png" ? "png" : "jpeg";
    return `data:image/${mime};base64,${data.toString("base64", 0, n)}`;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) try { fs.closeSync(fd); } catch { /* optional preview */ }
  }
}

export function resolvePersonaAvatarDataUrl(personaPath: string, pkg?: { avatar?: unknown } | null): string | null {
  const avatar = typeof pkg?.avatar === "string" ? pkg.avatar.trim() : "";
  const candidates = new Set<string>();
  if (avatar && !/[/\\]|\.\.|\0/.test(avatar)) candidates.add(avatar);
  candidates.add("avatar.png").add("avatar.webp").add("avatar.jpg");
  for (const name of candidates) {
    const url = readAvatarDataUrl(path.join(personaPath, name), personaPath);
    if (url) return url;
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

export function cardHeader(dir: string) {
  let pkg: CardPackage;
  try {
    pkg = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
  } catch {
    pkg = {};
  }
  return { pkg, name: pkg.fullName || pkg.name || path.basename(dir) };
}

function cardPreview(dir: string) {
  const { pkg, name } = cardHeader(dir);
  const assets = {
    archetype: pkg.archetype || "",
    avatarDataUrl: resolvePersonaAvatarDataUrl(dir, pkg),
    hasScript: ["index.toml", "chapters.toml"].every(file => fs.existsSync(path.join(dir, "script", file))),
    hasConstraints: fs.existsSync(path.join(dir, "persona.toml")),
  };
  return { pkg, name, assets };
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

    const { pkg, assets } = cardPreview(entry.personaDir);
    cards.push({
      id: entry.personaId,
      name: entry.name || pkg.name || entry.personaId,
      displayName: entry.displayName || pkg.fullName || entry.name || entry.personaId,
      description: entry.description || pkg.description || "",
      ...assets,
      ...(entry.packageName ? { packageName: entry.packageName } : {}),
      imported: fs.existsSync(path.join(personasDir, entry.personaId)),
    });
  }
  return cards;
}

/** Resolve only a registered package. Parsing it never consults the current installation. */
export function parsePersonaCard(
  cardId: string,
  builtinPersonas?: readonly BuiltinPersonaEntry[],
  targetId?: string,
) {
  const safeCardId = assertSafeId(cardId, "card id");
  const entry = builtinPersonas?.find(b => b.personaId === safeCardId);
  if (!entry || !fs.lstatSync(entry.personaDir, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error(`Persona card '${safeCardId}' not found`);
  }
  const id = assertSafeId(targetId?.trim() || safeCardId, "persona id");
  const { profile } = readCardProfile(entry.personaDir, id);
  return {
    cardId: safeCardId, id, name: profile.displayName || profile.name || id,
    importedFrom: entry.packageName || entry.contributionId, personaDir: entry.personaDir,
  };
}

/** Offline template copy only. Studio publishes through provisionPersona. */
export function importPersonaCard(
  cardId: string,
  personasDir = getPersonasDir(),
  builtinPersonas?: readonly BuiltinPersonaEntry[],
  cfg?: EmaGlobalConfig,
  options?: { targetId?: string; overwrite?: boolean },
) {
  const card = parsePersonaCard(cardId, builtinPersonas, options?.targetId);
  const targetId = card.id;
  const targetDir = path.join(personasDir, targetId);
  const target = fs.lstatSync(targetDir, { throwIfNoEntry: false });
  if (target && (!target.isDirectory() || !options?.overwrite)) {
    throw new Error(`Persona '${targetId}' already exists`);
  }
  if (target && fs.readdirSync(targetDir, { encoding: "utf8", recursive: true }).some(
    file => !cardAsset(targetDir, path.join(targetDir, file)),
  )) {
    throw new Error("已有注册、聊天或投递记录，请为角色卡选择新的 ID。");
  }
  assertAgentAvailable(personasDir, targetId);

  fs.mkdirSync(personasDir, { recursive: true });
  if (target) fs.rmSync(targetDir, { recursive: true, force: true });
  writePersonaCard(card, targetDir);

  return {
    success: true,
    id: targetId,
    importedFrom: card.importedFrom,
    persona: getPersona(targetId, personasDir, cfg),
  };
}

function speakerAvatars(personasDir: string, selected?: PersonaSource) {
  const avatars: Record<string, string> = {};
  for (const id of listPersonaIds(personasDir)) {
    const pkg = selected?.id === id ? selected.parsed.packageJson : undefined;
    const url = resolvePersonaAvatarDataUrl(path.join(personasDir, id), pkg);
    if (url) avatars[id] = url;
  }
  return avatars;
}

export function getSpeakerAvatarsMap(personasDir = getPersonasDir()): Record<string, string> {
  return speakerAvatars(personasDir);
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
    const { pkg, name, assets } = cardPreview(personaPath);
    return {
      id,
      name,
      fullName: name,
      description: pkg.description || "",
      ...assets,
      path: personaPath,
    };
  });
}

type NoteEdit = { id: string; text?: string };

function loadUserMemories(personaId: string, cfg?: EmaGlobalConfig, edit?: NoteEdit) {
  if (!cfg) return [];
  const memDir = path.join(getAgentStateDir(personaId, cfg), "memory", "user");
  const files = new Set(fs.existsSync(memDir) ? fs.readdirSync(memDir) : []);
  if (edit) {
    const file = edit.id + ".md";
    if (edit.text === undefined) files.delete(file);
    else files.add(file);
  }
  const items: Array<{
    id: string;
    title: string;
    summary: string;
    content: string;
    updatedAt: string;
    source: "user";
  }> = [];
  for (const file of [...files].sort().reverse()) {
    if (!file.endsWith(".md")) continue;
    const id = file.slice(0, -3);
    const raw = edit?.id === id && edit.text !== undefined ? edit.text : fs.readFileSync(path.join(memDir, file), "utf8");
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

export function getPersona(
  id: string,
  personasDir = getPersonasDir(),
  cfg?: EmaGlobalConfig,
) {
  const safeId = assertSafeId(id, "persona id");
  const personaPath = path.join(personasDir, safeId);
  if (!fs.existsSync(personaPath)) return null;
  return personaDetails(readPersonaSource(personaPath, safeId, toAgentId(safeId)), personasDir, cfg);
}

export function readTraining(directory: string) {
  const file = path.join(directory, "trained-checkpoint.json");
  if (!fs.existsSync(file)) return { trainedSummary: null, retained: [] };
  const ckpt = JSON.parse(fs.readFileSync(file, "utf8"));
  const retained = Array.isArray(ckpt.retainedMemoryIndex) ? ckpt.retainedMemoryIndex : [];
  const trainedSummary = {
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
  return { trainedSummary, retained };
}

function withEpisodes(notes: ReturnType<typeof loadUserMemories>, retained: unknown[]) {
  return [...notes, ...retained.map((m: any, idx) => ({
    id: m.id || `ep-${idx + 1}`,
    title: m.title || m.scene || `记忆 #${idx + 1}`,
    summary: m.summary || m.content || "",
    content: m.content || m.summary || "",
    updatedAt: m.updatedAt || "",
    source: "episodic",
  }))];
}

// Prepare the response before committing a note. A broken training preview
// cannot erase a user's notes or turn a successful write into a retry.
export function readPersonaMemories(id: string, personasDir: string, cfg: EmaGlobalConfig, edit: NoteEdit) {
  const safeId = assertSafeId(id, "persona id");
  const notes = loadUserMemories(safeId, cfg, edit);
  try {
    const { retained } = readTraining(path.join(personasDir, safeId));
    return { id: safeId, memories: withEpisodes(notes, retained) };
  } catch {
    warnNonFatal("persona-store", "Training preview unavailable.");
    return { id: safeId, memories: notes };
  }
}

// Only the full workbench view needs every avatar, training run and saved memory.
function personaDetails(source: PersonaSource, personasDir: string, cfg?: EmaGlobalConfig) {
  const { id: safeId, path: personaPath, parsed } = source;
  const read = (file: string) => fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
  const rawIndexToml = read(path.join(personaPath, "script", "index.toml"));
  const { trainedSummary, retained } = readTraining(personaPath);
  const memories = withEpisodes(loadUserMemories(safeId, cfg), retained);
  const avatars = speakerAvatars(personasDir, source);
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

  return {
    ...source,
    avatarDataUrl: Object.hasOwn(avatars, safeId) ? avatars[safeId] : null,
    speakerAvatars: avatars,
    stats: { ...source.stats, memoryCount: memories.length },
    memories,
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
        { file: "checkpoint", label: "训练摘要", exists: !!trainedSummary },
        { file: "prompt-role", label: "当前角色资料", exists: !!(source.personaToml || source.packageJson) },
      ],
    },
    indexToml: rawIndexToml,
    trainedSummary,
    parsed: { ...parsed, index: rawIndexToml ? parseToml(rawIndexToml) : null },
  };
}

function personaSource(id: string, personasDir: string) {
  const safeId = assertSafeId(id, "persona id");
  const dir = path.join(personasDir, safeId);
  if (!fs.existsSync(dir)) throw new Error(`Persona '${id}' not found`);
  return readPersonaSource(dir, safeId, toAgentId(safeId));
}

export function compileAndSyncPersona(id: string, personasDir: string, cfg?: EmaGlobalConfig) {
  return compileAndSyncPersonaDetails(personaSource(id, personasDir), cfg);
}

export function trainPersona(id: string, personasDir: string, cfg?: EmaGlobalConfig) {
  const source = personaSource(id, personasDir);
  const syncResult = compileAndSyncPersonaDetails(source, cfg);
  return { success: true, syncResult, persona: personaDetails(source, personasDir, cfg) };
}

export function pendingPersonaDir(personasDir: string, agentId: string) {
  return path.join(personasDir, ".creating-" + agentId);
}

function assertAgentAvailable(personasDir: string, id: string) {
  const agentId = toAgentId(id);
  if (fs.existsSync(pendingPersonaDir(personasDir, agentId))) {
    throw new Error("该 Agent 正在创建，请先完成原请求。");
  }
  const alias = listPersonaIds(personasDir).find(existing => existing !== id && toAgentId(existing) === agentId);
  if (alias) {
    throw new Error(`角色 ID '${id}' 与已有角色 '${alias}' 映射到相同的 Agent ID '${agentId}'，请换一个标识`);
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
  assertAgentAvailable(personasDir, normalizedId);

  writePersonaDraft(body, normalizedId, targetDir, personasDir);
  return trainPersona(normalizedId, personasDir, cfg);
}

function writeAvatar(directory: string, dataUrl: string) {
  const match = /^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl.trim());
  if (!match) {
    throw new Error("Invalid avatar dataUrl: expected base64-encoded PNG, JPEG, or WebP");
  }
  const buf = Buffer.from(match[2], "base64");
  if (buf.length > MAX_AVATAR_BYTES) throw new Error("Avatar file too large (max 512 KiB)");
  const file = path.join(directory, "avatar.png");
  fs.writeFileSync(file, buf);
  return `data:image/png;base64,${buf.toString("base64")}`;
}

export function writePersonaDraft(
  body: PersonaDraft, normalizedId: string, targetDir: string, personasDir: string,
) {
  const displayName = sanitizeSingleLineText(body.name || "", normalizedId);
  fs.mkdirSync(path.join(targetDir, "script"), { recursive: true });
  if (body.avatarDataUrl?.startsWith("data:image/")) {
    writeAvatar(targetDir, body.avatarDataUrl);
  } else if (body.templateId && SAFE_SEGMENT_RE.test(body.templateId)) {
    const templateAvatar = path.join(personasDir, body.templateId, "avatar.png");
    if (fs.existsSync(templateAvatar)) {
      fs.copyFileSync(templateAvatar, path.join(targetDir, "avatar.png"));
    }
  }
  writeDraftCard(body, normalizedId, displayName, targetDir);
}

export function updatePersonaProfile(
  body: ProfileEdit, personasDir = getPersonasDir(), cfg?: EmaGlobalConfig,
) {
  if (!body.id) throw new Error("Missing required 'id' parameter.");
  const source = personaSource(body.id, personasDir);
  const displayName = body.displayName === undefined ? undefined : sanitizeSingleLineText(body.displayName, source.id);
  const change = editProfile(source, { ...body, displayName });
  if (!change) return { success: false as const, error: "伙伴资料已变化，请重新核对后再保存。" };

  // A corrupt snapshot must fail before either write. Sync the same authored source.
  const snapshot = cfg && readPersonaCognition(source.path, source.agentId);
  if (change.updatePackage) fs.writeFileSync(path.join(source.path, "package.json"), source.packageJson);
  fs.writeFileSync(path.join(source.path, "persona.toml"), source.personaToml);
  const syncResult = compileAndSyncPersonaDetails(source, cfg, snapshot);
  return { success: true as const, before: change.before, persona: { id: source.id, profile: source.profile }, syncResult };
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
  const avatarDataUrl = writeAvatar(personaPath, dataUrl);

  return {
    success: true,
    id: safeId,
    avatarDataUrl,
    timestamp: new Date().toISOString(),
  };
}

export function updatePersona(
  id: string,
  data: CardFiles,
  personasDir = getPersonasDir(),
) {
  const safeId = assertSafeId(id, "persona id");
  const personaPath = path.join(personasDir, safeId);
  if (!fs.existsSync(personaPath)) {
    throw new Error(`Persona '${safeId}' not found at ${personaPath}`);
  }
  const updatedFiles = updateCardFiles(personaPath, data);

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
  const safeId = assertSafeId(id, "persona id");
  const file = path.join(personasDir, safeId, "script", "chapters.toml");
  const raw = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
  if (!raw) throw new Error(`Persona or chapters.toml not found for '${id}'`);
  const parsed = parseToml(raw) as { chapters?: { id?: string; lines?: unknown[] }[] };
  if (!Array.isArray(parsed.chapters)) {
    throw new Error(`No chapters array found in chapters.toml`);
  }

  const chapter = parsed.chapters.find(c => c.id === chapterId) || parsed.chapters[0];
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
  fs.writeFileSync(file, stringifyToml(parsed));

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
  const ids = listPersonaIds(personasDir);
  return ids.length === 1 ? ids[0] : null;
}
