import type {
  ActorInterestStatus,
  ActorLifeStateEntity,
  LifeActivityStatus,
  ShareCandidateEntity,
  ShareCandidateStatus,
} from "../db";
import type { Server } from "../server";
import { isDefaultLocationId } from "../world";

export interface UpdateLifeStateInput {
  timezone?: string;
  homeLocationId?: string;
  currentLocationId?: string;
}

export interface ListLifeActivitiesInput {
  status?: LifeActivityStatus | LifeActivityStatus[];
  plannedBefore?: number;
  plannedAfter?: number;
  limit?: number;
  sort?: "asc" | "desc";
}

export interface ListActorInterestsInput {
  status?: ActorInterestStatus | ActorInterestStatus[];
}

export interface ListWebDiscoveriesInput {
  relatedInterestId?: number;
  fetchedAfter?: number;
  limit?: number;
}

export interface ListShareCandidatesInput {
  status?: ShareCandidateStatus | ShareCandidateStatus[];
  unexpiredAt?: number;
  limit?: number;
}

/** Core API for reading and updating an actor's persistent life state. */
export class LifeController {
  constructor(private readonly server: Server) {}

  async getSnapshot(actorId: number, at = Date.now()) {
    return await this.server.lifeService.getSnapshot(actorId, at);
  }

  async updateState(
    actorId: number,
    input: UpdateLifeStateInput,
    at = Date.now(),
  ): Promise<ActorLifeStateEntity> {
    if (input.timezone !== undefined) validateIanaTimezone(input.timezone);
    if (input.homeLocationId !== undefined) {
      validateDefaultLocation(input.homeLocationId, "homeLocationId");
    }
    if (
      input.currentLocationId !== undefined &&
      !isDefaultLocationId(input.currentLocationId)
    ) {
      const dynamic = await this.server.worldExpansionService.resolveLocation(
        actorId,
        input.currentLocationId,
      );
      if (!dynamic) {
        throw new RangeError(
          `Invalid currentLocationId: ${input.currentLocationId}`,
        );
      }
    }

    const state = await this.server.lifeService.ensureActor(actorId, at);
    const updated: ActorLifeStateEntity = {
      ...state,
      ...(input.timezone !== undefined ? { timezone: input.timezone } : {}),
      ...(input.homeLocationId !== undefined
        ? { homeLocationId: input.homeLocationId }
        : {}),
      ...(input.currentLocationId !== undefined
        ? { currentLocationId: input.currentLocationId }
        : {}),
      updatedAt: at,
    };
    await this.server.dbService.lifeWorldDB.upsertActorLifeState(updated);
    return updated;
  }

  /** Lists the finite home layout and all persisted actor-owned furniture in one call. */
  async listHome(actorId: number) {
    const state = await this.server.lifeService.ensureActor(actorId);
    const objects =
      (await this.server.dbService.lifeWorldDB.listHomeObjects?.({
        actorId,
        worldId: state.worldId,
      })) ?? [];
    const rooms = (await import("../world")).DEFAULT_LOCATIONS.filter(
      (location) => location.id.startsWith("home-"),
    ).map((location) => ({
      id: location.id,
      name: location.name,
      description: location.description,
      current: state.currentLocationId === location.id,
      objects: objects.filter((object) => object.locationId === location.id),
    }));
    return {
      worldId: state.worldId,
      currentLocationId: state.currentLocationId,
      rooms,
    };
  }

  /** Atomically persists movement, limited to the actor's own finite home. */
  async moveHome(actorId: number, locationId: string, at = Date.now()) {
    if (!locationId.startsWith("home-") || !isDefaultLocationId(locationId)) {
      throw new RangeError(`Invalid home locationId: ${locationId}`);
    }
    const state = await this.server.lifeService.ensureActor(actorId, at);
    const move = this.server.dbService.lifeWorldDB.moveActorHomeLocation;
    if (!move) throw new Error("Home navigation persistence is unavailable.");
    const updated = await move.call(this.server.dbService.lifeWorldDB, {
      actorId,
      worldId: state.worldId,
      locationId,
      movedAt: at,
    });
    if (!updated)
      throw new Error("Actor home state changed or is unavailable.");
    return updated;
  }

