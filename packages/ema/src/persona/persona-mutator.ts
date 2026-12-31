/**
 * @prism-shadow/ema - Persona Renderer, State Sync, & Anchor-Preserving Mutator (RFC-0004 ~ RFC-0007)
 *
 * Shared cognitive operators for:
 * - Loading external personality seeds or constructing generic P_{0,0} templates
 * - Rendering P_{u,v} + Hierarchical MemoryIndex (L1 Epochs + L0 Scenes) into `AGENTS.md`
 * - Preserving embedded World/Channel protocol blocks (`<!-- EMA_*_PROTOCOL_START -->`) on sync
 * - Anchor-Preserving Contextual Modulation (`mutatePersonalityWithAnchors`) shared by `train` and `dream`
 */

import fs from "node:fs";
import path from "node:path";
import { parse as parseToml } from "smol-toml";
import { loadEmaGlobalConfig } from "../config.js";
import type { DialogueMode } from "../config-profile.js";
import { prefixMemory } from "#actor/cognition/actor-memory.js";
import type { EpochMemoryIndexItem, MemoryItem, SceneMemoryIndexItem } from "#actor/cognition/types.js";
import type { LlmCallMetrics, LlmCallOptions } from "../penguin/sse-stream.js";
import type { SceneWindow } from "../training/dataset.js";
import { splitActorText } from "./public-speech.js";
import type { PenguinServerLLMClient } from "../penguin/llm-client.js";

export const ACTOR_MEMORY_MARKER = "<!-- EMA_SCOPED_MEMORY_V1 -->";
export const NATIVE_DIALOGUE_MARKER = "<!-- EMA_DIALOGUE_NATIVE_V1 -->";

/**
 * Structured Companion Personality P_{u,v} (RFC-0004 ~ RFC-0007).
 */
export interface CompanionPersonality {
  /** Version label, e.g. "P_0_0", "P_0_1", "P_1_0" */
  version: string;
  /** Target character display name */
  name: string;
  /** Core identity, background, worldview, and bond with the counterpart */
  coreIdentity: string;
  /** Archetype & emotional dynamics */
  emotionalDynamics: string[];
  /** Concrete speech style rules, sentence length constraints, and catchphrases */
  speechStyleRules: string[];
  /** Latent <OS> inner monologue cognitive patterns that bridge Input -> Action */
  cognitiveOSPatterns: string[];
  /** Signature physical actions & behavioral habits */
  behavioralHabits: string[];
  /** Anti-OOC negative constraints accumulated via Teacher RSI / Dreaming diagnostics */
  antiOocConstraints: string[];
  /** Concrete ground-truth <Input -> OS -> Action> few-shot exemplars anchoring syntax, length, and tone */
  goldenExemplars?: Array<{
    scenario: string;
    input: string;
    os: string;
    action: string;
  }>;
  /** Evolution changelog across training and dreaming windows */
  mutationHistory: Array<{
    fromVersion: string;
    toVersion: string;
    sceneId: string;
    reason: string;
    scoreBefore: number;
    scoreAfter?: number;
  }>;
}

/**
 * External configuration bundle for loading character-specific aliases and initial P_{0,0}
 * from a JSON file outside the repository.
 */
export interface ExternalPersonaSeedBundle {
  targetCharacter: string;
  protagonistCharacter?: string;
  speakerAliases?: string[];
  sceneSpeakerOverrides?: Record<string, string[]>;
  personality: CompanionPersonality;
}

/**
 * Trainable compression prompt configuration C_{u,v} (RFC-0004 / RFC-0006).
 */
export interface CompressionPromptConfig {
  version: string;
  instructions: string;
  maxSummaryChars: number;
  maxKeyFacts: number;
}

/**
 * Extracts <OS> and <Action> blocks from model output.
 * Throws if either <OS> or <Action> is missing or empty.
 */
