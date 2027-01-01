import fs from "node:fs";
import path from "node:path";
import { parse as parseToml } from "smol-toml";
import { loadEmaGlobalConfig } from "@prism-shadow/ema-penguin/project.js";
import type { DialogueMode } from "@prism-shadow/ema-cognition/world-turn.js";
import { isPrivateMemoryScope, prefixMemory } from "@prism-shadow/ema-memory/memory-index.js";
import type { EpochMemoryIndexItem, SceneMemoryIndexItem } from "@prism-shadow/ema-memory/records.js";
import type { CompanionPersonality } from "./personality.js";
import { ownerLabel, readCheckpoint, type CardDocument, type PersonaSource } from "./card.js";

export const ACTOR_MEMORY_MARKER = "<!-- EMA_SCOPED_MEMORY_V1 -->";
export const NATIVE_DIALOGUE_MARKER = "<!-- EMA_DIALOGUE_NATIVE_V1 -->";
const memoryTitle = "## 7. 情景记忆索引";

// Only the historical exporter used this exact signature. It is evidence
// of an old installation, not a rule for where an author's identity ends.
export function hasLegacyMemoryIndex(text: string) {
  return text.includes(memoryTitle + " (In-Context MemoryIndex");
}

const memoryMarker = new RegExp("^" + ACTOR_MEMORY_MARKER + "\\r?$", "m");

/** Read an existing installation, not an intermediate rendering. An authored
 * document without our marker is indivisible. Old EMA exports had a divider
 * before the index but no marker, and some put the marker below its title. */
