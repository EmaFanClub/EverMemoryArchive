import { randomUUID } from "node:crypto";

import type {
  ActorInterestEntity,
  ActorLifeStateEntity,
  LifeActivityEntity,
  MoodState,
  ShareCandidateEntity,
  WebDiscoveryEntity,
  WebDiscoveryReliability,
} from "../db";
import type { Server } from "../server";
import {
  DEFAULT_LOCATIONS,
  DEFAULT_WORLD_ID,
  createSeasonalWorldEvents,
  createDefaultHomeObjects,
  getWorldPlaceDetailBudget,
  getDefaultLocation,
  createSeededWeather,
  createWorldTimeSnapshot,
  isDefaultLocationId,
  validateActivityConditions,
  type DefaultLocationId,
} from "../world";

const DEFAULT_TIMEZONE = "Asia/Shanghai";
const COMPLETION_RECONCILE_LIMIT = 20;
const LEGACY_COMPLETION_SCAN_LIMIT = 100;
const LIFE_EFFECTS_VERSION = 1;

export type LifeEffectFaultPoint =
  | "state:before"
  | "state:after"
  | "interest:before"
  | "interest:after"
  | "share:before"
  | "share:after"
  | "visit:before"
  | "visit:after"
  | "memory:before"
  | "memory:after";
export type LifeEffectFaultInjector = (
  point: LifeEffectFaultPoint,
  activity: LifeActivityEntity,
) => void | Promise<void>;
const DEFAULT_MOOD: Omit<MoodState, "updatedAt"> = {
  valence: 0.2,
  arousal: 0.45,
  socialEnergy: 0.6,
  curiosity: 0.65,
  stress: 0.1,
  causes: [],
};

export interface LifeWorldSnapshot {
  state: ActorLifeStateEntity;
  time: ReturnType<typeof createWorldTimeSnapshot>;
  weather: ReturnType<typeof createSeededWeather>;
  events: ReturnType<typeof createSeasonalWorldEvents>;
  currentLocation: import("../world").WorldLocation;
  knownPlaces: import("../db").WorldPlaceEntity[];
  homeObjects: import("../db").HomeObjectEntity[];
  placeDiscoveries: import("../db").PlaceDiscoveryEntity[];
  interests: ActorInterestEntity[];
  recentActivities: LifeActivityEntity[];
  shareCandidates: ShareCandidateEntity[];
}

export class LifeService {
  constructor(
    private readonly server: Server,
    private readonly injectEffectFault?: LifeEffectFaultInjector,
  ) {}

  assertCompletionRecoveryCapabilities(): void {
    const db = this.server.dbService.lifeWorldDB;
    if (
      !db.completeLifeActivity ||
      !db.claimLifeActivityEffect ||
      !db.markLifeActivityEffectsApplied ||
      !db.applyLifeActivityState
    ) {
      throw Object.assign(
        new Error(
          "LIFE_EFFECT_RECOVERY_MIGRATION_REQUIRED: atomic completion, effect marker, and state fencing capabilities are required",
        ),
        { code: "LIFE_EFFECT_RECOVERY_MIGRATION_REQUIRED" },
      );
    }
  }

  async ensureActor(
    actorId: number,
    at = Date.now(),
  ): Promise<ActorLifeStateEntity> {
    const existing =
      await this.server.dbService.lifeWorldDB.getActorLifeState(actorId);
    if (existing) {
      await this.ensureDefaultHomeObjects(actorId, existing.worldId);
      return existing;
    }
    const state: ActorLifeStateEntity = {
      actorId,
      worldId: DEFAULT_WORLD_ID,
      timezone: DEFAULT_TIMEZONE,
      homeLocationId: "home-bedroom",
      currentLocationId: "home-bedroom",
      mood: { ...DEFAULT_MOOD, causes: [], updatedAt: at },
      recentCompletedActivityIds: [],
      updatedAt: at,
    };
    await this.server.dbService.lifeWorldDB.upsertActorLifeState(state);
    await this.ensureDefaultHomeObjects(actorId, state.worldId);
    const revision =
      await this.server.characterService?.getEffectiveBlueprint(actorId);
    const seeds =
      revision?.blueprint.lifeSeed.interests ??
      (this.server.characterService
        ? []
        : ["阅读", "绘画", "烘焙"].map((topic) => ({
            topic,
            source: "default" as const,
            affinity: 0.55,
            competence: 0.15,
            curiosity: 0.65,
            currentGoal: initialGoal(topic),
            confidence: 0.5,
          })));
    for (const seed of seeds) {
      await this.server.dbService.lifeWorldDB.upsertActorInterest({
        actorId,
        topic: seed.topic,
        affinity: seed.affinity,
        competence: seed.competence,
        curiosity: seed.curiosity,
        novelty: 0.75,
        fatigue: 0,
        status: "curious",
        currentGoal: seed.currentGoal ?? initialGoal(seed.topic),
        totalEngagements: 0,
        discoveries: [
          {
            summary: `角色蓝图兴趣种子（${seed.source}，置信 ${seed.confidence}）`,
            source: "system",
            discoveredAt: at,
          },
        ],
        relatedMemoryIds: [],
        updatedAt: at,
      });
    }
    return (await this.server.dbService.lifeWorldDB.getActorLifeState(
      actorId,
    ))!;
  }

