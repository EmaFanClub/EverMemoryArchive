import { z } from "zod";

import { Tool } from "./base";
import type { ToolContext, ToolResult } from "./base";

const EvidenceSchema = z
  .object({
    type: z
      .string()
      .min(1)
      .describe("证据类型，例如 web_extract、file、observation 或 tool_result"),
    summary: z.string().min(1).describe("证据实际证明了什么；不要扩大证据范围"),
    url: z.string().url().optional(),
    extractedCharacters: z.number().int().nonnegative().optional(),
    reference: z.string().min(1).optional(),
  })
  .strict();

const CompletedSchema = z
  .object({
    outcome: z.literal("completed"),
    result: z.string().min(1),
    evidence: z.array(EvidenceSchema).min(1),
  })
  .strict();

const PartialSchema = z
  .object({
    outcome: z.literal("partial"),
    progress: z.string().min(1),
    retryAt: z.number().int().positive().optional(),
    evidence: z.array(EvidenceSchema).min(1),
  })
  .strict();

const BlockedSchema = z
  .object({
    outcome: z.literal("blocked"),
    reason: z.string().min(1),
    retryAt: z.number().int().positive(),
    evidence: z.array(EvidenceSchema).optional(),
  })
  .strict();

const FailedSchema = z
  .object({
    outcome: z.literal("failed"),
    error: z.string().min(1),
    retryable: z.boolean(),
    evidence: z.array(EvidenceSchema).optional(),
  })
  .strict();

export const LifeActivityAttemptResultSchema = z.discriminatedUnion("outcome", [
  CompletedSchema,
  PartialSchema,
  BlockedSchema,
  FailedSchema,
]);

export type LifeActivityAttemptResult = z.infer<
  typeof LifeActivityAttemptResultSchema
>;

/** Captures evidence from a structured life-activity attempt without committing domain state. */
export class LifeActivityResultTool extends Tool {
  name = "submit_life_activity_result";

  description =
    "提交结构化生活活动本次尝试的草稿结果。仅当当前任务关联 lifeActivityId 时使用；它只返回 completed/partial/blocked/failed 及证据，不写记忆、不修改活动状态。提交后结束本轮，由领域 Runner 验证并提交。";

  parameters = LifeActivityAttemptResultSchema.toJSONSchema();

  async execute(args: unknown, context?: ToolContext): Promise<ToolResult> {
    if (typeof context?.data?.lifeActivityId !== "number") {
      return {
        success: false,
        content:
          "submit_life_activity_result can only be used for a structured life activity with lifeActivityId.",
      };
    }
    if (context.data.lifeActivityAttemptResult !== undefined) {
      return {
        success: false,
        content: "A life activity attempt result has already been submitted.",
      };
    }

    const parsed = LifeActivityAttemptResultSchema.safeParse(args);
    if (!parsed.success) {
      return {
        success: false,
        content: `Invalid life activity attempt result: ${parsed.error.message}`,
      };
    }

    context.data.lifeActivityAttemptResult = parsed.data;
    return {
      success: true,
      content: JSON.stringify(parsed.data),
    };
  }
}
