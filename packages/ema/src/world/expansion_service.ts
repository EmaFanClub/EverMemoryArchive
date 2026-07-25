import type {
  ExperienceSource,
  LifeActivityEntity,
  PlaceDiscoveryEntity,
  WorldPlaceEntity,
  WorldPlaceImportance,
  WorldPlaceStatus,
} from "../db";
import type { Server } from "../server";
import {
  normalizeWorldPlaceKey,
  resolveWorldPlaceStatus,
  worldPlaceEntityToLocation,
} from "./dynamic_places";
import { DEFAULT_WORLD_ID, type WorldLocation } from "./base";

const WEEK_MS = 7 * 86_400_000;
const MONTH_MS = 30 * 86_400_000;
const MAX_DISCOVERIES_PER_WEEK = 2;
const MAX_CONFIRMED_PER_MONTH = 4;
const CANDIDATE_ARCHIVE_MS = 30 * 86_400_000;

export interface DiscoverPlaceInput {
  actorId: number;
  name: string;
  kind?: string;
  description?: string;
  importance?: WorldPlaceImportance;
  details?: Array<{ key: string; value?: string }>;
  source: Extract<
    ExperienceSource,
    "conversation" | "web" | "world" | "system"
  >;
  sourceId?: string;
  sourceDescription?: string;
  tags?: string[];
  relatedInterestIds?: number[];
  anchorLocationId?: string;
  availableActivityTypes?: string[];
  weatherExposure?: "indoor" | "outdoor" | "mixed";
  at?: number;
}

/** Bounded discovery/verification/visit lifecycle for actor-owned world places. */
export class WorldExpansionService {
  constructor(private readonly server: Server) {}

  async discoverPlace(input: DiscoverPlaceInput): Promise<WorldPlaceEntity> {
    const at = input.at ?? Date.now();
    const state = await this.server.lifeService.ensureActor(input.actorId, at);
    const name = input.name.trim().slice(0, 120);
    if (!name) throw new Error("Place name cannot be empty.");
    const placeKey = normalizeWorldPlaceKey(name);
    const existing = (
      await this.server.dbService.lifeWorldDB.listWorldPlaces({
        actorId: input.actorId,
        worldId: state.worldId,
      })
    ).find((item) => item.placeKey === placeKey);
    if (existing) {
      await this.recordEvidence(existing, input, at);
      return existing;
    }
    const recent = await this.server.dbService.lifeWorldDB.listPlaceDiscoveries(
      {
        actorId: input.actorId,
        observedAfter: at - WEEK_MS,
      },
    );
    const newlyIntroduced = new Set(recent.map((item) => item.placeId));
    if (newlyIntroduced.size >= MAX_DISCOVERIES_PER_WEEK) {
      throw new Error("Weekly place discovery budget exceeded.");
    }
    const place: WorldPlaceEntity = {
      actorId: input.actorId,
      worldId: state.worldId || DEFAULT_WORLD_ID,
      placeKey,
      name,
      kind: input.kind?.trim().slice(0, 80),
      description: input.description?.trim().slice(0, 1000),
      anchorLocationId: input.anchorLocationId ?? "nearby-street",
      availableActivityTypes: unique(
        input.availableActivityTypes ?? ["explore", "visit"],
      ),
      weatherExposure: input.weatherExposure ?? "mixed",
      private: false,
      status: "rumored",
      provenance: {
        source: input.source,
        sourceId: input.sourceId,
        description: input.sourceDescription?.slice(0, 500),
        observedAt: at,
      },
      tags: unique(input.tags ?? []).slice(0, 20),
      visitCount: 0,
      importance: input.importance ?? "ordinary",
      details: (input.details ?? [])
        .slice(0, 12)
        .map((detail) => ({
          key: detail.key.trim().slice(0, 80),
          value: detail.value?.trim().slice(0, 500),
          knowledge: "reported" as const,
          source: input.source,
          observedAt: at,
        }))
        .filter((detail) => detail.key.length > 0),
    };
    const id = await this.server.dbService.lifeWorldDB.upsertWorldPlace(place);
    const stored = (await this.server.dbService.lifeWorldDB.getWorldPlace(id))!;
    await this.recordEvidence(stored, input, at);
    return stored;
  }

  async locatePlace(actorId: number, placeId: number, at = Date.now()) {
    const place = await this.requireOwnedPlace(actorId, placeId);
    if (
      place.status === "located" ||
      place.status === "visited" ||
      place.status === "familiar"
    )
      return place;
    if (place.status !== "rumored" && place.status !== "dormant") {
      throw new Error(`Place cannot be located from ${place.status}.`);
    }
    return await this.server.dbService.lifeWorldDB.transitionWorldPlace({
      id: placeId,
      from: place.status,
      to: "located",
      transitionedAt: at,
    });
  }

