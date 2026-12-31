/**
 * @prism-shadow/ema - Hindsight Self-Supervised Evaluator & Target Synthesizer (RFC-0007)
 *
 * During live companion interaction, there is no external Galgame script Ground Truth `a_t^*`.
 * During `dreaming`, the Teacher model inspects completed daytime interaction windows with
 * full hindsight (`Input_{t+1..t+k}`) and `anchorPersonality` invariants to:
 * 1. Score observed `<OS_t, Action_t>` for persona fidelity and user resonance
 * 2. Detect subtle OOC drift (length inflation, assistant-speak, lost habits)
 * 3. Synthesize counterfactual ideal targets `<OS_t^*, a_t^dream>` so counterfactual replay
 *    can run the exact same forward-backward RSI verification loop as offline `train`.
 */

import { type LlmCallMetrics, type LlmCallOptions, extractJsonFromLlm } from "@prism-shadow/ema-penguin/sse-stream.js";
import type { MemoryItem } from "@prism-shadow/ema-memory/records.js";
import type { SceneWindow, TurnBundle } from "@prism-shadow/ema-persona/state.js";
import { matchedTurn, observedOS } from "@prism-shadow/ema-memory/episodes.js";
import type { PenguinServerLLMClient } from "@prism-shadow/ema-penguin/llm-client.js";
import type { CompanionPersonality } from "@prism-shadow/ema-persona/personality.js";

/**
 * Hindsight evaluation of a live turn during RFC-0007 `dreaming`, using subsequent user reactions
 * Input_{t+1..t+k} and anchor personality rules instead of script Ground Truth.
 */
export interface HindsightTurnEvaluation {
  turnId: string;
  sceneId: string;
  turnIndexInScene: number;
  inputText: string;
  observedOS: string | null;
  observedAction: string;
  nextInput: string | null;
  osScore: number | null;
  actionScore: number;
  combinedScore: number;
  driftDetected: boolean;
  diagnostic: string;
  /** Counterfactual ideal inner monologue OS_t^* synthesized in hindsight */
  synthesizedDreamOS: string;
  /** Counterfactual ideal reply a_t^dream synthesized in hindsight */
  synthesizedDreamAction: string;
}

