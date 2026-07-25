import { describe, expect, test, vi } from "vitest";
import HomeNavigationSkill from "..";

const makeContext = (actorId = 1) => ({
  actorId,
  server: {
    controller: {
      life: {
        listHome: vi.fn(async (id) => ({ actorId: id, rooms: [] })),
        moveHome: vi.fn(async (id, locationId) => ({
          actorId: id,
          currentLocationId: locationId,
        })),
        inspectHomeObject: vi.fn(async (id, key) => ({
          actorId: id,
          objectKey: key,
          interaction: { contentsKnowledge: "unknown" },
        })),
      },
    },
  } as any,
});

describe("home-navigation-skill", () => {
  test("lists the whole home in one bounded call", async () => {
    const skill = new HomeNavigationSkill(".", "home-navigation-skill");
    const ctx = makeContext(7);
    const result = await skill.execute({ action: "list_home" }, ctx);
    expect(result.success).toBe(true);
    expect(ctx.server.controller.life.listHome).toHaveBeenCalledTimes(1);
    expect(ctx.server.controller.life.listHome).toHaveBeenCalledWith(7);
  });

  test("never accepts forged actor/world/location fields", async () => {
    const skill = new HomeNavigationSkill(".", "home-navigation-skill");
    const ctx = makeContext(2);
    const result = await skill.execute(
      { action: "inspect", object_key: "wardrobe", actorId: 1 },
      ctx,
    );
    expect(result.success).toBe(false);
    expect(ctx.server.controller.life.inspectHomeObject).not.toHaveBeenCalled();
  });

  test("preserves unknown semantics and blocks recursive mutations", async () => {
    const skill = new HomeNavigationSkill(".", "home-navigation-skill");
    const ctx = makeContext();
    const inspected = await skill.execute(
      { action: "inspect", object_key: "wardrobe" },
      { ...ctx, capabilities: { allowHomeMutation: true } },
    );
    expect(
      JSON.parse(inspected.content!).object.interaction.contentsKnowledge,
    ).toBe("unknown");
    for (const data of [
      { task: "activity" },
      { task: "activity", lifeActivityId: 9 },
      { task: "wake" },
      { task: "sleep" },
      { allowHomeMutation: true },
    ]) {
      const blocked = await skill.execute(
        { action: "move", location_id: "home-kitchen" },
        { ...ctx, data },
      );
      expect(blocked.success).toBe(false);
    }
    expect(ctx.server.controller.life.moveHome).not.toHaveBeenCalled();

    const allowed = await skill.execute(
      { action: "move", location_id: "home-kitchen" },
      { ...ctx, capabilities: { allowHomeMutation: true } },
    );
    expect(allowed.success).toBe(true);
  });
});
