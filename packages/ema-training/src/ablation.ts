/**
 * @prism-shadow/ema - Base Model & Thinking Level Ablation Harness (RFC-0003 / RFC-0005)
 *
 * Benchmarks candidate (provider, modelId, thinkingLevel) configurations on P_{0,0}
 * across warmup / early scenes to empirically select the best Student and Teacher
 * configurations based on:
 * - Format reliability (<OS> & <Action> compliance)
 * - Teacher-evaluated OS consistency & Action similarity score (0-100)
 * - Wall-clock latency (ms/turn)
 * - Token consumption & cache efficiency
 */

import type { SceneWindow } from "@prism-shadow/ema-persona/state.js";
import type { LlmCallMetrics } from "@prism-shadow/ema-penguin/sse-stream.js";
import { PenguinServerLLMClient } from "@prism-shadow/ema-penguin/llm-client.js";
import { sumMetrics, emptyMetrics } from "@prism-shadow/ema-penguin/pricing.js";
import { EmaPersonaTrainer } from "./trainer.js";
import { createInitialPersonalityTemplate, type CompanionPersonality } from "@prism-shadow/ema-persona/personality.js";

export interface ModelAblationCandidate {
  id: string;
  provider: string;
  modelId: string;
  thinkingLevel: "low" | "medium" | "high" | "xhigh" | "max";
}

export interface ModelAblationResult {
  candidate: ModelAblationCandidate;
  sceneCount: number;
  turnCount: number;
  formatSuccessRate: number;
  osConsistencyRate: number;
  meanOsScore: number;
  meanActionScore: number;
  meanCombinedScore: number;
  totalLatencyMs: number;
  msPerTurn: number;
  metrics: LlmCallMetrics;
  sampleOutputs: Array<{
    turnId: string;
    inputText: string;
    predictedOS: string;
    predictedAction: string;
    gtActionText: string;
    combinedScore: number;
  }>;
  error?: string;
}

export interface RunAblationOptions {
  candidates: readonly ModelAblationCandidate[];
  scenes: SceneWindow[];
  personality?: CompanionPersonality;
  targetCharacter?: string;
  protagonistCharacter?: string;
  teacherModel: Omit<ModelAblationCandidate, "id">;
  studentBatchSize?: number;
  onCandidateResult?: (res: ModelAblationResult) => void;
}

/**
 * Evaluates each candidate model + thinking level on the same fixed personality P_{0,0}
 * and scene slice using a consistent Teacher judge.
 */
export async function runModelAndThinkingAblation(
  options: RunAblationOptions,
): Promise<ModelAblationResult[]> {
  const {candidates, teacherModel} = options;
  if (!candidates?.length || !teacherModel) throw Error("Explicit candidates and teacher required");
  const client = new PenguinServerLLMClient();
  const results: ModelAblationResult[] = [];
  const personality =
    options.personality ||
    createInitialPersonalityTemplate({
      name: options.targetCharacter || "Companion",
      protagonistName: options.protagonistCharacter || "主角",
    });

  for (const candidate of candidates) {
    const startedAt = Date.now();
    try {
      const trainer = new EmaPersonaTrainer(
        {
          targetCharacter: options.targetCharacter || personality.name,
          protagonistCharacter: options.protagonistCharacter || "主角",
          studentModel: {
            provider: candidate.provider,
            modelId: candidate.modelId,
            thinkingLevel: candidate.thinkingLevel,
          },
          teacherModel,
          studentBatchSize: options.studentBatchSize ?? 6,
          enableReflectionCheck: false,
          syncAgentOnDisk: false,
        },
        {
          client,
          initialPersonality: personality,
        },
      );

      let totalTurns = 0;
      let validFormatTurns = 0;
      let osConsistentTurns = 0;
      let sumOsScore = 0;
      let sumActionScore = 0;
      let sumCombinedScore = 0;
      const allMetrics = [];
      const sampleOutputs: ModelAblationResult["sampleOutputs"] = [];

      for (const scene of options.scenes) {
        const fwd = await trainer.runStudentSceneForward(scene);
        allMetrics.push(...fwd.metrics);

        for (const p of fwd.predictions) {
          totalTurns++;
          if (p.formatValid) validFormatTurns++;
        }

        const evaluated = await trainer.evaluateScenePredictions(scene, fwd.predictions);
        allMetrics.push(...evaluated.metrics);

        for (const it of evaluated.items) {
          if (it.osConsistent) osConsistentTurns++;
          sumOsScore += it.osScore;
          sumActionScore += it.actionScore;
          sumCombinedScore += it.combinedScore;
          if (sampleOutputs.length < 4) {
            sampleOutputs.push({
              turnId: it.turnId,
              inputText: it.inputText,
              predictedOS: it.predictedOS,
              predictedAction: it.predictedAction,
              gtActionText: it.gtActionText,
              combinedScore: it.combinedScore,
            });
          }
        }
      }

      const totalLatencyMs = Date.now() - startedAt;
      const denom = Math.max(1, totalTurns);
      const res: ModelAblationResult = {
        candidate,
        sceneCount: options.scenes.length,
        turnCount: totalTurns,
        formatSuccessRate: Number((validFormatTurns / denom).toFixed(3)),
        osConsistencyRate: Number((osConsistentTurns / denom).toFixed(3)),
        meanOsScore: Number((sumOsScore / denom).toFixed(1)),
        meanActionScore: Number((sumActionScore / denom).toFixed(1)),
        meanCombinedScore: Number((sumCombinedScore / denom).toFixed(1)),
        totalLatencyMs,
        msPerTurn: Math.round(totalLatencyMs / denom),
        metrics: sumMetrics(allMetrics),
        sampleOutputs,
      };
      results.push(res);
      options.onCandidateResult?.(res);
    } catch (err: any) {
      const totalLatencyMs = Date.now() - startedAt;
      const res: ModelAblationResult = {
        candidate,
        sceneCount: options.scenes.length,
        turnCount: 0,
        formatSuccessRate: 0,
        osConsistencyRate: 0,
        meanOsScore: 0,
        meanActionScore: 0,
        meanCombinedScore: 0,
        totalLatencyMs,
        msPerTurn: 0,
        metrics: { ...emptyMetrics(), latencyMs: totalLatencyMs },
        sampleOutputs: [],
        error: err?.message || String(err),
      };
      results.push(res);
      options.onCandidateResult?.(res);
    }
  }

  return results;
}
