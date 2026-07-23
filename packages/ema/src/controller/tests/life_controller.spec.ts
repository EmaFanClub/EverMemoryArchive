import { describe, expect, test, vi } from "vitest";
import { LifeController } from "../life_controller";

function fixture() {
  const state = {
    actorId: 1,
    worldId: "ema-default",
    timezone: "Asia/Shanghai",
    homeLocationId: "home-bedroom",
    currentLocationId: "home-bedroom",
    mood: {
      valence: 0,
      arousal: 0,
      socialEnergy: 0,
      curiosity: 0,
      stress: 0,
      updatedAt: 1,
      causes: [],
    },
    recentCompletedActivityIds: [],
  };
  const server = {
    lifeService: {
      ensureActor: vi.fn(async () => state),
      getSnapshot: vi.fn(async () => ({ state: { ...state } })),
      recordConversationCuriosity: vi.fn(),
    },
    worldExpansionService: {
      resolveLocation: vi.fn(async () => null),
    },
    dbService: {
      lifeWorldDB: {
        upsertActorLifeState: vi.fn(async () => 1),
        listLifeActivities: vi.fn(async () => []),
        listActorInterests: vi.fn(async () => []),
        listWebDiscoveries: vi.fn(async () => []),
        listShareCandidates: vi.fn(async () => []),
        getShareCandidate: vi.fn(async () => ({
          id: 4,
          actorId: 1,
          status: "pending",
        })),
        transitionShareCandidate: vi.fn(async () => ({
          id: 4,
          actorId: 1,
          status: "shared",
        })),
      },
    },
  };
  return { controller: new LifeController(server as never), server, state };
}

describe("LifeController", () => {
  test("validates and persists user-correctable world state", async () => {
    const { controller, server, state } = fixture();
    await controller.updateState(1, {
      timezone: "Europe/Paris",
      currentLocationId: "nearby-library",
    });
    expect(
      server.dbService.lifeWorldDB.upsertActorLifeState,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        timezone: "Europe/Paris",
        currentLocationId: "nearby-library",
      }),
    );
    expect(
      server.dbService.lifeWorldDB.upsertActorLifeState,
    ).toHaveBeenCalled();
    await expect(
      controller.updateState(1, { timezone: "Not/AZone" }),
    ).rejects.toThrow("Invalid IANA timezone");
    await expect(
      controller.updateState(1, { currentLocationId: "moon" }),
    ).rejects.toThrow("Invalid currentLocationId");
  });

  test("only consumes actor-owned pending share candidates", async () => {
    const { controller, server } = fixture();
    expect(
      await controller.transitionShareCandidate(1, 4, "shared"),
    ).toMatchObject({ status: "shared" });
    server.dbService.lifeWorldDB.getShareCandidate.mockResolvedValueOnce({
      id: 4,
      actorId: 2,
      status: "pending",
    });
    await expect(
      controller.transitionShareCandidate(1, 4, "dismissed"),
    ).rejects.toThrow("does not belong");
    expect(
      server.dbService.lifeWorldDB.transitionShareCandidate,
    ).toHaveBeenCalledTimes(1);
  });
});
