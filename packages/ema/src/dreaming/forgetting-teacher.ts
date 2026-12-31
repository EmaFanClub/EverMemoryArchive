import type { LlmCallMetrics, LlmCallOptions } from "../penguin/sse-stream.js";
import { checkForgetting, type ForgettingCheck } from "#memory/forgetting.js";
import type { PenguinServerLLMClient } from "../penguin/llm-client.js";
import { sumMetrics } from "../penguin/pricing.js";
import { extractJsonFromLlm } from "../persona/persona-mutator.js";
import type { DreamForgettingTeacher, ForgettingEvalResult, EmaMicroDreamConfig } from "./micro-dream-types.js";

export type BlindReaderTeacherOptions = Pick<EmaMicroDreamConfig, "evaluatorAgentId" | "model"> & {
  client: Pick<PenguinServerLLMClient, "complete">;
};

export function decodeDreamReply(raw: string) {
  try { return extractJsonFromLlm<Record<string, unknown> | null>(raw); }
  catch { return undefined; }
}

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

  async evaluateForgetting(input: ForgettingCheck): Promise<ForgettingEvalResult> {
    const metrics: LlmCallMetrics[] = [];
    const grade = await checkForgetting(input, async prompt => {
      const result = await this.client.complete(prompt, this.options);
      metrics.push(result.metrics);
      return decodeDreamReply(result.text);
    });
    return { ...grade, metrics: sumMetrics(metrics) };
  }
}