  async getSnapshot(
    actorId: number,
    at = Date.now(),
  ): Promise<LifeWorldSnapshot> {
    const state = await this.ensureActor(actorId, at);
    const locationId = state.currentLocationId;
    const currentLocation = isDefaultLocationId(locationId)
      ? getDefaultLocation(locationId)
      : ((await this.server.worldExpansionService?.resolveLocation(
          actorId,
          locationId,
        )) ?? getDefaultLocation("home-bedroom"));
    const time = createWorldTimeSnapshot(at, state.timezone);
    const weather = createSeededWeather({
      worldId: state.worldId,
      timestamp: at,
      timezone: state.timezone,
      locationId,
    });
    const [
      interests,
      recentActivities,
      shareCandidates,
      knownPlaces,
      placeDiscoveries,
      homeObjects,
    ] = await Promise.all([
      this.server.dbService.lifeWorldDB.listActorInterests({ actorId }),
      this.server.dbService.lifeWorldDB.listLifeActivities({
        actorId,
        sort: "desc",
        limit: 10,
      }),
      this.server.dbService.lifeWorldDB.listShareCandidates({
        actorId,
        status: "pending",
        unexpiredAt: at,
        limit: 5,
      }),
      this.server.dbService.lifeWorldDB.listWorldPlaces({ actorId, limit: 20 }),
      this.server.dbService.lifeWorldDB.listPlaceDiscoveries({
        actorId,
        limit: 10,
      }),
      this.server.dbService.lifeWorldDB.listHomeObjects?.({ actorId }) ??
        Promise.resolve([]),
    ]);
    return {
      state,
      time,
      weather,
      events: createSeasonalWorldEvents({
        worldId: state.worldId,
        timestamp: at,
        timezone: state.timezone,
      }),
      currentLocation,
      interests,
      knownPlaces,
      homeObjects,
      placeDiscoveries,
      recentActivities,
      shareCandidates,
    };
  }

  /** Exact authoritative current activity; never inferred from a recent-N list. */
  async getCurrentActivity(
    actorId: number,
  ): Promise<LifeActivityEntity | null> {
    const db = this.server.dbService.lifeWorldDB;
    if (db.getCurrentLifeActivity) return db.getCurrentLifeActivity(actorId);
    const state = await db.getActorLifeState(actorId);
    if (state?.currentActivityId === undefined) return null;
    const activity = await db.getLifeActivity(state.currentActivityId);
    return activity?.actorId === actorId && activity.status === "running"
      ? activity
      : null;
  }

  /** Application read model for Web/BFF callers; core entities are not exposed. */
  async getActivityReadModel(
    actorId: number,
    activityId: number,
    at = Date.now(),
  ) {
    const activity =
      await this.server.dbService.lifeWorldDB.getLifeActivity(activityId);
    if (!activity || activity.actorId !== actorId) return null;
    return toLifeActivityReadModel(activity, at);
  }

  async listActivityReadModels(
    actorId: number,
    input: import("../db").ListLifeActivitiesRequest = {},
    at = Date.now(),
  ) {
    const activities =
      await this.server.dbService.lifeWorldDB.listLifeActivities({
        ...input,
        actorId,
      });
    return {
      schemaVersion: 1 as const,
      actorId,
      generatedAt: at,
      activities: activities.map((activity) =>
        toLifeActivityReadModel(activity, at),
      ),
    };
  }