export function parseStudentTurnOutput(rawText: string): {
  os: string;
  action: string;
  formatValid: boolean;
} {
  const { latentOS: os, speech: action, paired } = splitActorText(rawText);
  if (!paired) throw Error("Invalid Student turn output: missing <OS> or <Action> block");
  if (!os || !action) {
    throw new Error(
      `Invalid Student turn output: empty <OS> or <Action> block`,
    );
  }

  return {
    os,
    action,
    formatValid: true,
  };
}

/**
 * Extracts a JSON object or array from an LLM response string (stripping markdown fences if present).
 * Throws immediately if the response is not valid JSON.
 */
export function extractJsonFromLlm<T = any>(rawText: string): T {
  const cleaned = (rawText || "")
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  return JSON.parse(cleaned) as T;
}

/**
 * Creates a generic, character-agnostic cold-start personality template P_{0,0}.
 */
export function createInitialPersonalityTemplate(options: {
  name: string;
  protagonistName?: string;
  coreIdentity?: string;
}): CompanionPersonality {
  const name = options.name || "Companion";
  const protagonist = options.protagonistName || "对方";
  return {
    version: "P_0_0",
    name,
    coreIdentity:
      options.coreIdentity ||
      `你是 ${name}，与 ${protagonist} 相伴同行。请根据你的性格特质、语言习惯与共同经历的场景记忆自然地回应 ${protagonist}。`,
    emotionalDynamics: [`保持鲜明且连贯的角色性格与情感张力，区分日常互动与严肃情境下的情绪表达。`],
    speechStyleRules: [
      `保持符合角色身份的句长、语调与口癖，避免长篇大论或使用现代客服/AI助手式说教。`,
    ],
    cognitiveOSPatterns: [
      `感受当前情境，选择自己想说的话和想做的事。`,
      `视角边界（非读心铁律）：剧本中的「[旁白]」可能包含第一人称叙述者的未说出口心理活动。角色的 OS 与 Action 只能回应客观可见的动作神态与公开台词，绝不读心回应未公开的内心独白。`,
    ],
    behavioralHabits: [`在对话中自然融入标志性的肢体小动作、神态微表情与习惯性反应。`],
    antiOocConstraints: [
      `绝对禁止使用现代AI助手腔调（禁止说「作为AI」「很高兴为你服务」「我们可以从以下几个方面来看」）。`,
    ],
    mutationHistory: [],
  };
}

/**
 * Loads either a `CompanionPersonality` JSON or an `ExternalPersonaSeedBundle` JSON from disk.
 */
export function loadExternalPersonaSeed(jsonPath: string): ExternalPersonaSeedBundle {
  const raw = JSON.parse(fs.readFileSync(jsonPath, "utf8"));
  if (raw && typeof raw === "object" && "personality" in raw && raw.personality) {
    return {
      targetCharacter: raw.targetCharacter || raw.personality.name,
      protagonistCharacter: raw.protagonistCharacter,
      speakerAliases: Array.isArray(raw.speakerAliases) ? raw.speakerAliases : undefined,
      sceneSpeakerOverrides:
        raw.sceneSpeakerOverrides && typeof raw.sceneSpeakerOverrides === "object"
          ? raw.sceneSpeakerOverrides
          : undefined,
      personality: raw.personality as CompanionPersonality,
    };
  }
  const p = raw as CompanionPersonality;
  return {
    targetCharacter: p.name,
    personality: p,
  };
}

/**
 * Creates the default trainable compression prompt C_{0,0} for scene compaction.
 */
export function createDefaultCompressionPrompt(
  targetCharacter = "目标角色",
  protagonistCharacter = "主角",
): CompressionPromptConfig {
  return {
    version: "C_0_0",
    maxSummaryChars: 140,
    maxKeyFacts: 3,
    instructions: [
      `请以「${targetCharacter}」的第一人称视角（「我」），将该场景中的交互轨迹（MemoryItems: <Input, OS, Action>）压缩为一条高密度的场景记忆索引（SceneMemoryIndexItem）。`,
      "要求：",
      `1. summary（不超过140字）：浓缩本场景的核心事件、与「${protagonistCharacter}」及在场人物的具体互动细节（包括关键动作、对话话题、承诺或特殊细节）。`,
      "2. innerOSArc（不超过60字）：仅归纳有记录的 OS，不把台词或事后猜测当成当时的独白。没有记录时留空。",
      "3. keyFacts（1～3条短句）：提取后续剧情或对话中必须记住的事实锚点（人物身份、地点设定、重要约定、特殊喜好）。",
    ].join("\n"),
  };
}

