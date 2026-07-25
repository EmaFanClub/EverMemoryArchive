import { z } from "zod";
import { Skill } from "../base";
import type { ToolContext, ToolResult } from "../../tools/base";

const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("list") }).strict(),
  z
    .object({
      action: z.literal("propose"),
      name: z.string().min(1).max(120),
      kind: z.string().max(80).optional(),
      description: z.string().max(1000).optional(),
      source_description: z.string().min(1).max(500),
      tags: z.array(z.string().max(40)).max(20).optional(),
      available_activity_types: z.array(z.string().max(40)).max(10).optional(),
      weather_exposure: z.enum(["indoor", "outdoor", "mixed"]).optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal("locate"),
      place_id: z.number().int().positive(),
    })
    .strict(),
  z
    .object({
      action: z.literal("explore"),
      place_id: z.number().int().positive(),
    })
    .strict(),
]);

export default class WorldExplorationSkill extends Skill {
  description =
    "用于让生活世界渐进扩展：记录听说的地点、确认地点并安排亲自探索；听说不等于去过。";
  parameters = schema.toJSONSchema();

  async execute(args: unknown, context?: ToolContext): Promise<ToolResult> {
    const parsed = schema.safeParse(args);
    if (!parsed.success)
      return {
        success: false,
        content: `Invalid world exploration input: ${parsed.error.message}`,
      };
    if (!context?.server || !context.actorId)
      return { success: false, content: "Missing actor/server context." };
    if (
      typeof context.data?.lifeActivityId === "number" &&
      parsed.data.action !== "list"
    ) {
      return {
        success: false,
        content:
          "A running life activity may inspect places, but cannot propose, locate, or schedule another exploration activity.",
      };
    }
    try {
      const { server, actorId } = context;
      if (parsed.data.action === "list") {
        const places = await server.controller.life.listWorldPlaces(actorId);
        return { success: true, content: JSON.stringify({ places }) };
      }
      if (parsed.data.action === "propose") {
        const place = await server.controller.life.proposePlace(actorId, {
          name: parsed.data.name,
          kind: parsed.data.kind,
          description: parsed.data.description,
          sourceDescription: parsed.data.source_description,
          tags: parsed.data.tags,
          availableActivityTypes: parsed.data.available_activity_types,
          weatherExposure: parsed.data.weather_exposure,
          source: "conversation",
        });
        return {
          success: true,
          content: JSON.stringify({
            place,
            fact_boundary: "rumored means heard about, not visited",
          }),
        };
      }
      if (parsed.data.action === "locate") {
        const place = await server.controller.life.locatePlace(
          actorId,
          parsed.data.place_id,
        );
        return { success: true, content: JSON.stringify({ place }) };
      }
      const activity = await server.controller.life.planPlaceExploration(
        actorId,
        parsed.data.place_id,
      );
      return {
        success: true,
        content: JSON.stringify({
          activity,
          note: "planned is not completed; scheduler execution is required",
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
