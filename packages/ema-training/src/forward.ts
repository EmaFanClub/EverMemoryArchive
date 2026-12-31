/**
 * @prism-shadow/ema - Latent-Mediated Forward & Evaluation Operators (RFC-0004 ~ RFC-0007)
 *
 * Shared cognitive forward (`react`: Input_t -> <OS>_t -> <Action>_t) and target evaluation
 * (`evaluate`) operators used across both offline supervised training
 * and counterfactual dreaming replay.
 */

import type { EpochMemoryIndexItem, SceneMemoryIndexItem, MemoryItem } from "@prism-shadow/ema-memory/records.js";
import { type LlmCallMetrics, type LlmCallOptions, extractJsonFromLlm } from "@prism-shadow/ema-penguin/sse-stream.js";
import type { SceneWindow, TurnBundle } from "@prism-shadow/ema-persona/state.js";
import { formatMemoryIndexMarkdown } from "@prism-shadow/ema-memory/memory-index.js";
import { matchedTurn } from "@prism-shadow/ema-memory/episodes.js";
import type { PenguinServerLLMClient } from "@prism-shadow/ema-penguin/llm-client.js";
import { parseStudentTurnOutput } from "./student.js";
import { syncCompanionAgentState } from "@prism-shadow/ema-persona/sync.js";
import type { CompanionPersonality } from "@prism-shadow/ema-persona/personality.js";
import { evaluateSceneObjectiveMetrics, type ObjectiveEvalConfig } from "./objective-eval.js";

export interface ScoredMemoryItem extends MemoryItem {
  origin: "training";
  osConsistent: boolean;
  osScore: number;
  actionScore: number;
  combinedScore: number;
}

export interface ForwardPrediction {
  turn: TurnBundle;
  predictedOS: string;
  predictedAction: string;
  formatValid: boolean;
}

/**
 * Builds the zero-leakage micro-batched Student forward prompt (`react`).
 */