  async planDailyActivities(
    actorId: number,
    at = Date.now(),
  ): Promise<LifeActivityEntity[]> {
    const snapshot = await this.getSnapshot(actorId, at);
    const candidates = buildCandidates(snapshot);
    const planned: LifeActivityEntity[] = [];
    for (let index = 0; index < candidates.length; index += 1) {
      const candidate = candidates[index]!;
      const location = getDefaultLocation(candidate.locationId);
      const plannedStartAt = at + (index + 1) * 75 * 60_000;
      const time = createWorldTimeSnapshot(
        plannedStartAt,
        snapshot.state.timezone,
      );
      const weather = createSeededWeather({
        worldId: snapshot.state.worldId,
        timestamp: plannedStartAt,
        timezone: snapshot.state.timezone,
        locationId: candidate.locationId,
      });
      const validation = validateActivityConditions({
        activityType: candidate.type,
        location,
        currentLocation: snapshot.currentLocation,
        time,
        weather,
      });
      if (!validation.valid) continue;
      const entity: LifeActivityEntity = {
        actorId,
        type: candidate.type,
        title: candidate.title,
        locationId: candidate.locationId,
        status: "planned",
        plannedAt: at,
        plannedStartAt,
        motivation: candidate.motivation,
        expectedOutcome: candidate.expectedOutcome,
        relatedInterestIds: candidate.interestId ? [candidate.interestId] : [],
        relatedMemoryIds: [],
        experienceSource: "activity",
        idempotencyKey: `${snapshot.time.date}:${candidate.type}:${candidate.locationId}`,
      };
      const id =
        await this.server.dbService.lifeWorldDB.upsertLifeActivity(entity);
      const stored =
        await this.server.dbService.lifeWorldDB.getLifeActivity(id);
      if (stored) planned.push(stored);
    }
    return planned;
  }

  async beginActivity(
    actorId: number,
    activityId: number,
    at = Date.now(),
    expectedGeneration?: number,
  ) {
    const activity =
      await this.server.dbService.lifeWorldDB.getLifeActivity(activityId);
    if (!activity || activity.actorId !== actorId) return null;
    const snapshot = await this.getSnapshot(actorId, at);
    const location = isDefaultLocationId(activity.locationId)
      ? getDefaultLocation(activity.locationId)
      : await this.server.worldExpansionService?.resolveLocation(
          actorId,
          activity.locationId,
        );
    if (!location) return null;
    const currentLocation =
      !isDefaultLocationId(activity.locationId) &&
      isDynamicLocationReachable(snapshot.currentLocation, location)
        ? {
            ...snapshot.currentLocation,
            reachableLocationIds: [
              ...snapshot.currentLocation.reachableLocationIds,
              location.id,
            ],
          }
        : snapshot.currentLocation;
    const validation = validateActivityConditions({
      activityType: activity.type,
      location,
      currentLocation,
      time: snapshot.time,
      weather: snapshot.weather,
    });
    if (!validation.valid) {
      return await this.server.dbService.lifeWorldDB.transitionLifeActivity({
        id: activityId,
        from: "planned",
        to: "cancelled",
        transitionedAt: at,
        patch: {
          result: validation.issues.map((item) => item.message).join("; "),
        },
      });
    }
    return await this.server.dbService.lifeWorldDB.claimLifeActivity({
      id: activityId,
      executionKey: `life-activity:${activityId}:attempt:${randomUUID()}`,
      expectedGeneration,
      transitionedAt: at,
      patch: { moodBefore: snapshot.state.mood },
    });
  }

  async completeActivity(
    actorId: number,
    activityId: number,
    result: string,
    at = Date.now(),
    executionKey?: string,
  ) {
    this.assertCompletionRecoveryCapabilities();
    const activity =
      await this.server.dbService.lifeWorldDB.getLifeActivity(activityId);
    if (!activity || activity.actorId !== actorId) return null;
    if (activity.status === "completed") {
      await this.reconcileCompletionEffects(activity, at);
      return await this.server.dbService.lifeWorldDB.getLifeActivity(
        activityId,
      );
    }
    if (activity.status !== "running" || !activity.executionKey) return null;
    const claimToken = executionKey ?? activity.executionKey;
    if (activity.executionKey !== claimToken) return null;
    const state = await this.ensureActor(actorId, at);
    const moodAfter = evolveMood(state.mood, activity, at);
    const completeLifeActivity =
      this.server.dbService.lifeWorldDB.completeLifeActivity!;
    const completed = await completeLifeActivity.call(
      this.server.dbService.lifeWorldDB,
      {
        id: activityId,
        executionKey: claimToken,
        transitionedAt: at,
        patch: { result: result.trim().slice(0, 2000), moodAfter },
      },
    );
    if (!completed) return null;
    await this.reconcileCompletionEffects(completed, at);
    return await this.server.dbService.lifeWorldDB.getLifeActivity(activityId);
  }