export function companionPrefix(text: string) {
  const native = text.startsWith(NATIVE_DIALOGUE_MARKER);
  const body = native ? text.slice(NATIVE_DIALOGUE_MARKER.length).trimStart() : text;
  const generated = /^# [^\r\n]+ — EverMemoryArchive \(EMA\) /.test(body);
  const marker = text.search(memoryMarker);
  const legacy = marker < 0 && generated ? /^---(?=\r?\n\r?\n## )/m.exec(text) : null;
  let identity = marker < 0 ? text : text.slice(0, marker);
  if (legacy) identity = text.slice(0, legacy.index + 3);
  else if (marker >= 0) identity = identity.replace(/(^|\n)---\r?\n\r?\n## [^\r\n]+\r?\n$/, "$1---");
  return { identity: identity.trimEnd(), native, generated, scoped: marker >= 0, legacy: !!legacy };
}

/** A standalone preview has no installed Penguin handle. Only old checkpoint-only cards require rendering. */
export function readActorIdentity(directory: string) {
  const file = path.join(directory, "AGENTS.md");
  if (fs.existsSync(file)) return companionPrefix(fs.readFileSync(file, "utf8")).identity;
  const saved = readCheckpoint(directory);
  if (saved === undefined) throw new Error("Missing persona identity.");
  return renderCompanionIdentity(saved.personality ?? saved.trainedPersonality, {
    dialogue: "native", personaToml: path.join(directory, "persona.toml"),
  }).identity;
}

export const PERSONA_STYLE_ANCHOR_ID = "EMA_PERSONA_STYLE_ANCHOR";
export const PERSONA_STYLE_ANCHOR_START = `<!-- ${PERSONA_STYLE_ANCHOR_ID}_START -->`;
export const PERSONA_STYLE_ANCHOR_END = `<!-- ${PERSONA_STYLE_ANCHOR_ID}_END -->`;

function sanitizeAnchorFieldText(raw: unknown): string {
  return String(raw ?? "")
    .replace(/<!--\s*EMA_[A-Z0-9_]+_(?:START|END)\s*-->/g, "")
    .replace(/\r?\n/g, " ")
    .trim();
}

function readStyle(source?: string | CardDocument): CardDocument | undefined {
  if (typeof source !== "string") return source;
  try {
    return parseToml(fs.readFileSync(source, "utf8")) as CardDocument;
  } catch {
    // Background sync can retain the installed anchor if the card is absent or unreadable.
    return undefined;
  }
}

/**
 * Builds an immutable `<!-- EMA_PERSONA_STYLE_ANCHOR_START -->` block directly from `persona.toml`
 * (`[speech_style]` tone, rhythm, forbidden_quirks, pronouns + `[invariants]`).
 * Because `extractPreservedProtocolBlocks` preserves all `<!-- EMA_*_START -->` blocks by ID,
 * background `D_0`/`D_1`/`DreamEngine` syncs can NEVER erase these hard speech constraints.
 */
export function buildPersonaStyleAnchorBlock(
  source: string | CardDocument,
  dialogue: DialogueMode = "assisted",
): string | null {
  const parsed = readStyle(source);
  if (!parsed) return null;
  const speech =
    parsed?.speech_style && typeof parsed.speech_style === "object" ? parsed.speech_style : {};
  const invariants =
    parsed?.invariants && typeof parsed.invariants === "object" ? parsed.invariants : {};

  const lines: string[] = [
    PERSONA_STYLE_ANCHOR_START,
    dialogue === "native" ? "### 语气和边界" : "### 说话节奏与表达禁区",
  ];

  const tone = typeof speech.tone === "string" ? sanitizeAnchorFieldText(speech.tone) : "";
  if (tone) {
    lines.push(`- **口语语感**: ${tone}`);
  }
  const rhythm = typeof speech.rhythm === "string" ? sanitizeAnchorFieldText(speech.rhythm) : "";
  if (dialogue !== "native" && rhythm) {
    lines.push(`- **字数与弹性节奏（LSM 铁律，必须严格遵守）**: ${rhythm}`);
  }
  if (
    dialogue !== "native" &&
    Array.isArray(speech.pronouns_self) &&
    speech.pronouns_self.length > 0
  ) {
    const cleaned = speech.pronouns_self.map(sanitizeAnchorFieldText).filter(Boolean);
    if (cleaned.length > 0) {
      lines.push(`- **自称频率**: ${cleaned.join("；")}`);
    }
  }
  if (
    dialogue !== "native" &&
    Array.isArray(speech.pronouns_target) &&
    speech.pronouns_target.length > 0
  ) {
    const cleaned = speech.pronouns_target.map(sanitizeAnchorFieldText).filter(Boolean);
    if (cleaned.length > 0) {
      lines.push(`- **称呼频率**: ${cleaned.join("；")}`);
    }
  }
  if (Array.isArray(speech.forbidden_quirks) && speech.forbidden_quirks.length > 0) {
    const quirks = speech.forbidden_quirks.map(sanitizeAnchorFieldText).filter(Boolean);
    if (quirks.length > 0) {
      lines.push("- **严禁口癖与雷区（绝对禁止出现）**:");
      for (const s of quirks) {
        lines.push(`  - 禁止：${s}`);
      }
    }
  }
  // Only omit presentation scaffolding. Preserve bespoke persona boundaries.
  const invEntries = Object.entries(invariants)
    .filter(
      ([key]) => key !== "always_os_grounded" &&
        (dialogue !== "native" || !["human_im_naturalness", "comma_flowing_cadence"].includes(key)),
    )
    .map(([k, v]) => [k, typeof v === "string" ? sanitizeAnchorFieldText(v) : ""] as const)
    .filter(([, v]) => v.length > 0);
  if (invEntries.length > 0) {
    lines.push("- **行为不变量**:");
    for (const [, v] of invEntries) {
      lines.push(`  - ${v}`);
    }
  }
  lines.push(PERSONA_STYLE_ANCHOR_END);
  return lines.length > 3 ? lines.join("\n") : null;
}

function getProtocolBlockId(block: string): string | null {
  const firstLine = block.trim().split(/\r?\n/, 1)[0]?.trim() || "";
  const m = /^<!--\s*(EMA_[A-Z0-9_]+)_START\s*-->$/.exec(firstLine);
  return m ? m[1] : null;
}

/** An untrained card has an authored voice and optional examples, not a
 * cognitive snapshot. Compile it once for the local copy and the installation. */
export function renderCardIdentity(card: PersonaSource, dialogue: DialogueMode) {
  const { profile, parsed, id, agentId } = card;
  const traits = Object.entries(profile.traits).map(([k,v]) => `- **${k}**: ${v}`).join("\n");
  if (dialogue === "native") {
    return [
      NATIVE_DIALOGUE_MARKER, "# " + profile.displayName, profile.summary, traits,
      parsed.persona && buildPersonaStyleAnchorBlock(parsed.persona, dialogue),
      "分清自己的念头、提议与已发生的事。不要编造共同经历。",
    ].filter(Boolean).join("\n\n");
  }
  const boundaries = Object.entries(profile.invariants)
    .filter(([key]) => key !== "always_os_grounded")
    .map(([k,v]) => `- **${k}**: ${v}`).join("\n");
  const quirks = parsed.persona?.speech_style?.forbidden_quirks;
  const forbidden = Array.isArray(quirks)
    ? quirks.filter((q): q is string => typeof q === "string" && !!q.trim()).map(q => "- " + q.trim()).join("\n")
    : "";
  const [head] = id.toLowerCase().split(/[-_]/);
  const names = [profile.name, profile.displayName].map(s => s.trim().toLowerCase());
  function ownLine(line: unknown): line is { text: string } {
    if (!line || typeof line !== "object") return false;
    const { type, speaker, text } = line as { type?: unknown; speaker?: unknown; text?: unknown };
    if (type !== "dialogue" || typeof speaker !== "string" || typeof text !== "string") return false;
    const who = speaker.trim().toLowerCase();
    if (!who || ["player", "user", "narrator"].includes(who)) return false;
    return who === "self" || who === id.toLowerCase() || who === agentId.toLowerCase() ||
      (head.length >= 2 && who === head) || names.some(name => name.includes(who));
  }
  const examples = card.chapters.flatMap(c => c.lines?.filter(ownLine).slice(0, 2) ?? []).slice(0, 8)
    .map(l => `- 「${l.text.replace(/^[「“]+|[」”]+$/g, "")}」`).join("\n");
  return [
    `# ${profile.name} (${profile.displayName}) — EMA Companion Agent`,
    "## 核心身份与关系定位",
    `- **角色标识**: \`${id}\` (Agent ID: \`${agentId}\`)`,
    `- **显示名称**: ${profile.displayName}`,
    `- **对用户的称呼**: ${profile.owner}`,
    `- **核心定位**: ${profile.summary}`,
    "## 性格维度", traits || "- 温柔专注、保持自然连贯的陪伴感",
    "## 语言风格与行为不变量",
    profile.tone && `- **语调**: ${profile.tone}`,
    profile.rhythm && `- **节奏**: ${profile.rhythm}`,
    boundaries || "- 每次回应前先以第一人称体察对方状态，再用自然口语回应。",
    forbidden && `## 表达禁区（务必避免）\n${forbidden}\n`,
    examples && `## 剧本语感参考\n${examples}\n`,
  ].filter(Boolean).join("\n");
}

/**
 * Extracts standalone line-delimited protocol blocks (e.g. `<!-- EMA_WEB_CHANNEL_PROTOCOL_START -->...`)
 * matching each start marker with its own identical block ID end marker, so syncing preserves active
 * World channel bindings and immutable persona style anchors without misclassifying inline mentions.
 */
export function extractPreservedProtocolBlocks(existingAgentsMd: string): string[] {
  if (!existingAgentsMd) return [];
  const lines = existingAgentsMd.split(/\r?\n/);
  const blocks: string[] = [];
  let activeId: string | null = null;
  let buf: string[] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (!activeId) {
      const startMatch = /^<!--\s*(EMA_[A-Z0-9_]+)_START\s*-->$/.exec(trimmed);
      if (startMatch) {
        activeId = startMatch[1];
        buf = [line];
      }
    } else {
      buf.push(line);
      const endMatch = /^<!--\s*(EMA_[A-Z0-9_]+)_END\s*-->$/.exec(trimmed);
      if (endMatch && endMatch[1] === activeId) {
        blocks.push(buf.join("\n").trim());
        activeId = null;
        buf = [];
      }
    }
  }
  return blocks;
}

function renderPersonality(
  personality: CompanionPersonality,
  dialogue: DialogueMode = "assisted",
  styleAnchor?: string | null,
): string {
  const COMPILED_ANCHOR_PREFIX_RE = /^(?:语调与口语表达准则|标点与节奏分布准则|禁用表达习惯)[：:]/;
  const dedupeLines = (
    items: ReadonlyArray<string>,
    skipIfIn?: string | null,
    dropCompiledAnchorPrefixes = false,
  ): string[] => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const raw of items) {
      const trimmed = (raw || "").trim();
      // Old checkpoints sometimes copied the student wire format into style rules.
      if (!trimmed || trimmed.includes("<OS>") || trimmed.includes("<Action>")) continue;
      if (dropCompiledAnchorPrefixes && skipIfIn && COMPILED_ANCHOR_PREFIX_RE.test(trimmed)) {
        continue;
      }
      const norm = trimmed.replace(/\s+/g, " ");
      if (seen.has(norm)) continue;
      if (skipIfIn && skipIfIn.includes(trimmed)) continue;
      seen.add(norm);
      out.push(trimmed);
    }
    return out;
  };

  const emotionalLines = dedupeLines(personality.emotionalDynamics);
  const speechLines = dedupeLines(personality.speechStyleRules, styleAnchor, true);
  const antiOocLines = dedupeLines(personality.antiOocConstraints, styleAnchor);

  const identity = `# ${personality.name} — EverMemoryArchive (EMA) 伴侣人格与记忆档案 (${personality.version})

## 1. 核心身份与设定 (Core Identity)
${personality.coreIdentity}

## 2. 情感动力学与性格特质 (Emotional Dynamics)
${emotionalLines.map((d) => `- ${d}`).join("\n")}

`;
  if (dialogue === "native") {
    // A named TOML boundary takes precedence over old training instructions.
    return [
      NATIVE_DIALOGUE_MARKER,
      identity.trimEnd(),
      styleAnchor?.trim() || speechLines.join("\n"),
      styleAnchor ? "" : antiOocLines.join("\n"),
      "分清自己的念头、向对方的提议、双方的约定和已经发生的事。不要替对方做决定或编造共同经历。",
      "---",
    ].filter(Boolean).join("\n\n");
  }
  const osLines = dedupeLines(personality.cognitiveOSPatterns);
  const habitLines = dedupeLines(personality.behavioralHabits);
  const styleAnchorSection = styleAnchor ? `\n${styleAnchor}\n` : "";
  const exemplarsSection = Array.isArray(personality.goldenExemplars) && personality.goldenExemplars.length
    ? `\n## 6.5 语感参考\n以下仅供体会语感：\n\n${personality.goldenExemplars
        .map((ex, idx) => `- **范例 ${idx + 1}（${ex.scenario}）**\n  - 输入: ${ex.input}\n  - 回应: ${ex.action}`)
        .join("\n")}\n`
    : "";
  const assistedStyle = `## 3. 语言风格与台词铁律 (Speech Style Rules)
${speechLines.map((r) => `- ${r}`).join("\n")}${styleAnchorSection}
## 4. 情绪与视角
${osLines.map((p) => `- ${p}`).join("\n")}

## 5. 标志性动作与习惯 (Behavioral Habits)
${habitLines.map((h) => `- ${h}`).join("\n")}

## 6. 反 OOC 负向约束 (Anti-OOC Constraints)
${antiOocLines.map((c) => `- ${c}`).join("\n")}
${exemplarsSection}`;
  return `${identity}${assistedStyle}\n---`;
}