export function buildCompanionReactPrompt(options: {
  targetCharacter: string;
  protagonistCharacter: string;
  personality: CompanionPersonality;
  memoryIndex: SceneMemoryIndexItem[];
  l1MemoryIndex?: EpochMemoryIndexItem[];
  scene: SceneWindow;
  priorTurnsInScene: Array<{ inputText: string; os: string; gtActionText: string }>;
  targetTurns: TurnBundle[];
  includeInlinePersonaAndMemory?: boolean;
}): string {
  const {
    targetCharacter: target,
    protagonistCharacter: protagonist,
    personality,
    memoryIndex,
    l1MemoryIndex = [],
    scene,
    priorTurnsInScene,
    targetTurns,
    includeInlinePersonaAndMemory = true,
  } = options;

  const recentMemoryIndex = memoryIndex.slice(-25);
  const memoryBlock = formatMemoryIndexMarkdown(recentMemoryIndex, l1MemoryIndex);

  const historyLines: string[] = [];
  for (const h of priorTurnsInScene.slice(-12)) {
    historyLines.push(`${h.inputText}`);
    historyLines.push(`【${target}】(内心OS): （${h.os}）`);
    historyLines.push(`【${target}】: ${h.gtActionText}`);
  }

  const inlinePersonaSection = includeInlinePersonaAndMemory
    ? [
        `## 你的当前人格设定 (${personality.version})`,
        `- 核心身份: ${personality.coreIdentity}`,
        `- 情感特质: ${personality.emotionalDynamics.join(" ")}`,
        `- 语言铁律: ${personality.speechStyleRules.join(" ")}`,
        `- 内心OS模式: ${personality.cognitiveOSPatterns.join(" ")}`,
        `- 动作习惯: ${personality.behavioralHabits.join(" ")}`,
        `- 反OOC约束: ${personality.antiOocConstraints.join(" ")}`,
        ...(Array.isArray(personality.goldenExemplars) && personality.goldenExemplars.length > 0
          ? [
              `- 语感锚点 (Golden Few-Shot Exemplars — 零舞台括号旁白、自然口语表达与情绪分寸):`,
              ...personality.goldenExemplars
                .slice(0, 6)
                .map(
                  (ex, idx) =>
                    `  ${idx + 1}. [${ex.scenario}] 输入: ${ex.input} -> <OS>${ex.os}</OS> -> <Action>${ex.action}</Action>`,
                ),
            ]
          : []),
        ``,
        `## 你的前序场景记忆索引 (MemoryIndex)`,
        memoryBlock,
        ``,
      ].join("\n")
    : `（请严格遵循你系统指令 AGENTS.md 中的 **${personality.version}** 人格铁律与 **MemoryIndex** 记忆，绝不调用任何工具。）\n`;

  if (targetTurns.length === 1) {
    const t = targetTurns[0];
    return [
      `# 当前场景: ${scene.sceneId} 《${scene.title}》 (时间/地点: ${scene.setting})`,
      inlinePersonaSection,
      historyLines.length > 0
        ? `## 本场景已发生的对话上文 (Intra-Scene History)\n${historyLines.join("\n")}\n`
        : `## 本场景已发生的对话上文\n（本场景刚刚开始）\n`,
      `## 当前输入 (Turn ${t.turnIndexInScene})`,
      t.inputText,
      ``,
      `注意：「[旁白]」中包含${protagonist}视角的心理描写与客观动作，你只能感知客观可见的动作神态与公开台词，严禁读心回应${protagonist}未说出口的内心想法。`,
      `请严格以 **${target}** 的第一人称视角，先推演你此刻的潜变量内心独白 \`<OS>\`（1句简短的真实心理活动），再输出你实际说出口的台词或回应 \`<Action>\`（必须符合角色句长与语气铁律，绝不长篇大论，绝不调用任何工具）。`,
      `严格按以下格式输出（不要输出任何其他解释）：`,
      `<OS>你此刻的内心真实想法</OS>`,
      `<Action>你的台词与回应</Action>`,
    ].join("\n");
  }

  const batchBlocks: string[] = [];
  for (let i = 0; i < targetTurns.length; i++) {
    const t = targetTurns[i];
    batchBlocks.push(
      [
        `### Turn ${t.turnIndexInScene} (turnId: "${t.id}")`,
        `[当前输入 Input]:`,
        t.inputText,
      ].join("\n"),
    );
  }

  return [
    `# 当前场景: ${scene.sceneId} 《${scene.title}》 (时间/地点: ${scene.setting})`,
    inlinePersonaSection,
    historyLines.length > 0
      ? `## 本场景前序已发生对话上文 (Intra-Scene History)\n${historyLines.join("\n")}\n`
      : `## 本场景前序已发生对话上文\n（本场景刚刚开始）\n`,
    `## 待预测连续回合批次 (共 ${targetTurns.length} 个回合)`,
    `注意：「[旁白]」中包含${protagonist}视角的心理描写与客观动作，你只能感知客观可见的动作神态与公开台词，严禁读心回应${protagonist}未说出口的内心想法。`,
    `请按时间顺序依次代入以下每个回合的 [当前输入 Input]，以 **${target}** 第一人称视角推演在看到该输入瞬间的潜变量内心独白 \`os\`（1句简短的真实心理活动）与实际说出口的台词或回应 \`action\`（必须符合角色句长、语调与性格特征，绝不啰嗦）。`,
    ``,
    batchBlocks.join("\n\n"),
    ``,
    `请严格输出 JSON 数组格式（不要调用任何工具，不要输出多余文本）：`,
    `[`,
    `  { "turnId": "${targetTurns[0].id}", "os": "内心真实想法", "action": "台词与回应" }`,
    `]`,
  ].join("\n");
}

/**
 * Executes zero-leakage micro-batched Student forward predictions across a SceneWindow.
 */
