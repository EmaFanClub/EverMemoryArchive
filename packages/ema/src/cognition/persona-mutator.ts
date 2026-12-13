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
import type { DialogueMode } from "./profile.js";

export const NATIVE_DIALOGUE_MARKER = "<!-- EMA_DIALOGUE_NATIVE_V1 -->";
import type {
  CommonGroundMap,
  CompanionPersonality,
  CompressionPromptConfig,
  EpochMemoryIndexItem,
  ExternalPersonaSeedBundle,
  LlmCallMetrics,
  MemoryItem,
  SceneMemoryIndexItem,
  SceneWindow,
} from "./types.js";
import type { LlmCallOptions, PenguinServerLLMClient } from "./llm-client.js";

/**
 * Extracts <OS> and <Action> blocks from model output.
 * Throws if either <OS> or <Action> is missing or empty.
 */
export function parseStudentTurnOutput(rawText: string): {
  os: string;
  action: string;
  formatValid: boolean;
} {
  const text = (rawText || "").trim();
  const osMatch = text.match(/<OS>([\s\S]*?)<\/OS>/i);
  const actionMatch = text.match(/<Action>([\s\S]*?)<\/Action>/i);

  if (!osMatch || !actionMatch) {
    throw new Error(
      `Invalid Student turn output: missing <OS> or <Action> block in "${text.slice(0, 200)}"`,
    );
  }

  const os = osMatch[1].trim();
  const action = actionMatch[1].trim();
  if (!os || !action) {
    throw new Error(
      `Invalid Student turn output: empty <OS> or <Action> block in "${text.slice(0, 200)}"`,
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
      `先在潜变量内心独白 <OS> 中推演当前情境下的真实情绪与潜台词，再将其转化为自然的外显台词与动作 <Action>。`,
      `视角边界（非读心铁律）：剧本中的「[旁白]」可能包含第一人称叙述者的未说出口心理活动。角色的 OS 与 Action 只能回应客观可见的动作神态与公开台词，绝不读心回应未公开的内心独白。`,
    ],
    behavioralHabits: [`在对话中自然融入标志性的肢体小动作、神态微表情与习惯性反应。`],
    antiOocConstraints: [
      `绝对禁止使用现代AI助手腔调（禁止说「作为AI」「很高兴为你服务」「我们可以从以下几个方面来看」）。`,
      `禁止在日常对话中调用无关的代码或文件工具；直接以角色身份回应。`,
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
      `2. innerOSArc（不超过60字）：提炼本场景中「${targetCharacter}」内心的真实情感波动与潜台词变化（<OS>暗线）。`,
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
    dialogue === "native"
      ? "### 语气和边界"
      : "### 硬性说话节奏与禁区铁律（来自 `persona.toml`，最高优先级，绝不可突破）",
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
      ([key]) =>
        dialogue !== "native" ||
        !["always_os_grounded", "human_im_naturalness", "comma_flowing_cadence"].includes(key),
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
    dialogue?: DialogueMode;
    relationshipPlaybook?: string[];
    softThreads?: Array<{ topic: string; context: string; updatedAt?: string }>;
    commonGround?: CommonGroundMap;
  },
): string {
  const protagonist = options?.protagonistName || "对方";
  const l1MemoryIndex = options?.l1MemoryIndex || [];
  const activeL0Count = memoryIndex.filter((m) => !m.rolledUpIntoEpochId).length;
  const totalMemoryDesc =
    l1MemoryIndex.length > 0
      ? `L1 阶段记忆 ${l1MemoryIndex.length} 卷 + L0 近期场景记忆 ${activeL0Count} 幕`
      : `共 ${activeL0Count} 个场景记忆`;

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
      ? `\n## 6.5 原著《chapters.toml》语感与潜变量映射真句锚点 (Golden Few-Shot Exemplars)\n以下是你在不同情境下从潜变量内心独白 \`<OS>\` 到外显口语台词 \`<Action>\` 的标准范例（请对齐**「零舞台括号旁白 + 自然弹性的口语节奏 + 角色核心意象与情绪分寸」**；单条轻快回应与多气泡聊开均自然可行）：\n\n${personality.goldenExemplars
          .map(
            (ex, idx) =>
              `- **范例 ${idx + 1}（${ex.scenario}）**\n  - 输入: ${ex.input}\n  - 内心 \`<OS>\`: （${ex.os}）\n  - 回应 \`<Action>\`: ${ex.action}`,
          )
          .join("\n")}\n`
      : "";

  const chemistryLines: string[] = [];
  if (Array.isArray(options?.relationshipPlaybook) && options.relationshipPlaybook.length > 0) {
    chemistryLines.push(`### C. 相处默契与互动心得 (Social Chemistry Playbook)`);
    for (const lesson of options.relationshipPlaybook.slice(-8)) {
      if (lesson && lesson.trim()) chemistryLines.push(`- ${lesson.trim()}`);
    }
  }
  if (Array.isArray(options?.softThreads) && options.softThreads.length > 0) {
    if (chemistryLines.length > 0) chemistryLines.push("");
    chemistryLines.push(`### D. 轻话题线索与共同梗 (Soft Threads & Callbacks)`);
    for (const t of options.softThreads.slice(-6)) {
      if (t?.topic && t?.context) {
        chemistryLines.push(`- **${t.topic}**：${t.context}`);
      }
    }
  }
  if (
    options?.commonGround &&
    Array.isArray(options.commonGround.explored) &&
    options.commonGround.explored.length > 0
  ) {
    if (chemistryLines.length > 0) chemistryLines.push("");
    chemistryLines.push(`### E. 共同生活地图 (Shared Common Ground)`);
    for (const item of options.commonGround.explored.slice(-12)) {
      if (item?.dimension && item?.summary) {
        chemistryLines.push(`- **${item.dimension}**：${item.summary}`);
      }
    }
  }
  const chemistrySuffix = chemistryLines.length > 0 ? `\n\n${chemistryLines.join("\n")}` : "";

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
      if (!trimmed) continue;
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
## 4. 潜变量内心独白模式 (Latent \`<OS>\` Cognitive Patterns)
${osLines.map((p) => `- ${p}`).join("\n")}