  async requeueActivity(
    actorId: number,
    activityId: number,
    input: {
      retryAt: number;
      progress?: string;
      blockReason?: string;
      error?: string;
      autoRetryDisabled?: boolean;
      needsAttentionAt?: number;
      executionKey?: string;
    },
    at = Date.now(),
  ): Promise<LifeActivityEntity | null> {
    const activity =
      await this.server.dbService.lifeWorldDB.getLifeActivity(activityId);
    if (
      !activity ||
      activity.actorId !== actorId ||
      activity.status !== "running" ||
      !activity.executionKey ||
      (input.executionKey !== undefined &&
        input.executionKey !== activity.executionKey)
    )
      return null;
    const requeue = this.server.dbService.lifeWorldDB.requeueLifeActivity;
    if (!requeue) return null;
    return await requeue.call(this.server.dbService.lifeWorldDB, {
      id: activityId,
      executionKey: input.executionKey ?? activity.executionKey,
      retryAt: input.retryAt,
      transitionedAt: at,
      progress: input.progress?.trim().slice(0, 2000),
      blockReason: input.blockReason?.trim().slice(0, 500),
      error: input.error?.trim().slice(0, 2000),
      autoRetryDisabled: input.autoRetryDisabled,
      needsAttentionAt: input.needsAttentionAt,
    });
  }

  async reconcileActorLifeActivities(
    actorId: number,
    at = Date.now(),
  ): Promise<{ requeued: number; effectsReconciled: number }> {
    const db = this.server.dbService.lifeWorldDB;
    const [running, completed] = await Promise.all([
      db.listLifeActivities({
        actorId,
        status: "running",
        sort: "asc",
        limit: COMPLETION_RECONCILE_LIMIT,
      }),
      db.listLifeActivitiesNeedingEffects
        ? db.listLifeActivitiesNeedingEffects(
            actorId,
            COMPLETION_RECONCILE_LIMIT,
          )
        : this.listLegacyLifeActivitiesNeedingEffects(actorId),
    ]);
    // Old adapters may ignore effectsApplied; retaining the local filter keeps
    // the page bounded and prevents already-complete rows from consuming work.
    const activities = [
      ...running,
      ...completed.filter((item) => item.effectsAppliedAt === undefined),
    ];
    let requeued = 0;
    let effectsReconciled = 0;
    for (const activity of activities) {
      if (activity.id === undefined) continue;
      const leaseExpired =
        activity.leaseExpiresAt !== undefined && activity.leaseExpiresAt <= at;
      const legacyRunStale =
        activity.executionKey === undefined &&
        activity.leaseExpiresAt === undefined &&
        activity.startedAt !== undefined &&
        activity.startedAt <= at - 6 * 60 * 60_000;
      if (activity.status === "running" && (leaseExpired || legacyRunStale)) {
        const recovered =
          await this.server.dbService.lifeWorldDB.requeueLifeActivity?.({
            id: activity.id,
            ...(activity.executionKey !== undefined
              ? { executionKey: activity.executionKey }
              : {}),
            retryAt: at,
            transitionedAt: at,
            blockReason: "execution_lease_expired",
          });
        if (recovered) requeued += 1;
      } else if (activity.status === "completed") {
        await this.reconcileCompletionEffects(activity, at);
        effectsReconciled += 1;
      }
    }
    return { requeued, effectsReconciled };
  }

  private async listLegacyLifeActivitiesNeedingEffects(
    actorId: number,
  ): Promise<LifeActivityEntity[]> {
    const db = this.server.dbService.lifeWorldDB;
    const found: LifeActivityEntity[] = [];
    let completedAfter: { completedAt: number; id: number } | undefined;
    let scanned = 0;
    // Legacy adapters may ignore effectsApplied, but must honor the stable
    // completedAt/id cursor. The compatibility scan examines at most 100 rows,
    // so already-applied rows cannot hide the 21st through 100th completion and
    // a broken adapter cannot cause an unbounded recovery loop.
    while (
      found.length < COMPLETION_RECONCILE_LIMIT &&
      scanned < LEGACY_COMPLETION_SCAN_LIMIT
    ) {
      const page = await db.listLifeActivities({
        actorId,
        status: "completed",
        sort: "asc",
        limit: COMPLETION_RECONCILE_LIMIT,
        ...(completedAfter ? { completedAfter } : {}),
      });
      if (page.length === 0) break;
      scanned += page.length;
      for (const activity of page) {
        if (activity.effectsAppliedAt === undefined) found.push(activity);
        if (found.length === COMPLETION_RECONCILE_LIMIT) break;
      }
      const last = page.at(-1)!;
      const next = { completedAt: last.completedAt ?? 0, id: last.id ?? 0 };
      if (
        completedAfter &&
        next.completedAt === completedAfter.completedAt &&
        next.id === completedAfter.id
      )
        break;
      completedAfter = next;
      if (page.length < COMPLETION_RECONCILE_LIMIT) break;
    }
    return found;
  }