  async planExploration(
    actorId: number,
    placeId: number,
    at = Date.now(),
  ): Promise<LifeActivityEntity> {
    const place = await this.requireOwnedPlace(actorId, placeId);
    if (
      place.status !== "located" &&
      place.status !== "visited" &&
      place.status !== "familiar"
    ) {
      throw new Error("A place must be located before it can be explored.");
    }
    const monthly = await this.server.dbService.lifeWorldDB.listWorldPlaces({
      actorId,
    });
    const confirmed = monthly.filter(
      (item) =>
        item.firstLocatedAt !== undefined &&
        item.firstLocatedAt >= at - MONTH_MS &&
        ["visited", "familiar"].includes(item.status),
    );
    if (place.visitCount === 0 && confirmed.length >= MAX_CONFIRMED_PER_MONTH) {
      throw new Error("Monthly confirmed-place budget exceeded.");
    }
    const generation = Math.max(1, place.explorationGeneration ?? 1);
    const entity: LifeActivityEntity = {
      actorId,
      type: "explore",
      title: `探索${place.name}`,
      locationId: `world-place-${place.id}`,
      status: "planned",
      plannedAt: at,
      plannedStartAt: at + 60 * 60_000,
      motivation: `亲自确认此前${place.provenance.source === "web" ? "在网上看到" : "听说"}的地点`,
      expectedOutcome: "形成一次可验证的到访记录，并补充地点细节",
      relatedInterestIds: [],
      relatedMemoryIds: [],
      experienceSource: "activity",
      idempotencyKey: `explore-place:${place.id}:generation:${generation}`,
    };
    const id =
      await this.server.dbService.lifeWorldDB.upsertLifeActivity(entity);
    const activity =
      (await this.server.dbService.lifeWorldDB.getLifeActivity(id))!;
    if (activity.status === "planned") {
      await this.ensureExplorationScheduled(activity, place);
    }
    return activity;
  }

  /** Explicitly opens a new exploration generation after a cancelled tombstone. */
  async reopenExploration(
    actorId: number,
    placeId: number,
    at = Date.now(),
  ): Promise<LifeActivityEntity> {
    const place = await this.requireOwnedPlace(actorId, placeId);
    const generation = Math.max(1, place.explorationGeneration ?? 1);
    const existing = (
      await this.server.dbService.lifeWorldDB.listLifeActivities({ actorId })
    ).find(
      (item) =>
        item.idempotencyKey ===
        `explore-place:${placeId}:generation:${generation}`,
    );
    if (!existing || existing.status !== "cancelled") {
      throw new Error(
        "Exploration can only be reopened after its current generation is cancelled.",
      );
    }
    place.explorationGeneration = generation + 1;
    place.explorationReopenedAt = at;
    await this.server.dbService.lifeWorldDB.upsertWorldPlace(place);
    return await this.planExploration(actorId, placeId, at);
  }

  async recordVisit(
    activity: LifeActivityEntity,
    at = Date.now(),
  ): Promise<WorldPlaceEntity | null> {
    if (
      activity.id === undefined ||
      activity.status !== "completed" ||
      activity.type !== "explore" ||
      !activity.locationId.startsWith("world-place-")
    )
      return null;
    const id = Number(activity.locationId.slice("world-place-".length));
    if (!Number.isSafeInteger(id)) return null;
    const completed = await this.server.dbService.lifeWorldDB.getLifeActivity(
      activity.id,
    );
    if (
      !completed ||
      completed.status !== "completed" ||
      completed.type !== "explore" ||
      completed.actorId !== activity.actorId ||
      completed.locationId !== activity.locationId
    )
      return null;
    const place = await this.server.dbService.lifeWorldDB.getWorldPlace(id);
    if (!place || place.actorId !== completed.actorId) return null;
    if (!["located", "visited", "familiar", "dormant"].includes(place.status))
      return null;
    const nextVisits = place.visitCount + 1;
    const warranted = resolveWorldPlaceStatus(
      {
        status: place.status,
        firstLocatedAt: place.firstLocatedAt,
        visitCount: nextVisits,
        lastVisitedAt: at,
      },
      at,
    );
    const wantsFamiliar = warranted === "familiar";
    const to: WorldPlaceStatus =
      place.status === "familiar" || wantsFamiliar ? "familiar" : "visited";
    const applyVisit = this.server.dbService.lifeWorldDB.applyExplorationVisit;
    // Older adapters cannot atomically fence this projection by activity id.
    if (!applyVisit) return null;
    const updated = await applyVisit.call(
      this.server.dbService.lifeWorldDB,
      id,
      completed.id!,
      to,
      at,
    );
    if (updated) {
      await this.server.dbService.lifeWorldDB.upsertPlaceDiscovery({
        actorId: completed.actorId,
        worldId: place.worldId,
        placeId: id,
        discoveryKey: `activity:${completed.id ?? completed.idempotencyKey}`,
        summary: `亲自到访${place.name}`,
        provenance: {
          source: "activity",
          sourceId: String(completed.id ?? ""),
          observedAt: at,
        },
        relatedActivityId: completed.id,
        relatedMemoryIds: completed.relatedMemoryIds,
      });
    }
    return updated;
  }

