import { z } from "zod";
import { Tool } from "./base";
import type { ToolResult, ToolContext } from "./base";
import { type SkillRegistry } from "../skills";

const ExeSkillSchema = z
  .object({
    skill_name: z.string().min(1).describe("需要执行的 skill 名称"),
    skill_args: z.any().optional().describe("传给 skill.execute 的参数对象"),
  })
  .strict();

export class ExecSkillTool extends Tool {
  private registry: SkillRegistry;

  /**
   * @param registry - In-memory registry of skills keyed by name.
   */
  constructor(registry: SkillRegistry) {
    super();
    this.registry = registry;
  }

  name = "exec_skill";

  description =
    "此工具用于执行指定的技能并返回执行结果。执行前必须确保已经使用 get_skill 工具查询过目标技能的详细说明，并且明确该技能能够完成当前任务。";

  parameters = ExeSkillSchema.toJSONSchema();

  /**
   * Executes a registered skill by name.
   * @param args - Arguments containing skill name and payload.
   * @param context - Optional tool context forwarded to the skill.
   */
  async execute(args: unknown, context?: ToolContext): Promise<ToolResult> {
    let payload: z.infer<typeof ExeSkillSchema>;
    try {
      payload = ExeSkillSchema.parse(args);
    } catch (err) {
      return {
        success: false,
        content: `Invalid exe_skill_tool input: ${(err as Error).message}`,
      };
    }

    if (
      context?.allowedSkillNames &&
      !context.allowedSkillNames.has(payload.skill_name)
    ) {
      return {
        success: false,
        content: `Skill '${payload.skill_name}' is not allowed for this task.`,
      };
    }

    if (
      typeof context?.data?.lifeActivityId === "number" &&
      STRUCTURED_ACTIVITY_FORBIDDEN_MEMORY_SKILLS.has(payload.skill_name)
    ) {
      return {
        success: false,
        content:
          "Structured life activities cannot write memory before the domain result is committed. Submit an evidence-bound result with submit_life_activity_result instead.",
      };
    }

    const skill = this.registry[payload.skill_name];
    if (!skill) {
      return {
        success: false,
        content: `Skill '${payload.skill_name}' does not exist.`,
      };
    }
    return await skill.execute(payload.skill_args, context);
  }
}

const STRUCTURED_ACTIVITY_FORBIDDEN_MEMORY_SKILLS = new Set([
  "update-short-term-memory-skill",
  "update-long-term-memory-skill",
  "update-personality-skill",
]);