  async recordWebDiscovery(input: {
    actorId: number;
    sourceUrl: string;
    title: string;
    excerpt: string;
    actorReflection: string;
    reliability?: WebDiscoveryReliability;
    relatedInterestIds?: number[];
    fetchedAt?: number;
  }): Promise<number> {
    const fetchedAt = input.fetchedAt ?? Date.now();
    const entity: WebDiscoveryEntity = {
      actorId: input.actorId,
      sourceUrl: input.sourceUrl,
      title: input.title,
      fetchedAt,
      excerpt: input.excerpt.slice(0, 2000),
      reliability: input.reliability ?? "unknown",
      actorReflection: input.actorReflection.slice(0, 1000),
      relatedInterestIds: input.relatedInterestIds ?? [],
      expiresAt: fetchedAt + 30 * 24 * 60 * 60_000,
    };
    return await this.server.dbService.lifeWorldDB.upsertWebDiscovery(entity);
  }

  async recordConversationCuriosity(
    actorId: number,
    topic: string,
    at = Date.now(),
  ): Promise<ActorInterestEntity> {
    const normalized = topic.trim().slice(0, 120);
    if (!normalized) throw new Error("Interest topic cannot be empty.");
    const interests =
      await this.server.dbService.lifeWorldDB.listActorInterests({ actorId });
    const existing = interests.find(
      (item) =>
        item.topic.toLocaleLowerCase() === normalized.toLocaleLowerCase(),
    );
    const interest: ActorInterestEntity = existing ?? {
      actorId,
      topic: normalized,
      affinity: 0.2,
      competence: 0,
      curiosity: 0.35,
      novelty: 0.9,
      fatigue: 0,
      status: "curious",
      currentGoal: `再接触几次 ${normalized}，确认是否真的感兴趣`,
      totalEngagements: 0,
      discoveries: [],
      relatedMemoryIds: [],
    };
    // Conversation mentions may raise curiosity but never competence or stable affinity.
    interest.curiosity = clamp(interest.curiosity + 0.08);
    interest.updatedAt = at;
    const id =
      await this.server.dbService.lifeWorldDB.upsertActorInterest(interest);
    return (await this.server.dbService.lifeWorldDB.getActorInterest(id))!;
  }

  async cancelRunningActivity(
    actorId: number,
    activityId: number,
    reason: string,
    at = Date.now(),
  ): Promise<LifeActivityEntity | null> {
    const activity =
      await this.server.dbService.lifeWorldDB.getLifeActivity(activityId);
    if (!activity || activity.actorId !== actorId) return null;
    return await this.server.dbService.lifeWorldDB.transitionLifeActivity({
      id: activityId,
      from: "running",
      to: "cancelled",
      transitionedAt: at,
      patch: { result: reason.trim().slice(0, 2000) },
    });
  }

  async recoverStaleActivities(
    actorId: number,
    at = Date.now(),
  ): Promise<number> {
    return (await this.reconcileActorLifeActivities(actorId, at)).requeued;
  }

  async decayForSleep(actorId: number, at = Date.now()): Promise<void> {
    const [state, interests] = await Promise.all([
      this.ensureActor(actorId, at),
      this.server.dbService.lifeWorldDB.listActorInterests({ actorId }),
    ]);
    state.mood = {
      ...state.mood,
      arousal: clamp(state.mood.arousal - 0.15),
      socialEnergy: clamp(state.mood.socialEnergy + 0.08),
      stress: clamp(state.mood.stress - 0.08),
      updatedAt: at,
      causes: state.mood.causes.slice(-3),
    };
    await this.server.dbService.lifeWorldDB.upsertActorLifeState(state);
    for (const interest of interests) {
      interest.fatigue = clamp(interest.fatigue - 0.18);
      if (interest.status === "resting" && interest.fatigue < 0.5)
        interest.status = "active";
      await this.server.dbService.lifeWorldDB.upsertActorInterest(interest);
    }
  }

