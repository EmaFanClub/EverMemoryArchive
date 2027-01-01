import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { parse as parseToml, stringify as stringifyToml } from "smol-toml";
import { asRecord, assertSafeId, SAFE_SEGMENT_RE, sanitizeSingleLineText, warnNonFatal } from "@prism-shadow/ema-core/config.js";
import { getAgentStateDir, toAgentId } from "@prism-shadow/ema-penguin/paths.js";
import { getPersonasDir, type EmaGlobalConfig } from "@prism-shadow/ema-penguin/project.js";
import { ActorReader, type ActorMessage } from "@prism-shadow/ema-transcript/reader.js";
import { studioSource } from "@prism-shadow/ema-cognition/speaker.js";
import { readPersonaCognition } from "./state.js";
import { compileAndSyncPersonaDetails } from "./sync.js";
import {
  appendCardLine, cardAsset, cardHeader, cardPreview, editProfile, readCardProfile, readPersonaSource,
  readTraining, resolvePersonaAvatarDataUrl, writeAvatar,
  updateCardFiles, writeDraftCard, writePersonaCard,
  type BuiltinPersonaEntry, type CardFiles, type ChapterLine, type PersonaDraft, type PersonaSource, type ProfileEdit,
} from "./card.js";

export function personaExists(personaId: string, personasDir = getPersonasDir()): boolean {
  const trimmed = (personaId || "").trim();
  return SAFE_SEGMENT_RE.test(trimmed) && hasPersonaCard(path.join(personasDir, trimmed));
}

