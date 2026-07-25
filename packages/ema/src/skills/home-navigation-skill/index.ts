import { z } from "zod";
import { Skill } from "../base";
import type { ToolContext, ToolResult } from "../../tools/base";

const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("list_home") }).strict(),
  z
    .object({
      action: z.literal("move"),
      location_id: z.enum([
        "home-bedroom",
        "home-living-room",
        "home-kitchen",
        "home-balcony",
      ]),
    })
    .strict(),
  z
    .object({
      action: z.literal("inspect"),
      object_key: z.string().min(1).max(120),
      open: z.boolean().optional(),
    })
    .strict(),
]);

export default class HomeNavigationSkill extends Skill {
  description =
    "一次列出住宅全部房间和家具，或持久化移动并检查当前房间家具；未知收纳内容仍为 unknown。";
  parameters = schema.toJSONSchema();

  async execute(args: unknown, context?: ToolContext): Promise<ToolResult> {
    const parsed = schema.safeParse(args);
    if (!parsed.success)
      return {
        success: false,
        content: `Invalid home input: ${parsed.error.message}`,
      };
    if (!context?.server || context.actorId === undefined)
      return { success: false, content: "Missing actor/server context." };
    // Mutation authority is issued only by the host. Job payloads and model
    // arguments cannot manufacture it; listing remains universally read-only.
    if (
      context.capabilities?.allowHomeMutation !== true &&
      parsed.data.action !== "list_home"
    )
      return {
        success: false,
        content:
          "This run may list home facts but is not allowed to mutate the home.",
      };
    try {
      const life = context.server.controller.life;
      const value =
        parsed.data.action === "list_home"
          ? await life.listHome(context.actorId)
          : parsed.data.action === "move"
            ? await life.moveHome(context.actorId, parsed.data.location_id)
            : await life.inspectHomeObject(
                context.actorId,
                parsed.data.object_key,
                parsed.data.open ?? false,
              );
      return {
        success: true,
        content: JSON.stringify({
          [parsed.data.action === "list_home"
            ? "home"
            : parsed.data.action === "move"
              ? "state"
              : "object"]: value,
          fact_boundary:
            "unknown contents are not empty and must not be invented",
        }),
      };
    } catch (error) {
      return {
        success: false,
        content: error instanceof Error ? error.message : String(error),
      };
    }
  }
}
