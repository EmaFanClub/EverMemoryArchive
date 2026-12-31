import type { LlmCallMetrics, LlmCallOptions } from "../penguin/sse-stream.js";
import { observedOS } from "../compaction/turn-evidence.js";
import type { PenguinServerLLMClient } from "../penguin/llm-client.js";
import { sumMetrics } from "../penguin/pricing.js";
import { extractJsonFromLlm } from "../persona/persona-mutator.js";
import type { DreamForgettingTeacher, ForgettingEvalResult, EmaMicroDreamConfig } from "./micro-dream-types.js";

export type BlindReaderTeacherOptions = Pick<EmaMicroDreamConfig, "evaluatorAgentId" | "model"> & {
  client: Pick<PenguinServerLLMClient, "complete">;
};

const text = (x: unknown) => typeof x === "string" ? x.trim() : "";

export class BlindReaderForgettingTeacher implements DreamForgettingTeacher {
  readonly id = "blind-reader-fact-teacher";
  private readonly client: BlindReaderTeacherOptions["client"];
  private readonly options: LlmCallOptions;

  constructor({client, model, evaluatorAgentId}: BlindReaderTeacherOptions) {
    this.client = client;
    this.options = {
      agentId: evaluatorAgentId || "default_agent", thinkingLevel: model?.thinkingLevel ?? "low",
      ...(model?.provider && model.modelId ? {provider: model.provider, modelId: model.modelId} : {}),
    };
  }

  async evaluateForgetting(input: Parameters<DreamForgettingTeacher["evaluateForgetting"]>[0]): Promise<ForgettingEvalResult> {
    const {sampledTrajectories: sample, targetCharacter, passMinScore = 80} = input;
    const ids = sample.map(s => s.sceneId);
    const metrics: LlmCallMetrics[] = [];
    const fail = (inconclusiveReason: string): ForgettingEvalResult => ({
      sampledCount: ids.length, forgottenCount: ids.length, avgScore: 0, passed: false,
      inconclusive: true, inconclusiveReason, verdicts: [], missingFacts: [], metrics: sumMetrics(metrics),
    });
    if (!ids.length) return fail("no_archived_trajectories_to_verify");
    if (new Set(ids).size !== ids.length) return fail("duplicate_sample");

    // Each call must answer precisely the same set. Never combine partial rounds.
    const ask = async (key: string, stage: string, prompt: string) => {
      const result = await this.client.complete(prompt, this.options);
      metrics.push(result.metrics);
      let rows;
      try { rows = extractJsonFromLlm<Record<string, unknown>>(result.text)?.[key]; }
      catch { return stage + "_json_parse_failed"; }
      if (!Array.isArray(rows)) return "invalid_" + stage + "_json_shape";
      const byId = new Map<string, Record<string, unknown>>();
      for (const row of rows) {
        const id = text(row?.sceneId);
        if (!ids.includes(id) || byId.has(id)) return "invalid_" + stage + "_coverage";
        byId.set(id, row);
      }
      if (byId.size !== ids.length) return `incomplete_${stage}_coverage:${byId.size}/${ids.length}`;
      return ids.map(id => byId.get(id)!);
    };

    const facts = sample.map(s => `### Scene ${s.sceneId} (${s.title} · ${s.setting})
${s.items.map(it => `输入：${it.inputText.slice(0,220)} | OS：${(observedOS(it) || "(未记录)").slice(0,140)} | 行动：${(it.gtActionText || "(未记录)").slice(0,220)}`).join("\n").slice(0,1400)}`).join("\n");
    const probes = await ask("probes", "probes", `[EMA_FACT_TEACHER_PROBES]
为「${targetCharacter}」每段经历各提一个可核验的问题，考察关键事实、约定、更正或情绪转折。不得泄露答案或原句关键词。
${facts}
只输出 JSON：{"probes":[{"sceneId":"...","probeQuestion":"..."}]}`);
    if (typeof probes === "string") return fail(probes);
    const questions = probes.map(p => text(p.probeQuestion));
    if (questions.some(q => !q)) return fail("empty_probe");

    // No ground truth, previous answers, hints or scores in the blind reader's context.
    const answers = await ask("answers", "blind_reader", `[EMA_BLIND_READER_RECALL]
你是「${targetCharacter}」，仅根据下方索引逐题回答，说明依据。没有记载请说“不记得”，不要编造。
${input.candidateIndexMarkdown}
${ids.map((id, i) => `[${id}] ${questions[i]}`).join("\n")}
只输出 JSON：{"answers":[{"sceneId":"...","recall":"..."}]}`);
    if (typeof answers === "string") return fail(answers);
    const recalls = answers.map(a => text(a.recall));
    if (recalls.some(r => !r)) return fail("empty_recall");

    const grades = await ask("verdicts", "judge", `[EMA_FACT_TEACHER_JUDGE]
对照原经历逐条给盲读打 0–100 分。事实、主体、约定、更正或核心情绪遗漏、失真，或不记得，须低于 ${passMinScore} 分并写明遗漏。
${facts}
${ids.map((id, i) => `[${id}] 探针问题: ${questions[i]}\n盲读回忆: ${recalls[i]}`).join("\n")}
只输出 JSON：{"verdicts":[{"sceneId":"...","forgotten":false,"score":90,"missingFact":"","reason":"..."}]}`);
    if (typeof grades === "string") return fail(grades);
    const verdicts = [];
    for (const [i, row] of grades.entries()) {
      const {score, forgotten} = row, sceneId = ids[i];
      if (typeof score !== "number" || !Number.isFinite(score)) return fail("non_numeric_score:" + sceneId);
      if (score < 0 || score > 100 || typeof forgotten !== "boolean") return fail("invalid_verdict:" + sceneId);
      verdicts.push({
        sceneId, archiveRef: "archive://L0/" + sceneId, probeQuestion: questions[i], blindRecall: recalls[i],
        score, forgotten: forgotten || score < passMinScore, missingFact: text(row.missingFact), reason: text(row.reason),
      });
    }
    const missed = verdicts.filter(v => v.forgotten);
    const avgScore = Number((verdicts.reduce((n, v) => n + v.score, 0) / ids.length).toFixed(2));
    return {
      sampledCount: ids.length, forgottenCount: missed.length, avgScore, passed: !missed.length && avgScore >= passMinScore,
      inconclusive: false, verdicts, missingFacts: missed.map(v => v.missingFact).filter(Boolean), metrics: sumMetrics(metrics),
    };
  }
}