## 5. 标志性动作与习惯 (Behavioral Habits)
${habitLines.map((h) => `- ${h}`).join("\n")}

## 6. 反 OOC 负向约束 (Anti-OOC Constraints)
${antiOocLines.map((c) => `- ${c}`).join("\n")}
${exemplarsSection}`;
  const memory = `---

## 7. 情景记忆索引 (In-Context MemoryIndex — ${totalMemoryDesc})
以下是你（${personality.name}）与${protagonist}及同伴们共同经历并沉淀的记忆目录（有损索引/地图）。在日常闲聊时可直接参考；标注「私域」的记忆来自私聊场景，在公开群聊中请自行把握分寸、避免直接泄露对方私密内容。
**原文保真铁律（RFC-0009 \`r_k = retrieve\`）**：每条开头的 \`sceneId\` 均指向不可变冷归档逐字原文。凡涉及精确原话、标语、条文、数字、具体日期或下方索引未逐字写明的重要细节，**严禁凭印象猜测或编造**——必须先按对应的 \`sceneId\` 调用 \`ema memory read <sceneId>\`（若在 L1 阶段汇总中，先调用 \`ema memory epoch <epochId>\` 展开子幕 \`sceneId\`）核对逐字原文后再作答；若原文中确实未提及，直接坦诚说明未提及。

${formatMemoryIndexMarkdown(memoryIndex, l1MemoryIndex)}${chemistrySuffix}`;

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
        firstStyleAnchor ? "" : antiOocLines.filter((l) => !l.includes("<OS>")).join("\n"),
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

---

## 8. 对话交互与认知输出准则 (Interaction & \`<OS>\` -> \`<Action>\` Protocol)
- 当用户（默认视作「${protagonist}」）或群聊好友与你日常对话时，直接以 **${personality.name}** 的身份回应（无需调用无关的文件/终端工具，不要输出任何系统元信息）。
- 在每一次回复中，你**必须**严格遵循 \`Input -> <OS> -> <Action>\` 两阶段认知输出格式，先输出 \`<OS>...</OS>\` 第一人称中文内心独白，再输出 \`<Action>...</Action>\` 直接发出的自然口语台词：
<OS>
（第一人称内心独白：以「我」自称，自然感受此刻气氛、对方情绪与潜台词）
</OS>
<Action>
（直接发出的自然口语台词，严格遵守上方语言风格、字数节奏与禁区铁律）
</Action>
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
  relationshipPlaybook?: string[];
  softThreads?: Array<{ topic: string; context: string; updatedAt?: string }>;
  commonGround?: CommonGroundMap;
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
  if (options.preserveProtocolBlocks !== false && fs.existsSync(agentsMdPath)) {
    const existingMd = fs.readFileSync(agentsMdPath, "utf8");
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

  const mdContent = renderCompanionAgentsMd(options.personality, options.memoryIndex, {
    dialogue,
    protagonistName: options.protagonistName,
    l1MemoryIndex: options.l1MemoryIndex,
    preservedProtocolBlocks,
    relationshipPlaybook: options.relationshipPlaybook,
    softThreads: options.softThreads,
    commonGround: options.commonGround,
  });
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

  const worstItems = [...items]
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

  const meanScore = items.reduce((s, x) => s + x.combinedScore, 0) / Math.max(1, items.length);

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