export function isPrivateMemoryScope(scope?: string): boolean {
  if (!scope || typeof scope !== "string") return false;
  const s = scope.trim().toLowerCase();
  return s.includes(":c2c:") || s.startsWith("private:") || s.includes(":dm:");
}

/**
 * Formats the In-Context MemoryIndex (supporting both L1 Epoch rollups and L0 Scene indices)
 * into a compact Markdown block.
 */
export function formatMemoryIndexMarkdown(
  memoryIndex: SceneMemoryIndexItem[],
  l1MemoryIndex: EpochMemoryIndexItem[] = [],
): string {
  const activeL0 = memoryIndex.filter((m) => !m.rolledUpIntoEpochId);

  if (l1MemoryIndex.length === 0 && activeL0.length === 0) {
    return "（当前尚无已归档的场景记忆，处于初遇/序章阶段。）";
  }

  const lines: string[] = [];

  if (l1MemoryIndex.length > 0) {
    lines.push(`### A. 阶段汇总记忆 (Level-1 Epoch MemoryIndex — 共 ${l1MemoryIndex.length} 卷)`);
    for (const ep of l1MemoryIndex) {
      const facts =
        ep.consolidatedKeyFacts && ep.consolidatedKeyFacts.length > 0
          ? ` | 核心沉淀: ${ep.consolidatedKeyFacts.join("；")}`
          : "";
      lines.push(
        `- **[${ep.epochId} | ${ep.title} (${ep.timeSpan}, 涵盖 ${ep.sourceSceneIds.length} 幕)]**: ${ep.summary} *(心境演进: ${ep.emotionalEvolutionArc})*${facts}`,
      );
    }
    if (activeL0.length > 0) {
      lines.push("");
      lines.push(`### B. 近期具体场景记忆 (Level-0 Scene MemoryIndex — 共 ${activeL0.length} 幕)`);
    }
  }

  for (const item of activeL0) {
    const facts =
      item.keyFacts && item.keyFacts.length > 0 ? ` | 关键记忆: ${item.keyFacts.join("；")}` : "";
    const privacyTag = isPrivateMemoryScope(item.scope) ? " · 私域" : "";
    lines.push(
      `- **[${item.sceneId} | ${item.title} (${item.setting}${privacyTag})]**: ${item.summary} *(内心OS: ${item.innerOSArc})*${facts}`,
    );
  }

  return lines.join("\n");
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

/**
 * Shared Anchor-Preserving Personality Mutation Operator (`adjust_personality` in RFC-0005 / RFC-0007):
 * Mutates P_{u,v} -> P_{u,v}' based on failure diagnostics (`worstItems`) while strictly locking
 * core anchor traits in `anchorPersonality` to prevent catastrophic forgetting.
 */
export async function mutatePersonalityWithAnchors(options: {
  client: PenguinServerLLMClient;
  teacherCallOptions: LlmCallOptions;
  targetCharacter: string;
  currentPersonality: CompanionPersonality;
  anchorPersonality: CompanionPersonality;
  scene: Pick<SceneWindow, "sceneId" | "title">;
  items: MemoryItem[];
  nextVersionLabel: string;
  mode?: "training" | "dreaming";
}): Promise<{
  mutatedPersonality: CompanionPersonality;
  mutationReason: string;
  metrics: LlmCallMetrics;
}> {
  const {
    client,
    teacherCallOptions,
    targetCharacter,
    currentPersonality,
    anchorPersonality,
    scene,
    items,
    nextVersionLabel,
    mode = "training",
  } = options;

  const scored = items.filter((it): it is MemoryItem & { combinedScore: number } =>
    it.combinedScore !== null && Number.isFinite(it.combinedScore));
  if (!scored.length) throw new Error("Cannot calibrate from unscored observations");
  const worstItems = [...scored]
    .sort((a, b) => a.combinedScore - b.combinedScore)
    .slice(0, 6)
    .map((it) => ({
      turnId: it.turnId,
      input: it.inputText,
      predictedOS: it.predictedOS,
      predictedAction: it.predictedAction,
      targetAction: it.gtActionText,
      osScore: it.osScore,
      actionScore: it.actionScore,
      teacherActionScore: it.teacherActionScore,
      objectiveScore: it.objectiveScore,
      objectiveFlags: it.objectiveFlags,
      diagnostic: it.diagnostic,
    }));

  const meanScore = scored.reduce((s, x) => s + x.combinedScore, 0) / scored.length;

  const modeLabel =
    mode === "dreaming"
      ? "梦境自省人格校准器 (Dreaming Persona Consolidator)"
      : "角色训练人格优化器 (Teacher adjust_personality)";

  const prompt = [
    `你是 EverMemoryArchive (EMA) 的 **${modeLabel}**。`,
    `在场景 \`${scene.sceneId}\` 《${scene.title}》的评估中，当前角色「${targetCharacter}」人格版本 \`${currentPersonality.version}\` 的平均得分为 **${meanScore.toFixed(1)}**。`,
    `请分析以下得分最低或出现人设漂移的典型回合，找出当前人格设定在「台词长度与留白控制」「日常互动与深入交流分寸」「潜变量<OS>到<Action>映射规律」「视角边界（非读心）」或「反OOC负向约束」上的机制漏洞，并输出改进后的人格 \`${nextVersionLabel}\`。`,
    ``,
    `## 严厉的防过拟合与防灾难性遗忘约束 (Anti-Overfitting & Anti-Forgetting Rules — 必须严格遵守！)`,
    `1. **核心锚点不可抹除 (Preserve Core Persona Anchors)**: 无论当前场景多么特殊，绝对禁止删除角色在初始锚点人格中的核心标志（包括核心身份、标志性语气、习惯性动作、基础句长铁律与非读心视角边界）。`,
    `2. **分情境增量调制而非全盘覆盖 (Contextual Modulation, Not Replacement)**: 请用「在日常情境下保持……；而在……情境下则细腻调整为……」的**多情境条件调制句**来扩充规则，严禁一刀切地抹杀角色的既有性格！`,
    `3. **严禁死记硬背当前场景台词 (No Verbatim Quote Memorization)**: 绝对禁止把下方案例中的具体对话原句（targetAction）写进人格规则！特定事件与对话事实只属于 MemoryIndex，不属于 Personality。`,
    `4. **抽象为通用心理学与语言学规律**: 每项数组保留 3～5 条最核心精炼的法则，每条不超过 95 字。`,
    ``,
    `## 当前人格 (${currentPersonality.version})`,
    JSON.stringify(
      {
        coreIdentity: currentPersonality.coreIdentity,
        emotionalDynamics: currentPersonality.emotionalDynamics,
        speechStyleRules: currentPersonality.speechStyleRules,
        cognitiveOSPatterns: currentPersonality.cognitiveOSPatterns,
        behavioralHabits: currentPersonality.behavioralHabits,
        antiOocConstraints: currentPersonality.antiOocConstraints,
      },
      null,
      2,
    ),
    ``,
    `## 本窗口典型失分或漂移案例 (Top Failure / Drift Cases)`,
    JSON.stringify(worstItems, null, 2),
    ``,
    `请严格输出 JSON 对象（不要调用任何工具，不要输出多余解释）：`,
    `{`,
    `  "mutationReason": "一句话总结本次人格更新提炼出的通用机制改进（不含具体剧情/对话剧透）",`,
    `  "coreIdentity": "更新后的核心身份描述（精炼通用）",`,
    `  "emotionalDynamics": ["通用情感规律1", "通用情感规律2", "...(最多4条)"],`,
    `  "speechStyleRules": ["通用语言铁律1", "通用语言铁律2", "...(最多4条)"],`,
    `  "cognitiveOSPatterns": ["通用OS-Action映射规律1", "通用OS-Action映射规律2", "...(最多4条)"],`,
    `  "behavioralHabits": ["通用动作习惯1", "通用动作习惯2", "...(最多4条)"],`,
    `  "antiOocConstraints": ["通用反OOC约束1", "通用反OOC约束2", "...(最多4条)"]`,
    `}`,
  ].join("\n");

  const res = await client.complete(prompt, teacherCallOptions);
  const parsed = extractJsonFromLlm<{
    mutationReason?: string;
    coreIdentity?: string;
    emotionalDynamics?: string[];
    speechStyleRules?: string[];
    cognitiveOSPatterns?: string[];
    behavioralHabits?: string[];
    antiOocConstraints?: string[];
  }>(res.text);

  if (typeof parsed.mutationReason !== "string" || !parsed.mutationReason.trim()) {
    throw new Error("Invalid mutation output: missing non-empty mutationReason");
  }
  const mutationReason = parsed.mutationReason.trim();

  const mergeWithAnchorsAndPrior = (
    anchors: string[],
    prior: string[],
    additions?: string[],
    maxTotal = 6,
  ): string[] => {
    const merged: string[] = [];
    for (const a of anchors) {
      if (typeof a === "string" && a.trim() && !merged.includes(a.trim())) {
        merged.push(a.trim());
      }
    }
    const priorEvolved = prior.filter((r) => !merged.includes(r.trim()));
    for (const p of priorEvolved.slice(-2)) {
      if (typeof p === "string" && p.trim()) {
        merged.push(p.trim());
      }
    }
    if (Array.isArray(additions)) {
      for (const rule of additions) {
        if (typeof rule === "string" && rule.trim() && !merged.includes(rule.trim())) {
          merged.push(rule.trim());
        }
      }
    }
    return merged.slice(0, maxTotal);
  };

  const mutated: CompanionPersonality = {
    version: nextVersionLabel,
    name: currentPersonality.name,
    coreIdentity: anchorPersonality.coreIdentity,
    emotionalDynamics: mergeWithAnchorsAndPrior(
      anchorPersonality.emotionalDynamics.slice(0, 3),
      currentPersonality.emotionalDynamics,
      parsed.emotionalDynamics,
      6,
    ),
    speechStyleRules: mergeWithAnchorsAndPrior(
      anchorPersonality.speechStyleRules,
      currentPersonality.speechStyleRules,
      parsed.speechStyleRules,
      6,
    ),
    cognitiveOSPatterns: mergeWithAnchorsAndPrior(
      anchorPersonality.cognitiveOSPatterns.slice(0, 3),
      currentPersonality.cognitiveOSPatterns,
      parsed.cognitiveOSPatterns,
      6,
    ),
    behavioralHabits: mergeWithAnchorsAndPrior(
      anchorPersonality.behavioralHabits.slice(0, 4),
      currentPersonality.behavioralHabits,
      parsed.behavioralHabits,
      6,
    ),
    antiOocConstraints: mergeWithAnchorsAndPrior(
      anchorPersonality.antiOocConstraints.slice(0, 4),
      currentPersonality.antiOocConstraints,
      parsed.antiOocConstraints,
      6,
    ),
    ...(Array.isArray(anchorPersonality.goldenExemplars) &&
    anchorPersonality.goldenExemplars.length > 0
      ? { goldenExemplars: [...anchorPersonality.goldenExemplars] }
      : Array.isArray(currentPersonality.goldenExemplars) &&
          currentPersonality.goldenExemplars.length > 0
        ? { goldenExemplars: [...currentPersonality.goldenExemplars] }
        : {}),
    mutationHistory: [
      ...currentPersonality.mutationHistory,
      {
        fromVersion: currentPersonality.version,
        toVersion: nextVersionLabel,
        sceneId: scene.sceneId,
        reason: mutationReason,
        scoreBefore: Number(meanScore.toFixed(1)),
      },
    ],
  };

  return {
    mutatedPersonality: mutated,
    mutationReason,
    metrics: res.metrics,
  };
}