function hasPersonaCard(dir: string) {
  return (
    fs.existsSync(path.join(dir, "persona.toml")) ||
    fs.existsSync(path.join(dir, "package.json"))
  );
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

/** Contributed cards stay in the catalog until the user explicitly imports them. */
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
  cardId: unknown,
  builtinPersonas?: readonly BuiltinPersonaEntry[],
  targetId?: unknown,
) {
  if (typeof cardId !== "string" || !cardId.trim()) throw new Error("Missing required 'cardId' parameter.");
  if (targetId !== undefined && typeof targetId !== "string") throw new Error("Invalid targetId.");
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

export function getSpeakerAvatarsMap(personasDir = getPersonasDir()): Record<string, string> {
  const avatars: Record<string, string> = {};
  for (const id of listPersonaIds(personasDir)) {
    const url = resolvePersonaAvatarDataUrl(path.join(personasDir, id));
    if (url) avatars[id] = url;
  }
  return avatars;
}

/** The same directory membership as the gallery, without loading cards or images. */
export function listPersonaIds(personasDir = getPersonasDir()): string[] {
  if (!fs.existsSync(personasDir)) return [];
  return fs.readdirSync(personasDir, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && SAFE_SEGMENT_RE.test(entry.name))
    .map(entry => entry.name);
}

/** An exact id wins. A name hint must identify the same companion, and only that companion. */
export function personaName(personasDir: string, id: string, target?: string) {
  if (!id) return "";
  if (!SAFE_SEGMENT_RE.test(id)) return;
  const label = (key: string) => cardHeader(path.join(personasDir, key)).name;
  if (target === undefined) return label(id);
  const ids = listPersonaIds(personasDir);
  if (ids.includes(target)) return target === id ? label(id) : undefined;
  if (!ids.includes(id)) return;
  const name = label(id);
  return name.includes(target) && !ids.some(key => key !== id && label(key).includes(target)) ? name : undefined;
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

const noteDir = (id: string, cfg: EmaGlobalConfig) => path.join(getAgentStateDir(id, cfg), "memory", "user");

function loadUserMemories(personaId: string, cfg?: EmaGlobalConfig, edit?: NoteEdit) {
  if (!cfg) return [];
  const memDir = noteDir(personaId, cfg);
  const files = new Set(fs.existsSync(memDir) ? fs.readdirSync(memDir) : []);
  if (edit) {
    const file = edit.id + ".md";
    if (edit.text === undefined) files.delete(file);
    else files.add(file);
  }
  const notes = [...files].filter(file => file.endsWith(".md")).sort().reverse();
  return notes.map(file => {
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
    return {
      id,
      title,
      summary: summary || body.slice(0, 100),
      content: body,
      updatedAt,
      source: "user" as const,
    };
  });
}

export function personaWorkspace(personaId: string, cfg?: EmaGlobalConfig, change?: { path: string; mode: unknown }) {
  const id = assertSafeId(personaId, "persona id");
  const home = path.resolve(os.homedir());
  const gallery = { path: path.join(home, "work", "ema-gallery", id), mode: "gallery" as const };
  if (!cfg) return gallery;
  const agent = getAgentStateDir(id, cfg), file = path.join(agent, "config.toml");
  const read = (): Record<string, unknown> => fs.existsSync(file) ? parseToml(fs.readFileSync(file, "utf8")) : {};
  if (change) {
    const directory = change.path ? path.resolve(change.path) : gallery.path;
    const forbidden = [path.resolve(cfg.appDataDir), path.resolve(cfg.personasDir),
      path.join(home, ".penguin"), path.join(home, ".ssh"), "/etc"];
    if (directory === path.parse(directory).root || directory === home || forbidden.some(root => {
      const rel = path.relative(root, directory);
      return !rel.startsWith("..") && !path.isAbsolute(rel);
    })) throw Error("Workspace path cannot point to system root, home root, or Penguin/EMA internal directories.");
    const config = read();
    const workspace = { path: directory, mode: change.mode === "repo" ? "repo" as const : "gallery" as const };
    fs.mkdirSync(agent, { recursive: true });
    fs.writeFileSync(file, stringifyToml({ ...config, workspace }), "utf8");
    return workspace;
  }
  try {
    const workspace = asRecord(read().workspace);
    return { path: String(workspace.path || gallery.path), mode: workspace.mode === "repo" ? "repo" as const : "gallery" as const };
  } catch (err) { warnNonFatal("persona-store", err); }
  return gallery;
}

export function getPersona(
  id: string,
  personasDir = getPersonasDir(),
  cfg?: EmaGlobalConfig,
) {
  const safeId = assertSafeId(id, "persona id");
  const personaPath = path.join(personasDir, safeId);
  if (!fs.existsSync(personaPath)) return null;
  return personaDetails(readPersonaSource(personaPath, safeId, toAgentId(safeId)), cfg);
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

function recentNote(directory: string) {
  let last: ActorMessage | undefined;
  new ActorReader(directory).scan(m => {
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

export function editPersonaNote(personaId: string, cfg: EmaGlobalConfig,
  change: { id: string } | { title: unknown; content: unknown } | "consolidate") {
  const id = assertSafeId(personaId, "persona id");
  let edit: NoteEdit;
  if (change !== "consolidate" && "id" in change) edit = { id: change.id };
  else {
    const excerpt = change === "consolidate";
    const note = excerpt ? recentNote(path.join(cfg.personasDir, id)) : change;
    if (!note) return;
    const title = typeof note.title === "string" ? sanitizeSingleLineText(note.title) : "";
    const content = typeof note.content === "string" ? note.content.trim() : "";
    if (!title || !content) throw Error("请填写记忆标题与内容");
    const description = sanitizeSingleLineText(excerpt ? content : content.slice(0, 100));
    edit = {
      id: `${excerpt ? "session-note" : "mem"}-${Date.now().toString(36)}`,
      text: ["---", `name: ${title}`, `description: ${description}`,
        `updated_at: ${new Date().toISOString().slice(0, 10)}`, "---", "", content].join("\n"),
    };
  }
  // Prepare the response before committing. A broken preview must not turn a write into a retry.
  const directory = noteDir(id, cfg);
  const file = path.join(directory, assertSafeId(edit.id, "memoryId") + ".md");
  const notes = loadUserMemories(id, cfg, edit);
  let retained: unknown[] = [];
  try { retained = readTraining(path.join(cfg.personasDir, id)).retained; }
  catch { warnNonFatal("persona-store", "Training preview unavailable."); }
  const persona = { id, memories: withEpisodes(notes, retained) };
  if (edit.text === undefined) {
    const changed = fs.existsSync(file);
    if (changed) fs.rmSync(file);
    return { persona, changed };
  }
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(file, edit.text, "utf8");
  return { persona, changed: true };
}

function personaDetails(source: PersonaSource, cfg?: EmaGlobalConfig) {
  const { id, path: directory, parsed } = source;
  const { trainedSummary, retained } = readTraining(directory);
  const file = path.join(directory, "training-sessions.json");
  const sessions = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : [];
  return {
    ...source,
    avatarDataUrl: resolvePersonaAvatarDataUrl(directory, parsed.packageJson),
    memories: withEpisodes(loadUserMemories(id, cfg), retained),
    workspace: personaWorkspace(id, cfg),
    training: {
      sessions: Array.isArray(sessions) ? sessions : [],
      scores: { overall: trainedSummary?.overallSummary || {} },
      artifacts: [
        { file: "checkpoint", label: "训练摘要", exists: !!trainedSummary },
        { file: "prompt-role", label: "当前角色资料", exists: !!(source.personaToml || source.packageJson) },
      ],
    },
  };
}

function existingPersona(id: string, personasDir: string) {
  const safeId = assertSafeId(id, "persona id");
  const directory = path.join(personasDir, safeId);
  if (!fs.existsSync(directory)) throw new Error(`Persona '${safeId}' not found`);
  return { id: safeId, directory };
}

function personaSource(id: string, personasDir: string) {
  const target = existingPersona(id, personasDir);
  return readPersonaSource(target.directory, target.id, toAgentId(target.id));
}

export function compileAndSyncPersona(id: string, personasDir: string, cfg?: EmaGlobalConfig) {
  return compileAndSyncPersonaDetails(personaSource(id, personasDir), cfg);
}

export function trainPersona(id: string, personasDir: string, cfg?: EmaGlobalConfig) {
  const source = personaSource(id, personasDir);
  const syncResult = compileAndSyncPersonaDetails(source, cfg);
  return { success: true, syncResult, persona: personaDetails(source, cfg) };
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
  const target = existingPersona(id, personasDir);
  return {
    success: true,
    id: target.id,
    avatarDataUrl: writeAvatar(target.directory, dataUrl),
    timestamp: new Date().toISOString(),
  };
}

export function updatePersona(
  id: string,
  data: CardFiles,
  personasDir = getPersonasDir(),
) {
  const target = existingPersona(id, personasDir);
  return {
    success: true,
    id: target.id,
    updatedFiles: updateCardFiles(target.directory, data),
    timestamp: new Date().toISOString(),
  };
}

export function appendChapterLine(id: string, chapterId: string, line: ChapterLine, personasDir = getPersonasDir()) {
  return appendCardLine(path.join(personasDir, assertSafeId(id, "persona id")), chapterId, line);
}

export function resolveTargetPersonaId(
  requestedId: string | undefined,
  personas: string | readonly string[],
): string | null {
  const trimmed = (requestedId || "").trim();
  if (trimmed) return trimmed;
  const ids = typeof personas === "string" ? listPersonaIds(personas) : personas;
  return ids.length === 1 ? ids[0] : null;
}

export function findPersonaId(requestedId: unknown, personasDir: string): string | null {
  const ids = listPersonaIds(personasDir);
  const id = resolveTargetPersonaId(typeof requestedId === "string" ? requestedId : undefined, ids);
  return id && ids.includes(id) ? id : null;
}

/** Directory membership excludes links; a legacy archive need not have a published card. */
export function findPersonaDirectory(requestedId: string, personasDir: string) {
  const id = findPersonaId(requestedId, personasDir);
  if (!id) return;
  const dir = path.join(personasDir, id);
  return { id, dir, published: hasPersonaCard(dir) };
}
