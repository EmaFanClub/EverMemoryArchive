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
 * Trainable compression prompt configuration C_{u,v} (RFC-0004 / RFC-0006).
 */
export interface CompressionPromptConfig {
  version: string;
  instructions: string;
  maxSummaryChars: number;
  maxKeyFacts: number;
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
