import type {
  EpochMemoryIndexItem,
  LlmCallMetrics,
  SceneMemoryIndexItem,
} from "../cognition/types.js";
import {
  type LlmCallOptions,
  PenguinServerLLMClient,
  emptyMetrics,
  sumMetrics,
} from "../cognition/llm-client.js";
import { extractJsonFromLlm, formatMemoryIndexMarkdown } from "../cognition/persona-mutator.js";
import type { ColdArchiveEntry } from "../compaction/archive-store.js";
import type {
  DreamForgettingTeacher,
  ForgettingEvalResult,
  ForgettingVerdictItem,
} from "./micro-dream-types.js";

function formatTrajectoryForTeacher(entry: ColdArchiveEntry, maxChars = 1400): string {
  const lines = entry.items.map(
    (it, idx) =>
      `  [${idx + 1}] Input: ${it.inputText.slice(0, 220)} | OS: ${(it.committedOS || it.predictedOS || "").slice(0, 140)} | Action: ${(it.gtActionText || it.predictedAction || "").slice(0, 220)}`,
  );
  const body = lines.join("\n").slice(0, maxChars);
  return `### Scene ${entry.sceneId} (${entry.title} · ${entry.setting})\n${body}`;
}

export interface BlindReaderTeacherOptions {
  client: PenguinServerLLMClient;
  /**
   * Neutral, memory-free agent ID used for Blind Reader & Teacher calls.
   * MUST NOT be the companion agent (which loads its own `AGENTS.md` memory into system prompt).
   * Defaults to `"default_agent"`.
   */
  evaluatorAgentId?: string;
  model?: {
    provider?: string;
    modelId?: string;
    thinkingLevel?: "low" | "medium" | "high" | "xhigh" | "max";
  };
}

/**
 * Enforces RFC-0009's `causal-and-blind-evaluation` invariant:
 * 1. Probe generator extracts 1 concrete recall question per sampled ground-truth trajectory.
 * 2. Blind Reader executes on a neutral agent (`default_agent`) seeing ONLY `candidateIndexMarkdown`.
 * 3. Fact Teacher compares ground-truth trajectories against Blind Reader answers with strict 1:1
 *    sceneId coverage, finite scores, and fail-closed `inconclusive` handling on malformed outputs.
 */
export class BlindReaderForgettingTeacher implements DreamForgettingTeacher {
  public readonly id = "blind-reader-fact-teacher";
  private readonly client: PenguinServerLLMClient;
  private readonly evaluatorAgentId: string;
  private readonly model?: BlindReaderTeacherOptions["model"];

  constructor(options: BlindReaderTeacherOptions) {
    this.client = options.client;
    this.evaluatorAgentId = options.evaluatorAgentId || "default_agent";
    this.model = options.model;
  }

  private callOpts(): LlmCallOptions {
    return {
      agentId: this.evaluatorAgentId,
      ...(this.model?.provider && this.model?.modelId
        ? { provider: this.model.provider, modelId: this.model.modelId }
        : {}),
      thinkingLevel: this.model?.thinkingLevel ?? "low",
    };
  }