type IdentityOptions = {
  protagonistName?: string;
  preservedProtocolBlocks?: string[];
  dialogue?: DialogueMode;
  personaToml?: string | CardDocument;
};

/** The two labels are for presentation only. Neither the checkpoint nor
 * anyone's earlier words and names are rewritten when a card is edited. */
export function renderCompanionIdentity(personality: CompanionPersonality, options: IdentityOptions = {}) {
  const { dialogue, preservedProtocolBlocks: blocks = [] } = options;
  const card = readStyle(options.personaToml);
  const display = card?.persona?.display_name;
  const name = typeof display === "string" && display.trim() ? display.trim() : personality.name;
  const protagonist = ownerLabel(card?.speech_style?.pronouns_target, options.protagonistName || "对方");
  const anchor = (card && buildPersonaStyleAnchorBlock(card, dialogue)) ??
    blocks.find(b => getProtocolBlockId(b) === PERSONA_STYLE_ANCHOR_ID);
  return { identity: renderPersonality({ ...personality, name }, dialogue, anchor), name, protagonist };
}

type DocumentOptions = IdentityOptions & { l1MemoryIndex?: EpochMemoryIndexItem[]; foreground?: boolean };

function companionDocument(
  personality: CompanionPersonality,
  index: SceneMemoryIndexItem[],
  options: DocumentOptions,
) {
  const { dialogue, preservedProtocolBlocks: blocks = [] } = options;
  const { identity, name, protagonist } = renderCompanionIdentity(personality, options);
  const protocols = blocks.filter(b => getProtocolBlockId(b) !== PERSONA_STYLE_ANCHOR_ID);
  const suffix = protocols.length ? `\n---\n\n${protocols.join("\n\n")}\n` : "";
  // Only a filtered index may carry the shared-prefix marker. Full training
  // reports retain their original records, independent of the installed view.
  const { memoryIndex, l1MemoryIndex } = options.foreground
    ? prefixMemory(index, options.l1MemoryIndex)
    : { memoryIndex: index, l1MemoryIndex: options.l1MemoryIndex ?? [] };
  const memories = [
    ...l1MemoryIndex.map(ep =>
      [ep.title, ep.timeSpan, ep.summary, ep.emotionalEvolutionArc, ...(ep.consolidatedKeyFacts ?? [])]),
    ...memoryIndex.filter(item => !item.rolledUpIntoEpochId).map(item =>
      [item.title, item.setting, isPrivateMemoryScope(item.scope) ? "私域" : "", item.summary, item.innerOSArc, ...(item.keyFacts ?? [])]),
  ].map(parts => "- " + parts.filter(Boolean).join("；"));
  const memory = `${memoryTitle}
${options.foreground ? ACTOR_MEMORY_MARKER + "\n" : ""}以下是你（${name}）与${protagonist}及同伴的经历摘要，不是逐字原话。

${memories.join("\n") || "当下可见的经历随情境提供。"}`;
  const text = dialogue === "native" ? [identity, memory, suffix].filter(Boolean).join("\n\n") + "\n"
    : `${identity}\n\n${memory}\n${suffix}`;
  return { identity, text };
}