export async function runCompanionSceneForward(options: {
  client: PenguinServerLLMClient;
  studentCallOptions: LlmCallOptions;
  targetCharacter: string;
  protagonistCharacter: string;
  personality: CompanionPersonality;
  memoryIndex: SceneMemoryIndexItem[];
  l1MemoryIndex?: EpochMemoryIndexItem[];
  scene: SceneWindow;
  batchSize?: number;
  syncAgentOnDisk?: boolean;
  appDataDir?: string;
  companionAgentId?: string;
  useSelfRolloutHistory?: boolean;
}): Promise<{
  predictions: ForwardPrediction[];
  metrics: LlmCallMetrics[];
}> {
  const {
    client,
    studentCallOptions,
    targetCharacter,
    protagonistCharacter,
    personality,
    memoryIndex,
    l1MemoryIndex = [],
    scene,
    batchSize = 6,
    syncAgentOnDisk = false,
    companionAgentId,
    useSelfRolloutHistory = false,
  } = options;

  if (syncAgentOnDisk && companionAgentId) {
    syncCompanionAgentState({
      personality,
      memoryIndex,
      l1MemoryIndex,
      agentId: companionAgentId,
      appDataDir: options.appDataDir,
      protagonistName: protagonistCharacter,
      thinkingLevel:
        studentCallOptions.thinkingLevel === "low" ||
        studentCallOptions.thinkingLevel === "medium" ||
        studentCallOptions.thinkingLevel === "high"
          ? studentCallOptions.thinkingLevel
          : undefined,
    });
  }

  const predictions: ForwardPrediction[] = [];
  const metrics: LlmCallMetrics[] = [];
  const priorTurnsInScene: Array<{ inputText: string; os: string; gtActionText: string }> = [];
  const step = Math.max(1, batchSize);

  for (let i = 0; i < scene.turns.length; i += step) {
    const batch = scene.turns.slice(i, i + step);
    const prompt = buildCompanionReactPrompt({
      targetCharacter,
      protagonistCharacter,
      personality,
      memoryIndex,
      l1MemoryIndex,
      scene,
      priorTurnsInScene,
      targetTurns: batch,
      includeInlinePersonaAndMemory: !syncAgentOnDisk,
    });
    const res = await client.complete(prompt, studentCallOptions);
    metrics.push(res.metrics);

    if (batch.length === 1) {
      const parsed = parseStudentTurnOutput(res.text);
      predictions.push({
        turn: batch[0],
        predictedOS: parsed.os,
        predictedAction: parsed.action,
        formatValid: parsed.formatValid,
      });
      priorTurnsInScene.push({
        inputText: batch[0].inputText,
        os: parsed.os,
        gtActionText: useSelfRolloutHistory
          ? parsed.action
          : batch[0].gtActionText,
      });
    } else {
      const parsedArr = extractJsonFromLlm<Array<{ turnId?: string; os?: string; action?: string }>>(
        res.text,
      );
      if (!Array.isArray(parsedArr)) {
        throw new Error(
          `Expected JSON array from batched Student forward call, got: ${res.text.slice(0, 200)}`,
        );
      }

      for (let j = 0; j < batch.length; j++) {
        const t = batch[j];
        const matched = matchedTurn(parsedArr, t.id);
        if (
          !matched ||
          typeof matched.os !== "string" ||
          !matched.os.trim() ||
          typeof matched.action !== "string" ||
          !matched.action.trim()
        ) {
          throw new Error(
            `Missing valid os/action for turn ${t.id} in batched Student forward output`,
          );
        }
        const os = matched.os.trim();
        const action = matched.action.trim();

        predictions.push({
          turn: t,
          predictedOS: os,
          predictedAction: action,
          formatValid: true,
        });
        priorTurnsInScene.push({
          inputText: t.inputText,
          os,
          gtActionText: useSelfRolloutHistory ? action : t.gtActionText,
        });
      }
    }
  }

  return { predictions, metrics };
}

/**
 * Evaluates a scene window's predictions against target actions (either script GT Action_t^*
 * during training or synthesized Hindsight Dream Target a_t^dream during dreaming replay).
 */