  /** Inspects only furniture at the actor's persisted current location. */
  async inspectHomeObject(
    actorId: number,
    objectKey: string,
    open = false,
    at = Date.now(),
  ) {
    const state = await this.server.lifeService.ensureActor(actorId, at);
    if (!state.currentLocationId.startsWith("home-")) {
      throw new Error("The actor is not currently at home.");
    }
    const observe = this.server.dbService.lifeWorldDB.observeHomeObject;
    if (!observe) throw new Error("Home object persistence is unavailable.");
    const object = await observe.call(this.server.dbService.lifeWorldDB, {
      actorId,
      worldId: state.worldId,
      locationId: state.currentLocationId,
      objectKey,
      observedAt: at,
      ...(state.locationFenceAt !== undefined
        ? { expectedLocationFenceAt: state.locationFenceAt }
        : {}),
      ...(state.locationFenceOrder !== undefined
        ? { expectedLocationFenceOrder: state.locationFenceOrder }
        : {}),
      ...(open ? { open: true } : {}),
    });
    if (!object)
      throw new Error(
        "Furniture is not in the actor's current room or cannot be opened.",
      );
    return object;
  }

  async listActivities(actorId: number, input: ListLifeActivitiesInput = {}) {
    return await this.server.lifeService.listActivityReadModels(actorId, input);
  }

  async getActivity(actorId: number, activityId: number) {
    return await this.server.lifeService.getActivityReadModel(
      actorId,
      activityId,
    );
  }

  async getCurrentActivity(actorId: number) {
    const activity = await this.server.lifeService.getCurrentActivity(actorId);
    return activity?.id === undefined
      ? null
      : this.server.lifeService.getActivityReadModel(actorId, activity.id);
  }

  async listInterests(actorId: number, input: ListActorInterestsInput = {}) {
    return await this.server.dbService.lifeWorldDB.listActorInterests({
      ...input,
      actorId,
    });
  }

  async listDiscoveries(actorId: number, input: ListWebDiscoveriesInput = {}) {
    return await this.server.dbService.lifeWorldDB.listWebDiscoveries({
      ...input,
      actorId,
    });
  }

  async listShareCandidates(
    actorId: number,
    input: ListShareCandidatesInput = {},
  ) {
    return await this.server.dbService.lifeWorldDB.listShareCandidates({
      ...input,
      actorId,
    });
  }

  async recordConversationCuriosity(
    actorId: number,
    topic: string,
    at = Date.now(),
  ) {
    return await this.server.lifeService.recordConversationCuriosity(
      actorId,
      topic,
      at,
    );
  }

  async listWorldPlaces(actorId: number) {
    return await this.server.dbService.lifeWorldDB.listWorldPlaces({ actorId });
  }

  async listPlaceDiscoveries(actorId: number, placeId?: number) {
    return await this.server.dbService.lifeWorldDB.listPlaceDiscoveries({
      actorId,
      placeId,
    });
  }

  async proposePlace(
    actorId: number,
    input: Omit<import("../world").DiscoverPlaceInput, "actorId" | "source"> & {
      source?: "conversation" | "web" | "world" | "system";
    },
  ) {
    return await this.server.worldExpansionService.discoverPlace({
      ...input,
      actorId,
      source: input.source ?? "conversation",
    });
  }

  async locatePlace(actorId: number, placeId: number, at = Date.now()) {
    return await this.server.worldExpansionService.locatePlace(
      actorId,
      placeId,
      at,
    );
  }

  async planPlaceExploration(
    actorId: number,
    placeId: number,
    at = Date.now(),
  ) {
    return await this.server.worldExpansionService.planExploration(
      actorId,
      placeId,
      at,
    );
  }

  async transitionShareCandidate(
    actorId: number,
    candidateId: number,
    status: "shared" | "dismissed",
    at = Date.now(),
  ): Promise<ShareCandidateEntity> {
    const candidate =
      await this.server.dbService.lifeWorldDB.getShareCandidate(candidateId);
    if (!candidate) throw new Error("Share candidate not found.");
    if (candidate.actorId !== actorId) {
      throw new Error("Share candidate does not belong to this actor.");
    }
    if (candidate.status !== "pending") {
      throw new Error("Share candidate is not pending.");
    }
    const transitioned =
      await this.server.dbService.lifeWorldDB.transitionShareCandidate(
        candidateId,
        "pending",
        status,
        at,
      );
    if (!transitioned || transitioned.actorId !== actorId) {
      throw new Error("Share candidate is no longer pending.");
    }
    return transitioned;
  }
}

function validateIanaTimezone(timezone: string): void {
  if (!timezone || timezone.trim() !== timezone) {
    throw new RangeError(`Invalid IANA timezone: ${timezone}`);
  }
  try {
    new Intl.DateTimeFormat("en", { timeZone: timezone }).format(0);
  } catch {
    throw new RangeError(`Invalid IANA timezone: ${timezone}`);
  }
}

function validateDefaultLocation(value: string, field: string): void {
  if (!isDefaultLocationId(value)) {
    throw new RangeError(`Invalid ${field}: ${value}`);
  }
}
