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
  DEFAULT_WORLD_ID,
  createSeasonalWorldEvents,
  getDefaultLocation,
  createSeededWeather,
  createWorldTimeSnapshot,
  isDefaultLocationId,
  validateActivityConditions,
  type DefaultLocationId,
} from "../world";

const DEFAULT_TIMEZONE = "Asia/Shanghai";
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
  placeDiscoveries: import("../db").PlaceDiscoveryEntity[];
  interests: ActorInterestEntity[];
  recentActivities: LifeActivityEntity[];
  shareCandidates: ShareCandidateEntity[];
}

export class LifeService {
  constructor(private readonly server: Server) {}

  async ensureActor(
    actorId: number,
    at = Date.now(),
  ): Promise<ActorLifeStateEntity> {
    const existing =
      await this.server.dbService.lifeWorldDB.getActorLifeState(actorId);
    if (existing) return existing;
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
      placeDiscoveries,
      recentActivities,
      shareCandidates,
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

  async beginActivity(actorId: number, activityId: number, at = Date.now()) {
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
      location.reachableLocationIds.some((id) =>
        snapshot.currentLocation.reachableLocationIds.includes(id as never),
      )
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
      transitionedAt: at,
      patch: { moodBefore: snapshot.state.mood },
    });
  }

  async completeActivity(
    actorId: number,
    activityId: number,
    result: string,
    at = Date.now(),
  ) {
    const activity =
      await this.server.dbService.lifeWorldDB.getLifeActivity(activityId);
    if (!activity || activity.actorId !== actorId) return null;
    if (activity.status === "completed") return activity;
    const state = await this.ensureActor(actorId, at);
    const moodAfter = evolveMood(state.mood, activity, at);
    const completed =
      await this.server.dbService.lifeWorldDB.transitionLifeActivity({
        id: activityId,
        from: "running",
        to: "completed",
        transitionedAt: at,
        patch: { result: result.trim().slice(0, 2000), moodAfter },
      });
    if (!completed) return null;
    state.currentLocationId = completed.locationId;
    state.currentActivityId = undefined;
    state.mood = moodAfter;
    state.updatedAt = at;
    await this.server.dbService.lifeWorldDB.upsertActorLifeState(state);
    await this.advanceInterests(completed, at);
    await this.createShareCandidate(completed, at);
    await this.server.worldExpansionService?.recordVisit(completed, at);
    return completed;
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
    const stale = await this.server.dbService.lifeWorldDB.listLifeActivities({
      actorId,
      status: "running",
      plannedBefore: at - 6 * 60 * 60_000,
    });
    let recovered = 0;
    for (const activity of stale) {
      if (activity.id === undefined) continue;
      const cancelled =
        await this.server.dbService.lifeWorldDB.transitionLifeActivity({
          id: activity.id,
          from: "running",
          to: "cancelled",
          transitionedAt: at,
          patch: { result: "执行进程中断，已在唤醒时恢复为取消状态。" },
        });
      if (cancelled) recovered += 1;
    }
    return recovered;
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
    const places = value.knownPlaces.map(
      (item) =>
        `- [${item.status}/${item.provenance.source}] ${item.name}（到访 ${item.visitCount} 次）${item.description ? `：${item.description}` : ""}`,
    );
    return [
      "# 持久生活与虚拟世界（系统事实）",
      `时间：${value.time.localDateTime} ${value.state.timezone}；季节：${value.time.season}；时段：${value.time.dayPeriod}`,
      `位置：${value.currentLocation.name} (${value.currentLocation.id})；天气：${value.weather.condition}，${value.weather.temperatureC}°C`,
      `情绪：愉悦 ${round(value.state.mood.valence)}，唤醒 ${round(value.state.mood.arousal)}，社交精力 ${round(value.state.mood.socialEnergy)}，好奇 ${round(value.state.mood.curiosity)}，压力 ${round(value.state.mood.stress)}`,
      "兴趣：",
      ...(interests.length ? interests : ["- 暂无"]),
      "最近/计划活动（planned 不是已完成；web 不是亲身经历）：",
      ...(activities.length ? activities : ["- 暂无"]),
      "逐渐扩展的地点（rumored 只是听说；visited/familiar 才是亲自去过）：",
      ...(places.length ? places : ["- 暂无新地点"]),
      "待分享经历：",
      ...(shares.length ? shares : ["- 暂无"]),
      "事实边界：网络发现只能表述为“看到/读到”；计划只能表述为“打算”；仅 completed activity/world 可作为已发生的生活经历。",
    ].join("\n");
  }

  private async advanceInterests(activity: LifeActivityEntity, at: number) {
    for (const id of activity.relatedInterestIds) {
      const interest =
        await this.server.dbService.lifeWorldDB.getActorInterest(id);
      if (!interest || interest.actorId !== activity.actorId) continue;
      interest.totalEngagements += 1;
      interest.competence = clamp(interest.competence + 0.025);
      interest.curiosity = clamp(interest.curiosity - 0.03);
      interest.novelty = clamp(interest.novelty - 0.04);
      interest.fatigue = clamp(interest.fatigue + 0.12);
      interest.affinity = clamp(interest.affinity + 0.005);
      interest.lastEngagedAt = at;
      interest.status = interest.fatigue > 0.75 ? "resting" : "active";
      await this.server.dbService.lifeWorldDB.upsertActorInterest(interest);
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
