import { describe, expect, test, vi } from "vitest";
import WorldExplorationSkill from "..";

function context() {
  return {
    actorId: 1,
    server: {
      controller: {
        life: {
          listWorldPlaces: vi.fn(async () => []),
          proposePlace: vi.fn(async () => ({ id: 7, status: "rumored" })),
          locatePlace: vi.fn(async () => ({ id: 7, status: "located" })),
          planPlaceExploration: vi.fn(async () => ({
            id: 9,
            status: "planned",
          })),
        },
      },
    } as any,
  };
}

describe("world-exploration-skill", () => {
  test("records conversation places as rumors with a fact boundary", async () => {
    const skill = new WorldExplorationSkill(".", "world-exploration-skill");
    const ctx = context();
    const result = await skill.execute(
      {
        action: "propose",
        name: "旧书店",
        source_description: "owner 说附近有一家",
      },
      ctx,
    );
    expect(result.success).toBe(true);
    expect(ctx.server.controller.life.proposePlace).toHaveBeenCalledWith(
      1,
      expect.objectContaining({ name: "旧书店", source: "conversation" }),
    );
    expect(JSON.parse(result.content!).fact_boundary).toContain("not visited");
  });

  test("returns a planned exploration without claiming it happened", async () => {
    const skill = new WorldExplorationSkill(".", "world-exploration-skill");
    const result = await skill.execute(
      { action: "explore", place_id: 7 },
      context(),
    );
    expect(result.success).toBe(true);
    expect(JSON.parse(result.content!).note).toContain(
      "planned is not completed",
    );
  });
  test("blocks mutating world actions while executing a structured life activity", async () => {
    const skill = new WorldExplorationSkill(".", "world-exploration-skill");
    const server = {
      controller: {
        life: {
          planPlaceExploration: vi.fn(),
          listWorldPlaces: vi.fn(async () => []),
        },
      },
    } as any;
    const blocked = await skill.execute(
      { action: "explore", place_id: 1 },
      { actorId: 1, server, data: { lifeActivityId: 42 } },
    );
    expect(blocked.success).toBe(false);
    expect(server.controller.life.planPlaceExploration).not.toHaveBeenCalled();
    const listed = await skill.execute(
      { action: "list" },
      { actorId: 1, server, data: { lifeActivityId: 42 } },
    );
    expect(listed.success).toBe(true);
  });
});
