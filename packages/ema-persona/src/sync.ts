import fs from "node:fs";
import path from "node:path";
import { parse as parseToml } from "smol-toml";
import { loadEmaGlobalConfig } from "@prism-shadow/ema-penguin/project.js";
import type { DialogueMode } from "@prism-shadow/ema-cognition/world-turn.js";
import { isPrivateMemoryScope, prefixMemory } from "@prism-shadow/ema-memory/memory-index.js";
import type { EpochMemoryIndexItem, SceneMemoryIndexItem } from "@prism-shadow/ema-memory/records.js";
import type { CompanionPersonality } from "./personality.js";

export const ACTOR_MEMORY_MARKER = "<!-- EMA_SCOPED_MEMORY_V1 -->";
export const NATIVE_DIALOGUE_MARKER = "<!-- EMA_DIALOGUE_NATIVE_V1 -->";

export const PERSONA_STYLE_ANCHOR_ID = "EMA_PERSONA_STYLE_ANCHOR";
export const PERSONA_STYLE_ANCHOR_START = `<!-- ${PERSONA_STYLE_ANCHOR_ID}_START -->`;
export const PERSONA_STYLE_ANCHOR_END = `<!-- ${PERSONA_STYLE_ANCHOR_ID}_END -->`;

function sanitizeAnchorFieldText(raw: unknown): string {
  return String(raw ?? "")
    .replace(/<!--\s*EMA_[A-Z0-9_]+_(?:START|END)\s*-->/g, "")
    .replace(/\r?\n/g, " ")
    .trim();
}

/**
 * Builds an immutable `<!-- EMA_PERSONA_STYLE_ANCHOR_START -->` block directly from `persona.toml`
 * (`[speech_style]` tone, rhythm, forbidden_quirks, pronouns + `[invariants]`).
 * Because `extractPreservedProtocolBlocks` preserves all `<!-- EMA_*_START -->` blocks by ID,
 * background `D_0`/`D_1`/`DreamEngine` syncs can NEVER erase these hard speech constraints.
 */
