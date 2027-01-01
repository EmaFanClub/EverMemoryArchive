import * as fs from "node:fs";
import * as path from "node:path";
import { parse as parseToml, stringify as stringifyToml } from "smol-toml";

/** Metadata for a read-only persona card supplied by an installation. */
export interface EmaPersonaCardContribution {
  /** Persona directory and API identifier (e.g. `"aoi_rei"`, `"sakana-kawaii"`). */
  personaId: string;
  /** Short canonical character name (e.g. `"苍星怜"`, `"大肥鱼"`). */
  name: string;
  /** Display name shown in the Studio companion selector. */
  displayName: string;
  /** Optional short description for the character card. */
  description?: string;
  /** Optional npm package name contributing this persona card. */
  packageName?: string;
}

/** Resolved built-in persona card available for import. */
export interface BuiltinPersonaEntry extends EmaPersonaCardContribution {
  contributionId: string;
  personaDir: string;
}

// A contributed card carries authored assets, never an installation's logs or grants.
export const AVATAR_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp"]);
const CARD_FILES = new Set([
  "package.json", "persona.toml", "AGENTS.md", "trained-checkpoint.json", "training-sessions.json",
]);
export function cardAsset(root: string, file: string) {
  const relative = path.relative(root, file);
  const stat = fs.lstatSync(file);
  if (relative === "script") return stat.isDirectory();
  if (!stat.isFile()) return false;
  const { dir, ext } = path.parse(relative);
  if (dir) return dir === "script" && ext === ".toml";
  return CARD_FILES.has(relative) || AVATAR_EXTS.has(ext.toLowerCase());
}

export function writePersonaCard(card: { personaDir: string }, dir: string) {
  fs.cpSync(card.personaDir, dir, {
    recursive: true,
    filter: file => file === card.personaDir || cardAsset(card.personaDir, file),
  });
}

export type CardPackage = { name?: string; fullName?: string; description?: string; archetype?: string; avatar?: string };
export type CardDocument = {
  persona?: { name?: string; display_name?: string; archetype?: string; summary?: string; traits?: Record<string, unknown> };
  speech_style?: { tone?: string; rhythm?: string; pronouns_self?: unknown; pronouns_target?: unknown; forbidden_quirks?: unknown };
  traits?: Record<string, unknown>;
  invariants?: Record<string, unknown>;
};

