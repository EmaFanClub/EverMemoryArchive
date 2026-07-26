export type SnapshotState = "fresh" | "stale" | "unknown";
export type Surface = "home" | "map" | "room" | "chat";
export type Pose = "resting" | "observing" | "idle";

export interface PublicPlace {
  id: string;
  label: string;
  hint: string;
  x: number;
  y: number;
}

export interface SnapshotGeneration {
  authorityEpoch: number;
  privacyRevision: number;
  factSnapshotToken: string;
}

export interface SyntheticSnapshot extends SnapshotGeneration {
  schemaVersion: "s2.surface-fact-envelope.v1";
  actorId: "synthetic-actor-shiori";
  worldId: "synthetic-light-world";
  sourceEventId: string;
  asOf: string;
  state: SnapshotState;
}

export interface SyntheticFactPayload {
  generation: SnapshotGeneration;
  sourceEventId: string;
  publicPlaces: readonly PublicPlace[];
  presence: {
    title: string;
    detail: string;
    location: string;
    activity: string;
    pose: Pose;
  };
  room: {
    title: string;
    poseLabel: string;
    accessibleDescription: string;
    objects: readonly string[];
    environment: string;
  };
  chat: { text: string };
}

export interface SurfaceProjection {
  state: SnapshotState;
  generation: SnapshotGeneration | null;
  sourceEventId: string | null;
  publicPlaces: readonly PublicPlace[];
  presence: ReturnType<typeof presenceCopy>;
  room: SyntheticFactPayload["room"] | null;
  chat: ReturnType<typeof chatGrounding>;
}

export interface InvalidationNotice {
  type: "invalidation";
  eventId: string;
  emittedAt: string;
  scope: { realmRef: string; worldRef: string; actorRef: string };
  resourceKind: "surface";
  revision: number;
  factSnapshotToken: string;
  hint: "refetch_page";
}

export const PUBLIC_PLACES: readonly PublicPlace[] = Object.freeze([
  { id: "living-room", label: "客厅", hint: "共享起居区", x: 20, y: 32 },
  { id: "kitchen", label: "厨房", hint: "相连的生活空间", x: 48, y: 22 },
  { id: "balcony", label: "阳台", hint: "可查看天气线索", x: 78, y: 30 },
  { id: "street", label: "街道", hint: "粗粒度公共路径", x: 34, y: 68 },
  { id: "park", label: "公园", hint: "开放的散步地点", x: 64, y: 62 },
  { id: "cafe", label: "咖啡馆", hint: "公开营业地点", x: 84, y: 78 },
]);

export const FRESH_SNAPSHOT: SyntheticSnapshot = Object.freeze({
  schemaVersion: "s2.surface-fact-envelope.v1",
  actorId: "synthetic-actor-shiori",
  worldId: "synthetic-light-world",
  authorityEpoch: 2,
  privacyRevision: 7,
  factSnapshotToken: "synthetic-fact-token-07",
  sourceEventId: "synthetic-event-presence-07",
  asOf: "2026-07-26T08:00:00.000Z",
  state: "fresh",
});

export const FRESH_FACT_PAYLOAD: SyntheticFactPayload = Object.freeze({
  generation: {
    authorityEpoch: FRESH_SNAPSHOT.authorityEpoch,
    privacyRevision: FRESH_SNAPSHOT.privacyRevision,
    factSnapshotToken: FRESH_SNAPSHOT.factSnapshotToken,
  },
  sourceEventId: FRESH_SNAPSHOT.sourceEventId,
  publicPlaces: PUBLIC_PLACES,
  presence: {
    title: "栞在客厅读书",
    detail: "已提交 Presence 与活动事实 · 截至合成快照时间",
    location: "客厅",
    activity: "阅读",
    pose: "resting" as const,
  },
  room: {
    title: "客厅 · 已授权视图",
    poseLabel: "姿态：休息阅读",
    accessibleDescription:
      "栞穿着浅色针织衫，坐在客厅窗边阅读；可见书、杯子和绿植",
    objects: ["短篇集", "白色马克杯", "绿植"],
    environment: "“午后的光落在沙发旁。” · 来源：已授权环境事实",
  },
  chat: { text: "截至这个快照，栞在客厅读书。" },
});

export function snapshotFor(state: SnapshotState): SyntheticSnapshot {
  return { ...FRESH_SNAPSHOT, state };
}

export function presenceCopy(state: SnapshotState) {
  if (state === "fresh") return FRESH_FACT_PAYLOAD.presence;
  if (state === "stale") {
    return {
      title: "近况暂未更新",
      detail: "快照已失效；重新取得授权快照前不显示地点或动作。",
      location: null,
      activity: "状态待确认",
      pose: "idle" as Pose,
    };
  }
  return {
    title: "当前状态未知",
    detail: "没有可证明的当前位置；未知不代表隐瞒、遗忘或离开。",
    location: null,
    activity: "状态未知",
    pose: "idle" as Pose,
  };
}

export function chatGrounding(state: SnapshotState) {
  if (state === "fresh") {
    return {
      claimClass: "fact" as const,
      sourceRef: FRESH_SNAPSHOT.sourceEventId,
      text: FRESH_FACT_PAYLOAD.chat.text,
    };
  }
  return {
    claimClass: "unknown" as const,
    sourceRef: null,
    text:
      state === "stale"
        ? "当前近况需要重新确认，我先不猜她在哪里。"
        : "目前没有可证明的地点信息，我先保持未知。",
  };
}

function isSameGeneration(
  envelope: SyntheticSnapshot,
  payload: SyntheticFactPayload,
): boolean {
  const generation = payload.generation;
  return (
    envelope.state === "fresh" &&
    Number.isInteger(envelope.authorityEpoch) &&
    Number.isInteger(envelope.privacyRevision) &&
    envelope.authorityEpoch === generation.authorityEpoch &&
    envelope.privacyRevision === generation.privacyRevision &&
    envelope.factSnapshotToken === generation.factSnapshotToken &&
    envelope.sourceEventId === payload.sourceEventId
  );
}

/** Projects only an atomically matching envelope/payload generation. */
export function projectSurfaceSnapshot(
  envelope: SyntheticSnapshot,
  payload: SyntheticFactPayload,
): SurfaceProjection {
  if (!isSameGeneration(envelope, payload)) {
    const state = envelope.state === "unknown" ? "unknown" : "stale";
    return {
      state,
      generation: null,
      sourceEventId: null,
      publicPlaces: [],
      presence: presenceCopy(state),
      room: null,
      chat: chatGrounding(state),
    };
  }

  return {
    state: "fresh",
    generation: { ...payload.generation },
    sourceEventId: payload.sourceEventId,
    publicPlaces: payload.publicPlaces,
    presence: payload.presence,
    room: payload.room,
    chat: {
      claimClass: "fact",
      sourceRef: payload.sourceEventId,
      text: payload.chat.text,
    },
  };
}

export function projectionFor(state: SnapshotState): SurfaceProjection {
  return projectSurfaceSnapshot(snapshotFor(state), FRESH_FACT_PAYLOAD);
}

export function createInvalidation(): InvalidationNotice {
  return {
    type: "invalidation",
    eventId: "opaque-invalidation-08",
    emittedAt: "2026-07-26T08:01:00.000Z",
    scope: {
      realmRef: "opaque-realm",
      worldRef: "opaque-world",
      actorRef: "opaque-actor",
    },
    resourceKind: "surface",
    revision: 8,
    factSnapshotToken: "opaque-next-token",
    hint: "refetch_page",
  };
}