export function buildPersonaStyleAnchorBlock(
  personaTomlPath: string,
  dialogue: DialogueMode = "assisted",
): string | null {
  if (!personaTomlPath || !fs.existsSync(personaTomlPath)) return null;
  let parsed: Record<string, any>;
  try {
    parsed = parseToml(fs.readFileSync(personaTomlPath, "utf8")) as Record<string, any>;
  } catch {
    return null;
  }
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

/**
 * Renders the complete `AGENTS.md` content for a companion Penguin agent,
 * combining Personality P_{u,v}, Hierarchical In-Context MemoryIndex, and preserved channel protocols.
 */
export function renderCompanionAgentsMd(
  personality: CompanionPersonality,
  memoryIndex: SceneMemoryIndexItem[] = [],
  options?: {
    protagonistName?: string;
    l1MemoryIndex?: EpochMemoryIndexItem[];
    preservedProtocolBlocks?: string[];
    foreground?: boolean;
    dialogue?: DialogueMode;
  },
): string {
  const protagonist = options?.protagonistName || "对方";
  const l1MemoryIndex = options?.l1MemoryIndex || [];
  // Render the authored background, not the storage index or its lookup keys.
  const memories = [
    ...l1MemoryIndex.map(ep =>
      [ep.title, ep.timeSpan, ep.summary, ep.emotionalEvolutionArc, ...(ep.consolidatedKeyFacts ?? [])]),
    ...memoryIndex.filter(item => !item.rolledUpIntoEpochId).map(item =>
      [item.title, item.setting, isPrivateMemoryScope(item.scope) ? "私域" : "", item.summary, item.innerOSArc, ...(item.keyFacts ?? [])]),
  ].map(parts => "- " + parts.filter(Boolean).join("；"));

  const allBlocks = options?.preservedProtocolBlocks ?? [];
  // Keep at most ONE style anchor block (identified strictly by its own standalone block ID).
  const firstStyleAnchor = allBlocks.find((b) => getProtocolBlockId(b) === PERSONA_STYLE_ANCHOR_ID);
  const trailingProtocolBlocks = allBlocks.filter(
    (b) => getProtocolBlockId(b) !== PERSONA_STYLE_ANCHOR_ID,
  );
  const styleAnchorSection = firstStyleAnchor ? `\n${firstStyleAnchor}\n` : "";
  const preservedSuffix =
    trailingProtocolBlocks.length > 0 ? `\n---\n\n${trailingProtocolBlocks.join("\n\n")}\n` : "";

  const exemplarsSection =
    Array.isArray(personality.goldenExemplars) && personality.goldenExemplars.length > 0
      ? `\n## 6.5 语感参考\n以下仅供体会语感：\n\n${personality.goldenExemplars
          .map(
            (ex, idx) =>
              `- **范例 ${idx + 1}（${ex.scenario}）**\n  - 输入: ${ex.input}\n  - 回应: ${ex.action}`,
          )
          .join("\n")}\n`
      : "";

  const COMPILED_ANCHOR_PREFIX_RE = /^(?:语调与口语表达准则|标点与节奏分布准则|禁用表达习惯)[：:]/;
  const dedupeLines = (
    items: ReadonlyArray<string>,
    skipIfIn?: string,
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
  const speechLines = dedupeLines(personality.speechStyleRules, firstStyleAnchor, true);
  const osLines = dedupeLines(personality.cognitiveOSPatterns);
  const habitLines = dedupeLines(personality.behavioralHabits);
  const antiOocLines = dedupeLines(personality.antiOocConstraints, firstStyleAnchor);

  const identity = `# ${personality.name} — EverMemoryArchive (EMA) 伴侣人格与记忆档案 (${personality.version})

## 1. 核心身份与设定 (Core Identity)
${personality.coreIdentity}

## 2. 情感动力学与性格特质 (Emotional Dynamics)
${emotionalLines.map((d) => `- ${d}`).join("\n")}

`;
  const assistedStyle = `## 3. 语言风格与台词铁律 (Speech Style Rules)
${speechLines.map((r) => `- ${r}`).join("\n")}${styleAnchorSection}
## 4. 情绪与视角
${osLines.map((p) => `- ${p}`).join("\n")}

## 5. 标志性动作与习惯 (Behavioral Habits)
${habitLines.map((h) => `- ${h}`).join("\n")}

## 6. 反 OOC 负向约束 (Anti-OOC Constraints)
${antiOocLines.map((c) => `- ${c}`).join("\n")}
${exemplarsSection}`;
  const memory = `---

## 7. 情景记忆索引
${options?.foreground ? ACTOR_MEMORY_MARKER + "\n" : ""}以下是你（${personality.name}）与${protagonist}及同伴的经历摘要，不是逐字原话。

${memories.join("\n") || "当下可见的经历随情境提供。"}`;

  if (options?.dialogue === "native") {
    // Identity and evidence live across models. The examples, frequency targets
    // and training transcript format are not part of the actor's identity.
    return (
      [
        NATIVE_DIALOGUE_MARKER,
        identity.trimEnd(),
        styleAnchorSection.trim() || speechLines.join("\n"),
        // Older checkpoints duplicated cadence and transcript instructions in
        // antiOocConstraints. Prefer current, named TOML boundaries when available.
        firstStyleAnchor ? "" : antiOocLines.join("\n"),
        "分清自己的念头、向对方的提议、双方的约定和已经发生的事。不要替对方做决定或编造共同经历。",
        memory,
        preservedSuffix,
      ]
        .filter(Boolean)
        .join("\n\n") + "\n"
    );
  }

  return `${identity}${assistedStyle}
${memory}
${preservedSuffix}`;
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
  thinkingLevel?: "low" | "medium" | "high" | "xhigh" | "max";
  preserveProtocolBlocks?: boolean;
  dialogue?: DialogueMode;
}): { agentsMdPath: string; systemConfigPath: string } {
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
  const nonStyleBlocks = preservedProtocolBlocks.filter(
    (b) => getProtocolBlockId(b) !== PERSONA_STYLE_ANCHOR_ID,
  );
  const existingStyleAnchor = preservedProtocolBlocks.find(
    (b) => getProtocolBlockId(b) === PERSONA_STYLE_ANCHOR_ID,
  );
  const freshStyleAnchor = options.personaTomlPath
    ? buildPersonaStyleAnchorBlock(options.personaTomlPath, dialogue)
    : null;
  const effectiveStyleAnchor = freshStyleAnchor ?? existingStyleAnchor ?? null;
  preservedProtocolBlocks = effectiveStyleAnchor
    ? [effectiveStyleAnchor, ...nonStyleBlocks]
    : nonStyleBlocks;

  const shared = prefixMemory(options.memoryIndex, options.l1MemoryIndex);
  const mdContent = renderCompanionAgentsMd(options.personality, shared.memoryIndex, {
    dialogue, foreground: true,
    protagonistName: options.protagonistName,
    l1MemoryIndex: shared.l1MemoryIndex,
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

  return { agentsMdPath, systemConfigPath };
}