export function renderCompanionAgentsMd(
  personality: CompanionPersonality,
  memoryIndex: SceneMemoryIndexItem[] = [],
  options: DocumentOptions = {},
): string {
  return companionDocument(personality, memoryIndex, options).text;
}

/**
 * Synchronizes the given Personality P_{u,v} and MemoryIndex (L0 + L1) to the
 * specified Penguin agent's `agent_state/AGENTS.md` while preserving any embedded
 * `<!-- EMA_*_PROTOCOL_START -->` blocks.
 */
export function syncCompanionAgentState(options: {
  personality: CompanionPersonality;
  memoryIndex: SceneMemoryIndexItem[];
  l1MemoryIndex?: EpochMemoryIndexItem[];
  agentId: string;
  protagonistName?: string;
  appDataDir?: string;
  personaTomlPath?: string;
  personaToml?: CardDocument;
  thinkingLevel?: "low" | "medium" | "high" | "xhigh" | "max";
  preserveProtocolBlocks?: boolean;
  dialogue?: DialogueMode;
}): { agentsMdPath: string; systemConfigPath: string; identity: string } {
  const agentId = options.agentId;
  const appDataDir = options.appDataDir || loadEmaGlobalConfig().appDataDir;

  const agentStateDir = path.join(appDataDir, "agents", agentId, "agent_state");
  fs.mkdirSync(agentStateDir, { recursive: true });

  const agentsMdPath = path.join(agentStateDir, "AGENTS.md");
  const systemConfigPath = path.join(agentStateDir, "system_config.yaml");

  // A background sync without a policy argument must not switch a live actor back to assisted.
  let dialogue = options.dialogue;
  let preservedProtocolBlocks: string[] = [];
  const existingMd = fs.existsSync(agentsMdPath) ? fs.readFileSync(agentsMdPath, "utf8") : undefined;
  if (options.preserveProtocolBlocks !== false && existingMd) {
    if (!dialogue && existingMd.startsWith(NATIVE_DIALOGUE_MARKER)) dialogue = "native";
    preservedProtocolBlocks = extractPreservedProtocolBlocks(existingMd);
  }
  const { identity, text: mdContent } = companionDocument(options.personality, options.memoryIndex, {
    dialogue, foreground: true,
    personaToml: options.personaToml ?? options.personaTomlPath,
    protagonistName: options.protagonistName,
    l1MemoryIndex: options.l1MemoryIndex,
    preservedProtocolBlocks,
  });
  // Scoped memory changes no longer rewrite the global prompt on idle.
  if (mdContent !== existingMd) {
    const agentsTmp = `${agentsMdPath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    try {
      fs.writeFileSync(agentsTmp, mdContent, "utf8");
      fs.renameSync(agentsTmp, agentsMdPath);
    } catch (err) {
      try {
        if (fs.existsSync(agentsTmp)) fs.unlinkSync(agentsTmp);
      } catch {
        // Ignore cleanup error
      }
      throw err;
    }
  }

  if (options.thinkingLevel && fs.existsSync(systemConfigPath)) {
    const rawYaml = fs.readFileSync(systemConfigPath, "utf8");
    const updatedYaml = rawYaml.replace(
      /^(\s*thinking_level:\s*).*$/m,
      `$1${options.thinkingLevel}`,
    );
    if (updatedYaml !== rawYaml) {
      const yamlTmp = `${systemConfigPath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      try {
        fs.writeFileSync(yamlTmp, updatedYaml, "utf8");
        fs.renameSync(yamlTmp, systemConfigPath);
      } catch (err) {
        try {
          if (fs.existsSync(yamlTmp)) fs.unlinkSync(yamlTmp);
        } catch {
          // Ignore cleanup error
        }
        throw err;
      }
    }
  }

  return { agentsMdPath, systemConfigPath, identity };
}