export async function evaluateScenePredictionsWithTarget(options: {
  client: PenguinServerLLMClient;
  teacherCallOptions: LlmCallOptions;
  targetCharacter: string;
  protagonistCharacter?: string;
  personality: CompanionPersonality;
  scene: SceneWindow;
  predictions: ForwardPrediction[];
  objectiveEvalMode?: "advisory" | "enforced";
  objectiveEvalConfig?: Partial<ObjectiveEvalConfig>;
}): Promise<{
  items: ScoredMemoryItem[];
  metrics: LlmCallMetrics[];
}> {
  const {
    client,
    teacherCallOptions,
    targetCharacter: target,
    protagonistCharacter,
    personality,
    scene,
    predictions,
    objectiveEvalMode = "advisory",
    objectiveEvalConfig,
  } = options;
  const items: ScoredMemoryItem[] = [];
  const metrics: LlmCallMetrics[] = [];

  const objectiveEval = evaluateSceneObjectiveMetrics({
    turns: predictions.map((p) => ({
      turnId: p.turn.id,
      inputText: p.turn.inputText,
      predictedOS: p.predictedOS,
      predictedAction: p.predictedAction,
      gtActionText: p.turn.gtActionText,
    })),
    config: {
      targetCharacter: target,
      protagonistCharacter,
      ...objectiveEvalConfig,
    },
  });

  const evalChunkSize = 18;
  for (let i = 0; i < predictions.length; i += evalChunkSize) {
    const chunk = predictions.slice(i, i + evalChunkSize);
    const turnsPayload = chunk.map((p, idx) => {
      const obj = objectiveEval.perTurn[i + idx];
      return {
        turnId: p.turn.id,
        turnIndex: p.turn.turnIndexInScene,
        input: p.turn.inputText,
        predictedOS: p.predictedOS,
        predictedAction: p.predictedAction,
        groundTruthAction: p.turn.gtActionText,
        explicitScriptOS: p.turn.explicitOS,
        objectiveScore: obj.objectiveScore,
        objectiveFlags: obj.flags,
        objectiveStats: {
          inputDialogueChars: obj.metrics.inputDialogueChars,
          predChars: obj.metrics.predChars,
          gtChars: obj.metrics.gtChars,
          adjacentBigramJaccard: obj.metrics.adjacentBigramJaccard,
        },
      };
    });

    const prompt = [
      `你是 EverMemoryArchive (EMA) 的 **Teacher 审稿与评分器**。`,
      `请根据角色 **${target}** 的参考理想表现（groundTruthAction）、当前人格设定以及代码计算出的 **客观语言指标 (objectiveScore / objectiveFlags / objectiveStats)**，严格评测模型预测的潜变量内心独白 \`predictedOS\` 与外显动作台词 \`predictedAction\`。`,
      ``,
      `## 当前角色人格摘要 (${personality.version})`,
      `- 核心身份: ${personality.coreIdentity}`,
      `- 情感动力学: ${personality.emotionalDynamics.join("；")}`,
      `- 语言风格: ${personality.speechStyleRules.join("；")}`,
      ``,
      `## 评分准则 (Rubric, 0-100分)`,
      `1. **OS 一致性 (osConsistent: boolean, osScore: 0-100)**:`,
      `   - 检查 \`predictedOS\` 是否能作为连接 \`input\` 与真实反应 \`groundTruthAction\` 的合理心理桥梁。`,
      `   - 如果 \`predictedOS\` 与 \`groundTruthAction\` 的情感走向或潜台词矛盾，设 \`osConsistent: false\`，并在 \`committedOS\` 中给出训练用的另一种写法，不把它当成观察事实。`,
      `2. **Action 还原度与类人自然度 (actionScore: 0-100)**:`,
      `   - 语气与潜台词 (25分): 是否符合角色的人格语调、温柔度与真实情感分寸？`,
      `   - IM 类人自然度与弹性句长 (30分): 是否随输入复杂度自然缩放句长（短问短答、自然省主语、保留留白，不把自我肢体动作像广播一样念出来）？若出现 \`objectiveFlags\` 告警（如 \`LENGTH_BLOAT\`、\`COMMA_CHAINING\`、\`ADJACENT_REPEAT\`、\`NAME_CALLING_OVERUSE\`、\`LORE_STUFFING\`、\`DOUBLE_BUBBLE\`、\`ACTION_BROADCAST\`、\`CAUSAL_OVEREXPLAIN\`）或 AI 客服/咨询师三段式模板，必须对应扣分！`,
      `   - 情境与情绪准确度 (25分): 对输入情境的情绪反应与行动方向是否自然契合（只要神韵、态度贴合即可给高分，不强制字面对齐参考句长）。`,
      `   - 角色标志性与无 OOC (20分): 严守零「（...）」舞台括号旁白，不背诵技术术语或说教，称呼与设定边界自然。`,
      ``,
      `## 待评测回合数据 (场景: ${scene.sceneId} 《${scene.title}》)`,
      JSON.stringify(turnsPayload, null, 2),
      ``,
      `请严格输出 JSON 数组（不要输出任何额外说明，不要调用工具），每个元素格式如下：`,
      `[`,
      `  {`,
      `    "turnId": "回合ID",`,
      `    "osConsistent": true,`,
      `    "osScore": 85,`,
      `    "committedOS": "仅用于训练的候选OS（1句精炼心理活动）",`,
      `    "actionScore": 82,`,
      `    "diagnostic": "简短诊断：指出predictedOS或predictedAction的优点或偏差原因"`,
      `  }`,
      `]`,
    ].join("\n");

    const res = await client.complete(prompt, teacherCallOptions);
    metrics.push(res.metrics);

    const evalArr = extractJsonFromLlm<
      Array<{
        turnId?: string;
        osConsistent?: boolean;
        osScore?: number;
        committedOS?: string;
        actionScore?: number;
        diagnostic?: string;
      }>
    >(res.text);
    if (!Array.isArray(evalArr)) {
      throw new Error(
        `Expected JSON array from Teacher evaluation call, got: ${res.text.slice(0, 200)}`,
      );
    }

    for (let j = 0; j < chunk.length; j++) {
      const p = chunk[j];
      const obj = objectiveEval.perTurn[i + j];
      const e = matchedTurn(evalArr, p.turn.id);
      if (!e || typeof e.osConsistent !== "boolean" || !Number.isFinite(e.osScore) || !Number.isFinite(e.actionScore)) {
        throw new Error(
          `Missing unique scored evaluation or consistency flag for turn ${p.turn.id} in Teacher evaluation output`,
        );
      }

      const osConsistent = e.osConsistent;
      const osScore = Math.max(0, Math.min(100, e.osScore!));
      const teacherActionScore = Math.max(0, Math.min(100, e.actionScore!));
      const actionScore =
        objectiveEvalMode === "enforced"
          ? Math.max(
              0,
              Math.min(
                obj.hardScoreCap,
                Math.round(0.35 * obj.objectiveScore + 0.65 * teacherActionScore),
              ),
            )
          : teacherActionScore;
      const combinedScore = Number((0.4 * osScore + 0.6 * actionScore).toFixed(1));
      const committedOS =
        typeof e.committedOS === "string" && e.committedOS.trim()
          ? e.committedOS.trim()
          : p.predictedOS;
      const baseDiagnostic =
        typeof e.diagnostic === "string" && e.diagnostic.trim()
          ? e.diagnostic.trim()
          : "";
      const diagnostic =
        obj.flags.length > 0
          ? [baseDiagnostic, `[客观指标=${obj.objectiveScore}: ${obj.flags.join(", ")}]`]
              .filter(Boolean)
              .join(" ")
          : baseDiagnostic;

      items.push({
        origin: "training",
        turnId: p.turn.id,
        sceneId: scene.sceneId,
        turnIndexInScene: p.turn.turnIndexInScene,
        inputText: p.turn.inputText,
        predictedOS: p.predictedOS,
        committedOS,
        predictedAction: p.predictedAction,
        gtActionText: p.turn.gtActionText,
        osConsistent,
        osScore,
        actionScore,
        teacherActionScore,
        objectiveScore: obj.objectiveScore,
        objectiveFlags: obj.flags,
        objectiveMetrics: obj.metrics,
        combinedScore,
        diagnostic,
      });
    }
  }

  return { items, metrics };
}
