import fs from "node:fs";
import { splitActorText } from "@prism-shadow/ema-action/public-speech.js";
import type { MemoryItem } from "@prism-shadow/ema-memory/records.js";
import type { PenguinServerLLMClient } from "@prism-shadow/ema-penguin/llm-client.js";
import { extractJsonFromLlm, type LlmCallMetrics, type LlmCallOptions } from "@prism-shadow/ema-penguin/sse-stream.js";
import type { CompanionPersonality } from "@prism-shadow/ema-persona/personality.js";
import type { SceneWindow } from "@prism-shadow/ema-persona/state.js";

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