  async evaluateForgetting(params: {
    candidateIndexMarkdown: string;
    sampledTrajectories: ReadonlyArray<ColdArchiveEntry>;
    targetCharacter: string;
    passMinScore?: number;
  }): Promise<ForgettingEvalResult> {
    const passMinScore = params.passMinScore ?? 80;
    if (params.sampledTrajectories.length === 0) {
      return {
        sampledCount: 0,
        forgottenCount: 0,
        avgScore: 0,
        passed: false,
        inconclusive: true,
        inconclusiveReason: "no_archived_trajectories_to_verify",
        verdicts: [],
        missingFacts: [],
        metrics: emptyMetrics(),
      };
    }

    const expectedSceneIds = params.sampledTrajectories.map((e) => e.sceneId);
    const expectedSet = new Set(expectedSceneIds);
    const metricsList: LlmCallMetrics[] = [];
    const formattedFacts = params.sampledTrajectories
      .map((entry) => formatTrajectoryForTeacher(entry))
      .join("\n\n");

    const inconclusive = (reason: string): ForgettingEvalResult => ({
      sampledCount: expectedSceneIds.length,
      forgottenCount: expectedSceneIds.length,
      avgScore: 0,
      passed: false,
      inconclusive: true,
      inconclusiveReason: reason,
      verdicts: [],
      missingFacts: [],
      metrics: sumMetrics(metricsList),
    });

    // 1. Extract 1 concrete recall probe per sampled trajectory directly from ground-truth Facts.
    const probePrompt = [
      `[EMA_FACT_TEACHER_PROBES]`,
      `你是 EverMemoryArchive (EMA) 的记忆评测教师（Fact Teacher）。`,
      `请直接阅读以下 ${params.sampledTrajectories.length} 段真实会话轨迹（Fact），为每一段构造严格 1 个具体、可核验的回忆探针问题（测试伴侣「${params.targetCharacter}」是否仍记得该段中最重要的事件、约定、更正、对象或情绪转折）。`,
      `要求：问题中绝不泄露答案或原句关键词；必须严格覆盖下列每一个 sceneId：${expectedSceneIds.join(", ")}。`,
      ``,
      `【真实会话轨迹（Ground Truth Facts）】`,
      formattedFacts,
      ``,
      `请严格输出纯 JSON：`,
      `{"probes":[{"sceneId":"...","probeQuestion":"..."}]}`,
    ].join("\n");

    const probeRes = await this.client.complete(probePrompt, this.callOpts());
    metricsList.push(probeRes.metrics);

    const probeByScene = new Map<string, string>();
    try {
      const parsed = extractJsonFromLlm<{
        probes?: Array<{ sceneId?: unknown; probeQuestion?: unknown }>;
      }>(probeRes.text);
      if (!Array.isArray(parsed?.probes)) {
        return inconclusive("invalid_probes_json_shape");
      }
      for (const p of parsed.probes) {
        if (typeof p?.sceneId !== "string" || typeof p?.probeQuestion !== "string") continue;
        const sid = p.sceneId.trim();
        const q = p.probeQuestion.trim();
        if (!expectedSet.has(sid) || !q || probeByScene.has(sid)) continue;
        probeByScene.set(sid, q);
      }
    } catch {
      return inconclusive("probes_json_parse_failed");
    }

    if (probeByScene.size !== expectedSceneIds.length) {
      return inconclusive(
        `incomplete_probe_coverage:${probeByScene.size}/${expectedSceneIds.length}`,
      );
    }

    const orderedProbes = expectedSceneIds.map((sceneId) => ({
      sceneId,
      probeQuestion: probeByScene.get(sceneId)!,
    }));

    // 2. Blind Reader: clean neutral agent seeing ONLY the candidate compressed Memory Index.
    const blindPrompt = [
      `[EMA_BLIND_READER_RECALL]`,
      `你是「${params.targetCharacter}」。现在你只能看到下方这份候选记忆索引（没有任何原始聊天记录）。`,
      `请**严格仅根据下方候选记忆索引**逐题作答：记得就准确说出事件、人物、时间/约定与心境并指出依据；如果索引里确实没提到，必须如实回答「未提及/不记得」，绝不编造。`,
      ``,
      `【候选记忆索引】`,
      params.candidateIndexMarkdown,
      ``,
      `【待回忆问题】`,
      orderedProbes.map((p, idx) => `${idx + 1}. [${p.sceneId}] ${p.probeQuestion}`).join("\n"),
      ``,
      `请严格输出纯 JSON（覆盖全部 sceneId）：`,
      `{"answers":[{"sceneId":"...","recall":"..."}]}`,
    ].join("\n");

    const blindRes = await this.client.complete(blindPrompt, this.callOpts());
    metricsList.push(blindRes.metrics);

    const answerMap = new Map<string, string>();
    try {
      const parsed = extractJsonFromLlm<{
        answers?: Array<{ sceneId?: unknown; recall?: unknown }>;
      }>(blindRes.text);
      if (!Array.isArray(parsed?.answers)) {
        return inconclusive("invalid_blind_reader_json_shape");
      }
      for (const a of parsed.answers) {
        if (typeof a?.sceneId !== "string" || typeof a?.recall !== "string") continue;
        const sid = a.sceneId.trim();
        const recall = a.recall.trim();
        if (!expectedSet.has(sid) || !recall || answerMap.has(sid)) continue;
        answerMap.set(sid, recall);
      }
    } catch {
      return inconclusive("blind_reader_json_parse_failed");
    }

    if (answerMap.size !== expectedSceneIds.length) {
      return inconclusive(
        `incomplete_blind_reader_coverage:${answerMap.size}/${expectedSceneIds.length}`,
      );
    }

    // 3. Fact Teacher Judge: reads ground-truth trajectories + Blind Reader's recall -> verdicts.
    const qaBundle = orderedProbes
      .map(
        (p, idx) =>
          `${idx + 1}. sceneId=${p.sceneId}\n   探针问题: ${p.probeQuestion}\n   盲读回忆: ${answerMap.get(p.sceneId)}`,
      )
      .join("\n");

    const judgePrompt = [
      `[EMA_FACT_TEACHER_JUDGE]`,
      `你是 EMA 的遗忘评判教师（Fact Teacher）。`,
      `请对照【真实会话轨迹（Ground Truth Facts）】与【盲读器仅凭候选索引做出的回忆】，逐条评判：候选索引是否已经遗忘或失真了该段过往的关键事实？`,
      `评分标准：`,
      `- ${passMinScore}~100 分：关键事实、主体、约定/更正与核心情绪基本保留（forgotten=false）；`,
      `- 0~${passMinScore - 1} 分：核心事实丢失、人物/时间错乱、或盲读器回答「不记得/未提及」（forgotten=true，必须在 missingFact 中用精炼短句写明遗漏的关键事实）。`,
      ``,
      `【真实会话轨迹】`,
      formattedFacts,
      ``,
      `【盲读问答记录】`,
      qaBundle,
      ``,
      `请严格输出纯 JSON（必须覆盖全部 sceneId：${expectedSceneIds.join(", ")}）：`,
      `{"verdicts":[{"sceneId":"...","forgotten":false,"score":90,"missingFact":"","reason":"..."}]}`,
    ].join("\n");

    const judgeRes = await this.client.complete(judgePrompt, this.callOpts());
    metricsList.push(judgeRes.metrics);

    const verdictByScene = new Map<
      string,
      { forgotten: boolean; score: number; missingFact?: string; reason: string }
    >();
    try {
      const parsed = extractJsonFromLlm<{
        verdicts?: Array<{
          sceneId?: unknown;
          forgotten?: unknown;
          score?: unknown;
          missingFact?: unknown;
          reason?: unknown;
        }>;
      }>(judgeRes.text);
      if (!Array.isArray(parsed?.verdicts)) {
        return inconclusive("invalid_judge_json_shape");
      }
      for (const v of parsed.verdicts) {
        if (typeof v?.sceneId !== "string") continue;
        const sid = v.sceneId.trim();
        if (!expectedSet.has(sid) || verdictByScene.has(sid)) continue;
        if (typeof v.score !== "number" || !Number.isFinite(v.score)) {
          return inconclusive(`non_numeric_score:${sid}`);
        }
        const score = Math.max(0, Math.min(100, v.score));
        // Enforce consistency: a score below passMinScore is always treated as forgotten.
        const forgotten =
          score < passMinScore || (typeof v.forgotten === "boolean" ? v.forgotten : false);
        const missingFact =
          typeof v.missingFact === "string" && v.missingFact.trim()
            ? v.missingFact.trim()
            : undefined;
        verdictByScene.set(sid, {
          forgotten,
          score,
          missingFact,
          reason: typeof v.reason === "string" ? v.reason.trim() : "",
        });
      }
    } catch {
      return inconclusive("judge_json_parse_failed");
    }

    if (verdictByScene.size !== expectedSceneIds.length) {
      return inconclusive(
        `incomplete_judge_coverage:${verdictByScene.size}/${expectedSceneIds.length}`,
      );
    }

    const verdicts: ForgettingVerdictItem[] = orderedProbes.map((p) => {
      const matched = verdictByScene.get(p.sceneId)!;
      return {
        sceneId: p.sceneId,
        archiveRef: `archive://L0/${p.sceneId}`,
        probeQuestion: p.probeQuestion,
        blindRecall: answerMap.get(p.sceneId)!,
        forgotten: matched.forgotten,
        score: matched.score,
        ...(matched.missingFact ? { missingFact: matched.missingFact } : {}),
        reason: matched.reason,
      };
    });

    const forgottenCount = verdicts.filter((v) => v.forgotten).length;
    const avgScore = Number(
      (verdicts.reduce((acc, v) => acc + v.score, 0) / verdicts.length).toFixed(2),
    );
    const missingFacts = verdicts
      .filter((v) => v.forgotten && v.missingFact)
      .map((v) => v.missingFact as string);

    return {
      sampledCount: verdicts.length,
      forgottenCount,
      avgScore,
      passed: forgottenCount === 0 && avgScore >= passMinScore,
      inconclusive: false,
      verdicts,
      missingFacts,
      metrics: sumMetrics(metricsList),
    };
  }
}