  async archiveStaleCandidates(
    actorId: number,
    at = Date.now(),
  ): Promise<number> {
    const places = await this.server.dbService.lifeWorldDB.listWorldPlaces({
      actorId,
      status: "rumored",
    });
    let count = 0;
    for (const place of places) {
      if (
        place.id === undefined ||
        at - place.provenance.observedAt < CANDIDATE_ARCHIVE_MS
      )
        continue;
      if (
        await this.server.dbService.lifeWorldDB.transitionWorldPlace({
          id: place.id,
          from: "rumored",
          to: "dormant",
          transitionedAt: at,
        })
      )
        count++;
    }
    return count;
  }

  async resolveLocation(
    actorId: number,
    locationId: string,
  ): Promise<WorldLocation | null> {
    if (!locationId.startsWith("world-place-")) return null;
    const id = Number(locationId.slice("world-place-".length));
    if (!Number.isSafeInteger(id)) return null;
    const place = await this.server.dbService.lifeWorldDB.getWorldPlace(id);
    if (
      !place ||
      place.actorId !== actorId ||
      place.status === "rumored" ||
      place.status === "closed"
    )
      return null;
    const location = worldPlaceEntityToLocation(place, [place], [], {
      availableActivityTypes: unique([
        "explore",
        ...place.availableActivityTypes,
      ]),
      weatherExposure: place.weatherExposure,
      private: place.private,
    });
    return {
      ...location,
      id: locationId,
      ...(place.openHours ? { openHours: place.openHours } : {}),
      reachableLocationIds: [
        locationId,
        ...(place.anchorLocationId ? [place.anchorLocationId] : []),
      ],
    };
  }

  private async ensureExplorationScheduled(
    activity: LifeActivityEntity,
    place: WorldPlaceEntity,
  ): Promise<void> {
    if (activity.id === undefined) {
      throw new Error("Persisted exploration activity is missing its id.");
    }
    const scheduler = this.server.getActorScheduler(activity.actorId);
    const schedules = await scheduler.list(activity.plannedAt);
    const alreadyScheduled = [
      ...schedules.overdue,
      ...schedules.upcoming,
      ...schedules.recurring,
      ...schedules.focused,
    ].some((item) => item.addition.lifeActivityId === activity.id);
    if (alreadyScheduled) return;
    await scheduler.add([
      {
        type: "once",
        task: "activity",
        runAt: activity.plannedStartAt,
        summary: activity.title,
        prompt: `探索地点“${place.name}”。它目前是 ${place.status} 状态；只有活动实际完成后，才能记为亲自到访。执行前遵守地点、天气与事实来源边界。`,
        addition: { lifeActivityId: activity.id },
      },
    ]);
  }

  private async recordEvidence(
    place: WorldPlaceEntity,
    input: DiscoverPlaceInput,
    at: number,
  ) {
    await this.server.dbService.lifeWorldDB.upsertPlaceDiscovery({
      actorId: input.actorId,
      worldId: place.worldId,
      placeId: place.id!,
      discoveryKey: input.sourceId
        ? `${input.source}:${input.sourceId}`
        : `${input.source}:${place.placeKey}:${new Date(at).toISOString().slice(0, 10)}`,
      summary:
        input.sourceDescription?.trim().slice(0, 500) ||
        `发现地点：${place.name}`,
      provenance: {
        source: input.source,
        sourceId: input.sourceId,
        description: input.sourceDescription?.slice(0, 500),
        observedAt: at,
      },
      relatedMemoryIds: [],
    });
  }

  private async requireOwnedPlace(actorId: number, placeId: number) {
    const place =
      await this.server.dbService.lifeWorldDB.getWorldPlace(placeId);
    if (!place) throw new Error("World place not found.");
    if (place.actorId !== actorId)
      throw new Error("World place does not belong to this actor.");
    return place;
  }
}

function unique(values: string[]): string[] {
  return [...new Set(values.map((item) => item.trim()).filter(Boolean))];
}