  async formatPromptContext(actorId: number, at = Date.now()): Promise<string> {
    const value = await this.getSnapshot(actorId, at);
    const activities = value.recentActivities.map(
      (item) =>
        `- [${item.status}/${item.experienceSource}] ${item.title} @ ${item.locationId}${item.result ? `：${item.result}` : ""}`,
    );
    const interests = value.interests.map(
      (item) =>
        `- ${item.topic}（${item.status}，好奇 ${round(item.curiosity)}，能力 ${round(item.competence)}，疲劳 ${round(item.fatigue)}）目标：${item.currentGoal ?? "暂无"}`,
    );
    const shares = value.shareCandidates.map(
      (item) => `- ${item.experienceId}（显著度 ${round(item.salience)}）`,
    );
    const homeObjects = value.homeObjects
      .filter((item) => item.locationId === value.currentLocation.id)
      .map((item) => {
        const contents =
          item.interaction.contentsKnowledge === "observed"
            ? `，已看到里面有：${item.interaction.observedContents?.join("、") || "空着"}`
            : item.container
              ? "，里面有什么还没有查看"
              : "";
        return `- ${item.name}：${item.description}${contents}`;
      });
    const places = value.knownPlaces.map((item) => {
      const visited = item.visitCount > 0;
      const prefix = visited
        ? `去过 ${item.visitCount} 次`
        : "只是听说或查到，尚未去过";
      const details = (item.details ?? [])
        .filter((detail) =>
          visited
            ? detail.knowledge !== "unknown"
            : detail.knowledge === "reported",
        )
        .slice(0, getWorldPlaceDetailBudget(item.detailLevel ?? "outline"))
        .flatMap((detail) =>
          detail.value ? [`${detail.key}：${detail.value}`] : [],
        );
      return `- ${item.name}（${prefix}）${details.length ? `；${details.join("；")}` : ""}`;
    });
    return [
      "# 此刻的生活情况（已记录事实）",
      `时间：${value.time.localDateTime} ${value.state.timezone}；季节：${value.time.season}；时段：${value.time.dayPeriod}`,
      `位置：${value.currentLocation.name} (${value.currentLocation.id})；天气：${value.weather.condition}，${value.weather.temperatureC}°C`,
      `情绪：愉悦 ${round(value.state.mood.valence)}，唤醒 ${round(value.state.mood.arousal)}，社交精力 ${round(value.state.mood.socialEnergy)}，好奇 ${round(value.state.mood.curiosity)}，压力 ${round(value.state.mood.stress)}`,
      "身边可用的家具与物件：",
      ...(homeObjects.length ? homeObjects : ["- 当前没有已记录的物件细节"]),
      "兴趣：",
      ...(interests.length ? interests : ["- 暂无"]),
      "最近/计划活动（planned 不是已完成；web 不是亲身经历）：",
      ...(activities.length ? activities : ["- 暂无"]),
      "家外的地点（未到访处只能说听说或查到）：",
      ...(places.length ? places : ["- 暂无新地点"]),
      "待分享经历：",
      ...(shares.length ? shares : ["- 暂无"]),
      "事实边界：网络发现只能表述为“看到/读到”；计划只能表述为“打算”；仅 completed activity/world 可作为已发生的生活经历。",
    ].join("\n");
  }

  private async ensureDefaultHomeObjects(
    actorId: number,
    worldId: string,
  ): Promise<void> {
    const db = this.server.dbService.lifeWorldDB;
    if (!db.upsertHomeObject || !db.listHomeObjects) return;
    const existingKeys = new Set(
      (await db.listHomeObjects({ actorId }))
        .filter((item) => item.worldId === worldId)
        .map((item) => item.objectKey),
    );
    for (const object of createDefaultHomeObjects(actorId, worldId)) {
      if (!existingKeys.has(object.objectKey))
        await db.upsertHomeObject(object);
    }
  }

  private async reconcileCompletionEffects(
    activity: LifeActivityEntity,
    at: number,
  ): Promise<void> {
    if (activity.id === undefined || activity.status !== "completed") return;
    const db = this.server.dbService.lifeWorldDB;
    this.assertCompletionRecoveryCapabilities();
    const claimLifeActivityEffect = db.claimLifeActivityEffect!;
    const markLifeActivityEffectsApplied = db.markLifeActivityEffectsApplied!;
    const applyLifeActivityState = db.applyLifeActivityState!;
    const run = async (
      effect: "state" | "interest" | "share" | "visit" | "memory",
      marker: keyof NonNullable<LifeActivityEntity["effects"]>,
      sideEffect: () => Promise<unknown>,
    ) => {
      const latest = await db.getLifeActivity(activity.id!);
      if (latest?.effects?.[marker] !== undefined) return;
      await this.injectEffectFault?.(`${effect}:before`, activity);
      await sideEffect();
      await this.injectEffectFault?.(`${effect}:after`, activity);
      await claimLifeActivityEffect.call(db, activity.id!, marker, at);
    };

    const latest = await db.getLifeActivity(activity.id);
    if (latest?.effects?.stateAppliedAt === undefined) {
      await this.injectEffectFault?.("state:before", activity);
      const stateApplied = await applyLifeActivityState.call(
        db,
        {
          ...activity,
          effectsVersion: activity.effectsVersion ?? LIFE_EFFECTS_VERSION,
        },
        at,
      );
      if (stateApplied) {
        await this.injectEffectFault?.("state:after", activity);
        await claimLifeActivityEffect.call(
          db,
          activity.id,
          "stateAppliedAt",
          at,
        );
      }
    }
    await run("interest", "interestAppliedAt", () =>
      this.advanceInterests(activity, at),
    );
    await run("share", "shareAppliedAt", () =>
      this.createShareCandidate(activity, at),
    );
    await run("visit", "visitAppliedAt", async () => {
      await this.server.worldExpansionService?.recordVisit(activity, at);
    });
    await run("memory", "memoryAppliedAt", () =>
      this.server.memoryManager.upsertLifeActivityMemory(activity, at),
    );

    const refreshed = await db.getLifeActivity(activity.id);
    const effects = refreshed?.effects;
    if (
      effects?.stateAppliedAt &&
      effects.interestAppliedAt &&
      effects.shareAppliedAt &&
      effects.visitAppliedAt &&
      effects.memoryAppliedAt
    ) {
      await markLifeActivityEffectsApplied.call(db, activity.id, at);
    }
  }