export function ownerLabel(pronouns: unknown, fallback = "你") {
  const names = Array.isArray(pronouns)
    ? pronouns.filter((p): p is string => typeof p === "string" && !!p.trim()).map(p => p.trim())
    : [];
  const label = names.find(p => p.includes("主人")) || names[0];
  if (!label) return fallback;
  return label.replace(/^(.+?)[（(][\s\S]*$/, "$1").trim() || label;
}

function text(dir: string, name: string) {
  const file = path.join(dir, name);
  return fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
}

const MAX_AVATAR_BYTES = 512 * 1024;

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

export function writeAvatar(directory: string, dataUrl: string) {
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

export function cardHeader(dir: string) {
  let pkg: CardPackage;
  try {
    pkg = JSON.parse(text(dir, "package.json") || "{}");
  } catch {
    pkg = {};
  }
  return { pkg, name: pkg.fullName || pkg.name || path.basename(dir) };
}

export function cardPreview(dir: string) {
  const { pkg, name } = cardHeader(dir);
  const assets = {
    archetype: pkg.archetype || "",
    avatarDataUrl: resolvePersonaAvatarDataUrl(dir, pkg),
    hasScript: ["index.toml", "chapters.toml"].every(file => fs.existsSync(path.join(dir, "script", file))),
    hasConstraints: fs.existsSync(path.join(dir, "persona.toml")),
  };
  return { pkg, name, assets };
}

function parse<T>(raw: string) {
  return raw ? parseToml(raw) as T : null;
}

/** Foreground and observation need only the current directory's authored labels. */
export function readActorProfile(directory: string) {
  const card = parse<CardDocument>(text(directory, "persona.toml"));
  return {
    charName: card?.persona?.display_name || card?.persona?.name || path.basename(directory),
    protagonistName: ownerLabel(card?.speech_style?.pronouns_target),
    noStageBrackets: Object.hasOwn(card?.invariants ?? {}, "no_stage_brackets"),
  };
}

function profileOf(id: string, persona: CardDocument | null, pkg: CardPackage | null) {
  const role = persona?.persona;
  const speech = persona?.speech_style;
  const label = pkg?.fullName || pkg?.name || id;
  return {
    id, name: role?.name || label, displayName: role?.display_name || label,
    owner: ownerLabel(speech?.pronouns_target),
    archetype: role?.archetype || pkg?.archetype || "companion",
    summary: role?.summary || pkg?.description || "",
    tone: speech?.tone || "", rhythm: speech?.rhythm || "",
    traits: role?.traits || persona?.traits || {}, invariants: persona?.invariants || {},
  };
}

export function readCardProfile(dir: string, id: string) {
  const packageJson = text(dir, "package.json");
  const personaToml = text(dir, "persona.toml");
  const pkg: CardPackage | null = packageJson ? JSON.parse(packageJson) : null;
  const persona = parse<CardDocument>(personaToml);
  return { packageJson, personaToml, parsed: { packageJson: pkg, persona }, profile: profileOf(id, persona, pkg) };
}

export type CardScript = { chapters?: { id?: string; lines?: unknown[] }[] };

function readScripts(dir: string) {
  const chaptersToml = text(dir, "script/chapters.toml");
  const autonomyToml = text(dir, "script/autonomy.toml");
  const chapters = parse<CardScript>(chaptersToml);
  const autonomy = parse<CardScript>(autonomyToml);
  const all = [chapters, autonomy].flatMap(s => Array.isArray(s?.chapters) ? s.chapters : []);
  return {
    chaptersToml, autonomyToml, chapters: all,
    stats: {
      chapterCount: all.length,
      lineCount: all.reduce((n, c) => n + (Array.isArray(c.lines) ? c.lines.length : 0), 0),
    },
    parsed: { chapters, autonomy },
  };
}

/** The authoring source: no installation history, avatars, memory or training output. */
export function readPersonaSource(dir: string, id: string, agentId: string) {
  const card = readCardProfile(dir, id);
  const scripts = readScripts(dir);
  return { id, agentId, path: dir, ...card, ...scripts, parsed: { ...card.parsed, ...scripts.parsed } };
}

export type PersonaSource = ReturnType<typeof readPersonaSource>;
export type ProfileEdit = {
  id?: string;
  displayName?: string;
  owner?: string;
  expected?: { owner?: string; displayName?: string };
  summary?: string;
  tone?: string;
  traits?: Record<string, string>;
  invariants?: Record<string, string>;
};

/** Compare against the actual profile. No file is touched until the host validates its snapshot. */
export function editProfile(source: PersonaSource, edit: ProfileEdit) {
  const { profile, parsed } = source;
  const { expected, displayName, summary, owner, tone, traits, invariants } = edit;
  if ((expected?.owner !== undefined && expected.owner !== profile.owner) ||
      (expected?.displayName !== undefined && expected.displayName !== profile.displayName)) return;

  const before = {
    ...(owner !== undefined && { owner: profile.owner }),
    ...(displayName !== undefined && { displayName: profile.displayName }),
  };
  const persona = parsed.persona ?? {};
  const pkg = parsed.packageJson ?? { name: source.id };
  let updatePackage = false;
  if (displayName !== undefined) {
    (persona.persona ??= {}).display_name = displayName;
    updatePackage = pkg.fullName !== displayName;
    pkg.fullName = displayName;
  }
  if (summary !== undefined) {
    const value = summary.trim();
    (persona.persona ??= {}).summary = value;
    updatePackage ||= pkg.description !== value;
    pkg.description = value;
  }
  if (owner !== undefined) (persona.speech_style ??= {}).pronouns_target = [owner.trim(), "你"];
  if (tone !== undefined) (persona.speech_style ??= {}).tone = tone.trim();
  if (traits && typeof traits === "object") (persona.persona ??= {}).traits = traits;
  if (invariants && typeof invariants === "object") persona.invariants = invariants;

  parsed.persona = persona;
  source.personaToml = stringifyToml(persona);
  if (updatePackage) {
    parsed.packageJson = pkg;
    source.packageJson = JSON.stringify(pkg, null, 2);
  }
  source.profile = profileOf(source.id, persona, parsed.packageJson);
  return { before, updatePackage };
}

export function profileChange(before: ProfileEdit, saved: PersonaSource["profile"]) {
  const renamed = before.displayName !== undefined && before.displayName !== saved.displayName;
  const addressed = before.owner !== undefined && before.owner !== saved.owner;
  if (!renamed && !addressed) return;
  return {
    summary: renamed ? (addressed ? "已修改名字和称呼" : "已修改名字") : "已修改称呼",
    name: saved.displayName,
    ...(renamed && before.displayName && before.displayName.length <= 128 && { oldName: before.displayName }),
    ...(addressed && before.owner && saved.owner && before.owner.length <= 128 && saved.owner.length <= 128 &&
      { before: before.owner, after: saved.owner }),
  };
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

export function writeDraftCard(body: PersonaDraft, normalizedId: string, displayName: string, targetDir: string) {
  const ownerName = (body.owner || "主人").trim();
  const summary = (body.summary || "安静陪伴、共同成长的终身 AI 伴侣。").trim();
  const tone = (body.tone || "自然温和、真诚克制，像熟悉的老朋友一样交流。").trim();
  const greeting = (body.greeting || `你好，${ownerName}，我是${displayName}。以后请多指教。`).trim();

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

const editableFiles = {
  packageJson: "package.json", personaToml: "persona.toml",
  indexToml: "script/index.toml", chaptersToml: "script/chapters.toml",
} as const;
export type CardFiles = Partial<Record<keyof typeof editableFiles, string>>;

/** Validate every supplied file before replacing the first one. */
export function updateCardFiles(directory: string, data: CardFiles) {
  const writes: [string, string][] = [];
  for (const key of Object.keys(editableFiles) as (keyof CardFiles)[]) {
    const raw = data[key];
    if (raw === undefined) continue;
    const file = editableFiles[key];
    try {
      if (key === "packageJson") JSON.parse(raw);
      else parseToml(raw);
    } catch (err) {
      throw new Error(`Invalid ${file}: ${err instanceof Error ? err.message : String(err)}`);
    }
    writes.push([file, raw]);
  }
  if (writes.some(([file]) => file.startsWith("script/")))
    fs.mkdirSync(path.join(directory, "script"), { recursive: true });
  for (const [file, raw] of writes) fs.writeFileSync(path.join(directory, file), raw);
  return writes.map(([file]) => file);
}

export type ChapterLine = {
  type: "dialogue" | "monologue" | "narration" | "choice" | "transition";
  speaker?: string;
  text: string;
};

export function appendCardLine(directory: string, chapterId: string, line: ChapterLine) {
  const script = "script/chapters.toml";
  const parsed = parse<CardScript>(text(directory, script));
  if (!parsed) throw new Error(`Persona or chapters.toml not found for '${path.basename(directory)}'`);
  if (!Array.isArray(parsed.chapters)) throw new Error("No chapters array found in chapters.toml");
  const chapter = parsed.chapters.find(c => c.id === chapterId) ?? parsed.chapters[0];
  if (!chapter) throw new Error(`Chapter '${chapterId}' not found`);
  const lines = chapter.lines ??= [], index = lines.length + 1;
  const addedLine = { index, global_index: index, type: line.type, speaker: line.speaker || "", text: line.text };
  lines.push(addedLine);
  fs.writeFileSync(path.join(directory, script), stringifyToml(parsed));
  return { success: true, chapterId: chapter.id, addedLine, totalLines: lines.length };
}

export function readCheckpoint(directory: string) {
  const file = path.join(directory, "trained-checkpoint.json");
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : undefined;
}

export function readTraining(directory: string) {
  const ckpt = readCheckpoint(directory);
  if (ckpt === undefined) return { trainedSummary: null, retained: [] };
  const retained = Array.isArray(ckpt.retainedMemoryIndex) ? ckpt.retainedMemoryIndex : [];
  const trainedSummary = {
    epochsCompleted: ckpt.epochsCompleted,
    overallSummary: ckpt.overallSummary,
    retainedMemoryCount: retained.length,
  };
  return { trainedSummary, retained };
}

/** Previews are a closed list, never a user-selected filesystem path. */
export function readArtifact(dir: string, id: string, file: string) {
  const preview = (file: string, relative: string, ...parts: string[]) => ({
    file, path: relative ? path.join(dir, relative) : "", content: parts.filter(Boolean).join("\n"),
  });
  switch (file) {
    case "script-chapters":
    case "script-and-constraints": {
      const { profile } = readCardProfile(dir, id);
      const details = readScripts(dir);
      return preview("剧本", "script/chapters.toml",
        `# 剧本 (${profile.displayName || id})`,
        `剧本总规模: ${details.stats.chapterCount} 幕剧情 (${details.stats.lineCount} 行台词/动作)`,
        "## 一、日常主线剧本 (script/chapters.toml)", details.chaptersToml.slice(0, 16000),
        details.autonomyToml ? `\n## 二、独立生活剧本 (script/autonomy.toml)\n${details.autonomyToml.slice(0, 8000)}` : "");
    }
    case "training-constraints": {
      const { profile, personaToml } = readCardProfile(dir, id);
      const name = profile.displayName || id;
      const index = text(dir, editableFiles.indexToml);
      return preview("约束", "persona.toml", `# 约束 (${name})`,
        "## 一、角色与训练约束配置 (persona.toml)", personaToml.trim(),
        index ? `\n## 二、剧本轨道与权重配置 (script/index.toml)\n${index.trim()}` : "");
    }
    case "bench-scores":
    case "checkpoint": {
      const { trainedSummary: saved } = readTraining(dir);
      const checkpoint = file === "checkpoint";
      if (checkpoint && !saved) return { missing: "此伙伴还没有训练检查点。" };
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
      if (!personaToml && !packageJson) return { missing: "此伙伴还没有角色资料。" };
      return preview("当前角色资料", personaToml ? "persona.toml" : "package.json",
        profile.displayName, profile.summary, `称呼：${profile.owner}`,
        profile.tone ? `语气：${profile.tone}` : "", profile.rhythm ? `节奏：${profile.rhythm}` : "");
    }
    case "context-memory":
      return preview("记忆档案", "", "请在工坊的「档案」页查看此伙伴的记忆索引和笔记。");
    default: return { unsupported: `Unsupported artifact: ${file}` };
  }
}