export async function evaluateSceneInHindsight(options: {
  client: PenguinServerLLMClient;
  teacherCallOptions: LlmCallOptions;
  targetCharacter: string;
  protagonistCharacter: string;
  currentPersonality: CompanionPersonality;
  anchorPersonality: CompanionPersonality;
  sceneId: string;
  sceneTitle: string;
  sceneSetting: string;
  items: MemoryItem[];
}): Promise<{
  evaluations: HindsightTurnEvaluation[];
  calibratedItems: MemoryItem[];
  counterfactualScene: SceneWindow;
  metrics: LlmCallMetrics[];
}> {
  const {
    client,
    teacherCallOptions,
    targetCharacter: target,
    protagonistCharacter: protagonist,
    currentPersonality,
    anchorPersonality,
    sceneId,
    sceneTitle,
    sceneSetting,
    items,
  } = options;

  const evaluations: HindsightTurnEvaluation[] = [];
  const calibratedItems: MemoryItem[] = [];
  const counterfactualTurns: TurnBundle[] = [];
  const metrics: LlmCallMetrics[] = [];

  const eligible = items.map((it, index) => ({ it, nextItem: items[index + 1] }))
    .filter(({ it }) => typeof it?.gtActionText === "string" && it.gtActionText.trim() &&
      it.origin !== "counterfactual" && it.origin !== "training");
  const chunkSize = 12;
  for (let i = 0; i < eligible.length; i += chunkSize) {
    const chunk = eligible.slice(i, i + chunkSize);
    const payload = chunk.map(({ it, nextItem }) => {
      return {
        turnId: it.turnId,
        turnIndex: it.turnIndexInScene,
        input: it.inputText,
        observedOS: observedOS(it),
        observedAction: it.gtActionText,
        nextInput: nextItem?.origin === "live" && it.origin === "live" &&
          nextItem.sameSourceAsPrevious && nextItem.sceneId === it.sceneId &&
          nextItem.turnIndexInScene === it.turnIndexInScene + 1 ? nextItem.inputText : null,
      };
    });

    const prompt = [
      `你是 EverMemoryArchive (EMA) 梦境自省引擎（RFC-0007 Dreaming Engine）的 **事后自省评估器 (Hindsight Evaluator)**。`,
      `当前伴侣角色「${target}」正在睡眠/后台梦境中回顾她与「${protagonist}」（及群友）在场景 \`${sceneId}\` 《${sceneTitle}》(${sceneSetting}) 中的真实对话记录。`,
      `observedAction 是外显记录。observedOS 仅限角色明示的记录；null 表示没有可靠证据，不补写、不评分，也不作为漂移的依据。`,
      `与离线剧本训练不同，真实对话没有预设剧本标准答案。请你结合：`,
      `1. **后续输入 (nextInput)**：同源的下一轮也可能另起话题，并不必然是反馈。缺少输入时不推测态度，沉默不是赞同或拒绝。`,
      `2. **锚点人格法则 (Anchor Personality Invariants)**：只在有记录时检查内心独白 \`observedOS\`（是否符合第一人称性格逻辑与非读心视角边界）与外显回复 \`observedAction\`（是否出现了回复冗长说教、AI 客服套话、记忆事实错误、或偏离了下方列明的人格特征）。`,
      ``,
      `## 核心锚点人格 (${anchorPersonality.version}) 与当前人格 (${currentPersonality.version})`,
      `- 核心身份: ${anchorPersonality.coreIdentity}`,
      `- 情感动力学: ${currentPersonality.emotionalDynamics.join("；")}`,
      `- 语言风格铁律: ${currentPersonality.speechStyleRules.join("；")}`,
      `- 反 OOC 约束: ${currentPersonality.antiOocConstraints.join("；")}`,
      ``,
      `## 待回顾的日间真实交互轨迹`,
      JSON.stringify(payload, null, 2),
      ``,
      `请对每个回合进行事后评估，并合成反事实理想目标（\`synthesizedDreamOS\` 与 \`synthesizedDreamAction\`）：`,
      `- observedOS 为 null 时，osScore 和 synthesizedDreamOS 都写 null，只按可观察的行为评分。不得从后续输入倒推当时的意图。`,
      `- 不把主动、温柔或顺从本身当作加分项。反事实建议不是当事人曾经的心愿。`,
      `- 如果该回合原本表现极佳（>= 85分，无漂移），\`synthesizedDreamAction\` 可保持原回复或做微小润色；`,
      `- 如果该回合存在人设漂移、句长失控或未接住对方情绪（driftDetected: true），请在 \`synthesizedDreamAction\` 中写出「如果重来一次，符合 ${target} 人格和当时已知信息的另一种回复」。`,
      ``,
      `请严格输出 JSON 数组（不要调用任何工具，不要输出多余文字）：`,
      `[`,
      `  {`,
      `    "turnId": "回合ID",`,
      `    "osScore": 86,`,
      `    "actionScore": 84,`,
      `    "driftDetected": false,`,
      `    "diagnostic": "简短自省诊断：指出本回合的情感共鸣亮点或人设漂移之处",`,
      `    "synthesizedDreamOS": "校准后的第一人称精炼内心独白 OS_t^*",`,
      `    "synthesizedDreamAction": "反事实理想回复 a_t^dream"`,
      `  }`,
      `]`,
    ].join("\n");

    const res = await client.complete(prompt, teacherCallOptions);
    metrics.push(res.metrics);

    const parsedArr = extractJsonFromLlm<
      Array<{
        turnId?: string;
        osScore?: number | null;
        actionScore?: number;
        driftDetected?: boolean;
        diagnostic?: string;
        synthesizedDreamOS?: string | null;
        synthesizedDreamAction?: string;
      }>
    >(res.text);
    if (!Array.isArray(parsedArr)) {
      throw new Error(
        `Expected JSON array from Hindsight Dream Evaluator, got: ${res.text.slice(0, 200)}`,
      );
    }

    for (let j = 0; j < chunk.length; j++) {
      const { it } = chunk[j];
      const p = payload[j];
      const e = matchedTurn(parsedArr, it.turnId);
      if (!e || !Number.isFinite(e.actionScore) ||
          (p.observedOS !== null && !Number.isFinite(e.osScore))) {
        throw new Error(`Expected one matching scored hindsight evaluation for turn ${it.turnId}`);
      }
      const osScore = p.observedOS === null ? null : Math.max(0, Math.min(100, e.osScore!));
      const actionScore = Math.max(0, Math.min(100, e.actionScore!));
      const combinedScore = osScore === null ? actionScore
        : Number((0.4 * osScore + 0.6 * actionScore).toFixed(1));
      const driftDetected =
        typeof e.driftDetected === "boolean" ? e.driftDetected : combinedScore < 76;
      const diagnostic =
        typeof e.diagnostic === "string" && e.diagnostic.trim()
          ? e.diagnostic.trim()
          : "";
      const synthesizedDreamOS =
        p.observedOS && typeof e.synthesizedDreamOS === "string" && e.synthesizedDreamOS.trim()
          ? e.synthesizedDreamOS.trim()
          : p.observedOS || "";
      const synthesizedDreamAction =
        typeof e.synthesizedDreamAction === "string" && e.synthesizedDreamAction.trim()
          ? e.synthesizedDreamAction.trim()
          : it.gtActionText;

      evaluations.push({
        turnId: it.turnId,
        sceneId,
        turnIndexInScene: it.turnIndexInScene,
        inputText: it.inputText,
        observedOS: p.observedOS,
        observedAction: p.observedAction,
        nextInput: p.nextInput,
        osScore,
        actionScore,
        combinedScore,
        driftDetected,
        diagnostic,
        synthesizedDreamOS,
        synthesizedDreamAction,
      });

      calibratedItems.push({
        turnId: it.turnId,
        sceneId,
        turnIndexInScene: it.turnIndexInScene,
        inputText: it.inputText,
        origin: "counterfactual",
        predictedOS: p.observedOS || "",
        committedOS: synthesizedDreamOS,
        predictedAction: p.observedAction,
        gtActionText: synthesizedDreamAction,
        osConsistent: osScore === null ? null : !driftDetected,
        osScore,
        actionScore,
        combinedScore,
        diagnostic,
      });

      counterfactualTurns.push({
        id: it.turnId,
        sceneId,
        turnIndexInScene: it.turnIndexInScene,
        globalTurnIndex: i + j + 1,
        inputLines: [],
        inputText: it.inputText,
        gtActionLines: [],
        gtActionText: synthesizedDreamAction,
        explicitOS: synthesizedDreamOS || null,
      });
    }
  }

  const counterfactualScene: SceneWindow = {
    sceneId,
    order: 1,
    chapter: "梦境自省重放",
    title: sceneTitle,
    setting: sceneSetting,
    isHScene: false,
    characters: [target, protagonist],
    rawLineCount: counterfactualTurns.length * 2,
    turns: counterfactualTurns,
    trailingLines: [],
    trailingText: "",
  };

  return {
    evaluations,
    calibratedItems,
    counterfactualScene,
    metrics,
  };
}