  private async advanceInterests(activity: LifeActivityEntity, at: number) {
    if (activity.id === undefined) return;
    for (const id of activity.relatedInterestIds) {
      const interest =
        await this.server.dbService.lifeWorldDB.getActorInterest(id);
      if (!interest || interest.actorId !== activity.actorId) continue;
      if (this.server.dbService.lifeWorldDB.applyLifeActivityToInterest) {
        await this.server.dbService.lifeWorldDB.applyLifeActivityToInterest(
          id,
          activity.id,
          at,
        );
      } else if (!(interest.appliedActivityIds ?? []).includes(activity.id)) {
        interest.appliedActivityIds = [
          ...(interest.appliedActivityIds ?? []),
          activity.id,
        ];
        interest.totalEngagements += 1;
        interest.competence = clamp(interest.competence + 0.025);
        interest.curiosity = clamp(interest.curiosity - 0.03);
        interest.novelty = clamp(interest.novelty - 0.04);
        interest.fatigue = clamp(interest.fatigue + 0.12);
        interest.affinity = clamp(interest.affinity + 0.005);
        await this.server.dbService.lifeWorldDB.upsertActorInterest(interest);
      }
    }
  }

  private async createShareCandidate(activity: LifeActivityEntity, at: number) {
    if (
      activity.id === undefined ||
      activity.type === "rest" ||
      activity.type === "clean"
    )
      return;
    const candidate: ShareCandidateEntity = {
      actorId: activity.actorId,
      experienceId: `activity:${activity.id}`,
      salience: activity.relatedInterestIds.length ? 0.7 : 0.45,
      emotionalIntensity: Math.min(
        1,
        Math.abs(
          (activity.moodAfter?.valence ?? 0) -
            (activity.moodBefore?.valence ?? 0),
        ),
      ),
      userRelevance: 0.4,
      novelty: 0.65,
      urgency: 0.2,
      expiresAt: at + 3 * 24 * 60 * 60_000,
      status: "pending",
    };
    await this.server.dbService.lifeWorldDB.upsertShareCandidate(candidate);
  }
}

function buildCandidates(snapshot: LifeWorldSnapshot) {
  const active = [...snapshot.interests]
    .sort((a, b) => b.curiosity - a.curiosity)
    .filter((item) => item.fatigue < 0.75)
    .slice(0, 3);
  const interestCandidates = active.map((interest, index) => ({
    type:
      interest.topic === "烘焙"
        ? "bake"
        : interest.topic === "绘画"
          ? "draw"
          : "read",
    title: `${interest.topic}时间`,
    locationId: (interest.topic === "烘焙"
      ? "home-kitchen"
      : index === 0
        ? "home-living-room"
        : "nearby-library") as DefaultLocationId,
    motivation: `推进兴趣目标：${interest.currentGoal ?? interest.topic}`,
    expectedOutcome: "形成一个可验证的小进展或新发现",
    interestId: interest.id,
  }));
  return [
    ...interestCandidates,
    {
      type: "walk",
      title: "在附近散步",
      locationId: "nearby-park" as DefaultLocationId,
      motivation: "转换环境并维持生活节奏",
      expectedOutcome: "观察一个具体的环境变化",
      interestId: undefined,
    },
    {
      type: "garden",
      title: "照料阳台植物",
      locationId: "home-balcony" as DefaultLocationId,
      motivation: "维持稳定习惯",
      expectedOutcome: "检查并记录植物状态",
      interestId: undefined,
    },
    {
      type: "clean",
      title: "整理生活空间",
      locationId: "home-kitchen" as DefaultLocationId,
      motivation: "让生活环境保持可持续",
      expectedOutcome: "完成一个小范围整理",
      interestId: undefined,
    },
  ].slice(0, 6);
}

function isDynamicLocationReachable(
  current: import("../world").WorldLocation,
  target: import("../world").WorldLocation,
): boolean {
  if (target.reachableLocationIds.includes(current.id)) return true;
  if (!isDefaultLocationId(current.id)) {
    return target.reachableLocationIds.some((id) =>
      current.reachableLocationIds.includes(id),
    );
  }

  const reachable = new Set<string>([current.id]);
  const queue: string[] = [current.id];
  while (queue.length > 0) {
    const locationId = queue.shift()!;
    if (!isDefaultLocationId(locationId)) continue;
    const location = DEFAULT_LOCATIONS.find((item) => item.id === locationId);
    if (!location) continue;
    for (const nextId of location.reachableLocationIds) {
      if (reachable.has(nextId)) continue;
      reachable.add(nextId);
      queue.push(nextId);
    }
  }
  return target.reachableLocationIds.some((id) => reachable.has(id));
}

function initialGoal(topic: string) {
  if (topic === "阅读") return "读完一篇短文并留下一个观点";
  if (topic === "绘画") return "完成一次十分钟观察练习";
  return "尝试一道简单点心并记录结果";
}

function evolveMood(
  before: MoodState,
  activity: LifeActivityEntity,
  at: number,
): MoodState {
  return {
    valence: clamp(before.valence + 0.08, -1, 1),
    arousal: clamp(before.arousal + (activity.type === "walk" ? 0.08 : -0.02)),
    socialEnergy: clamp(before.socialEnergy - 0.03),
    curiosity: clamp(
      before.curiosity + (activity.relatedInterestIds.length ? 0.04 : 0.01),
    ),
    stress: clamp(before.stress - 0.04),
    updatedAt: at,
    causes: [
      ...before.causes.slice(-4),
      {
        source: "activity",
        description: activity.title,
        occurredAt: at,
        weight: 0.4,
      },
    ],
  };
}
function clamp(value: number, min = 0, max = 1) {
  return Math.max(min, Math.min(max, value));
}
function round(value: number) {
  return Math.round(value * 100) / 100;
}

export function toLifeActivityReadModel(
  activity: LifeActivityEntity,
  generatedAt = Date.now(),
) {
  const effects = activity.effects ?? {};
  const effectNames = [
    "stateAppliedAt",
    "interestAppliedAt",
    "visitAppliedAt",
    "shareAppliedAt",
    "memoryAppliedAt",
  ] as const;
  const appliedEffects = effectNames.filter(
    (name) => effects[name] !== undefined,
  );
  const needsAttention =
    activity.autoRetryDisabled === true ||
    activity.needsAttentionAt !== undefined;
  return {
    schemaVersion: 1 as const,
    generatedAt,
    id: activity.id!,
    actorId: activity.actorId,
    revision: activity.updatedAt ?? activity.plannedAt,
    title: activity.title,
    type: activity.type,
    locationId: activity.locationId,
    business: {
      status: activity.status,
      progress: activity.progress,
      result: activity.result,
      plannedStartAt: activity.plannedStartAt,
      startedAt: activity.startedAt,
      completedAt: activity.completedAt,
    },
    execution: {
      generation: activity.activityGeneration ?? 1,
      currentAttemptToken:
        activity.currentAttemptToken ?? activity.executionKey,
      attemptCount: activity.attemptCount ?? 0,
      attempts: activity.attempts ?? [],
      nextAttemptAt: activity.nextAttemptAt,
      retryState: needsAttention
        ? ("needs_attention" as const)
        : activity.nextAttemptAt !== undefined
          ? ("retry_scheduled" as const)
          : ("none" as const),
      lastBlockReason: activity.lastBlockReason,
      lastError: activity.lastError,
    },
    projection: activity.projection ?? {
      generation: activity.activityGeneration ?? 1,
      naturalKey: `life-activity:${activity.id}:generation:${activity.activityGeneration ?? 1}`,
      status:
        activity.status === "completed" || activity.status === "cancelled"
          ? ("terminal" as const)
          : ("pending" as const),
      observedAt: activity.updatedAt ?? activity.plannedAt,
    },
    effects: {
      status:
        activity.effectsAppliedAt !== undefined
          ? ("applied" as const)
          : activity.status === "completed"
            ? ("pending" as const)
            : ("not_applicable" as const),
      applied: appliedEffects,
      total: effectNames.length,
      effectsAppliedAt: activity.effectsAppliedAt,
    },
  };
}
