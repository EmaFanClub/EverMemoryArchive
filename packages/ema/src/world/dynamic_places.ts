import type {
  WorldPlaceConnectionEntity,
  WorldPlaceEntity,
  WorldPlaceStatus,
  WorldPlaceDetailLevel,
  WorldPlaceImportance,
} from "../db";
import type { WorldLocation } from "./base";
import { createWorldTimeSnapshot } from "./time";

const DAY_MS = 86_400_000;
const TRAVERSABLE_CONNECTION_STATUSES = new Set(["known", "traversed"]);

export interface DynamicPlaceDefaults {
  readonly availableActivityTypes?: readonly string[];
  readonly weatherExposure?: WorldLocation["weatherExposure"];
  readonly private?: boolean;
}

const IMPORTANCE_SCORE: Record<WorldPlaceImportance, number> = {
  ordinary: 0,
  notable: 1,
  significant: 2,
  landmark: 3,
};
const DETAIL_LEVELS = ["outline", "basic", "rich", "deep"] as const;

/** Pure, deterministic detail budget: importance and completed visits only. */
export function resolveWorldPlaceDetailLevel(
  place: Pick<WorldPlaceEntity, "importance" | "visitCount">,
): WorldPlaceDetailLevel {
  const visits = Math.max(0, Math.floor(place.visitCount ?? 0));
  const visitScore = visits >= 6 ? 3 : visits >= 3 ? 2 : visits >= 1 ? 1 : 0;
  return DETAIL_LEVELS[
    Math.min(
      3,
      Math.max(IMPORTANCE_SCORE[place.importance ?? "ordinary"], visitScore),
    )
  ]!;
}

export function getWorldPlaceDetailBudget(
  level: WorldPlaceDetailLevel,
): number {
  return ({ outline: 1, basic: 2, rich: 4, deep: 6 } as const)[level];
}

/** Safe read defaults for records written before layered place detail existed. */
export function normalizeWorldPlaceDetails(
  place: WorldPlaceEntity,
): WorldPlaceEntity {
  return {
    ...place,
    importance: place.importance ?? "ordinary",
    detailLevel: resolveWorldPlaceDetailLevel(place),
    details: (place.details ?? []).map((detail) => ({ ...detail })),
  };
}

/** Stable location ID used when a persisted place enters the world graph. */
export function getWorldPlaceLocationId(
  place: Pick<WorldPlaceEntity, "id" | "placeKey">,
): string {
  if (place.id !== undefined) return `world-place-${place.id}`;
  const key = normalizeWorldPlaceKey(place.placeKey);
  if (!key) throw new RangeError("A world place needs an id or placeKey");
  return `world-place-${key}`;
}

/**
 * Normalizes model-authored identity text for persistence and comparison.
 * Unicode variants, case, punctuation and repeated whitespace do not create
 * duplicate place keys.
 */
export function normalizeWorldPlaceKey(value: string): string {
  return value
    .normalize("NFKC")
    .toLocaleLowerCase("und")
    .replace(/[\p{P}\p{S}]+/gu, " ")
    .trim()
    .replace(/\s+/gu, "-");
}

/** Actor/world scope belongs in the key when deduplicating outside the DB. */
export function createWorldPlaceDedupKey(
  place: Pick<WorldPlaceEntity, "actorId" | "worldId" | "placeKey">,
): string {
  const world = normalizeWorldPlaceKey(place.worldId);
  const key = normalizeWorldPlaceKey(place.placeKey);
  if (!world || !key)
    throw new RangeError("World and place keys cannot be empty");
  return `${place.actorId}:${world}:${key}`;
}

/** Keeps the first occurrence of each actor/world-local normalized key. */
export function deduplicateWorldPlaces<
  T extends Pick<WorldPlaceEntity, "actorId" | "worldId" | "placeKey">,
>(places: readonly T[]): T[] {
  const seen = new Set<string>();
  return places.filter((place) => {
    const key = createWorldPlaceDedupKey(place);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Returns navigable place IDs, including the starting place. */
export function getReachableWorldPlaceIds(
  startPlaceId: number,
  places: readonly WorldPlaceEntity[],
  connections: readonly WorldPlaceConnectionEntity[],
): number[] {
  const start = places.find((place) => place.id === startPlaceId);
  if (!start) return [];
  const allowed = new Set(
    places
      .filter(
        (place) =>
          place.actorId === start.actorId &&
          place.worldId === start.worldId &&
          place.status !== "closed",
      )
      .flatMap((place) => (place.id === undefined ? [] : [place.id])),
  );
  const reachable = new Set([startPlaceId]);
  const queue = [startPlaceId];
  while (queue.length > 0) {
    const current = queue.shift()!;
    for (const connection of connections) {
      if (
        connection.actorId !== start.actorId ||
        connection.worldId !== start.worldId ||
        !TRAVERSABLE_CONNECTION_STATUSES.has(connection.status) ||
        connection.fromPlaceId !== current ||
        !allowed.has(connection.toPlaceId) ||
        reachable.has(connection.toPlaceId)
      )
        continue;
      reachable.add(connection.toPlaceId);
      queue.push(connection.toPlaceId);
    }
  }
  return [...reachable];
}

export function isWorldPlaceReachable(
  fromPlaceId: number,
  toPlaceId: number,
  places: readonly WorldPlaceEntity[],
  connections: readonly WorldPlaceConnectionEntity[],
): boolean {
  return getReachableWorldPlaceIds(fromPlaceId, places, connections).includes(
    toPlaceId,
  );
}

/** Converts persistence data into the shape consumed by world activity rules. */
export function worldPlaceEntityToLocation(
  place: WorldPlaceEntity,
  places: readonly WorldPlaceEntity[],
  connections: readonly WorldPlaceConnectionEntity[],
  defaults: DynamicPlaceDefaults = {},
): WorldLocation {
  const reachableIds =
    place.id === undefined
      ? []
      : getReachableWorldPlaceIds(place.id, places, connections);
  return {
    id: getWorldPlaceLocationId(place),
    worldId: place.worldId,
    name: place.name.trim(),
    description: place.description?.trim() ?? "",
    tags: [...place.tags],
    availableActivityTypes: [...(defaults.availableActivityTypes ?? [])],
    weatherExposure: defaults.weatherExposure ?? "mixed",
    reachableLocationIds: reachableIds
      .map((id) => places.find((candidate) => candidate.id === id))
      .filter(
        (candidate): candidate is WorldPlaceEntity => candidate !== undefined,
      )
      .map(getWorldPlaceLocationId),
    private: defaults.private ?? false,
  };
}

/** Short alias for callers resolving a persisted dynamic place. */
export const resolveWorldPlaceLocation = worldPlaceEntityToLocation;

export interface PlaceFamiliarityRules {
  readonly visitedVisitCount: number;
  readonly familiarVisitCount: number;
  readonly dormantAfterMs: number;
}

export const DEFAULT_PLACE_FAMILIARITY_RULES: PlaceFamiliarityRules = {
  visitedVisitCount: 1,
  familiarVisitCount: 3,
  dormantAfterMs: 90 * DAY_MS,
};

/**
 * Derives the lifecycle status warranted by evidence. Explicit closure wins;
 * dormant places reactivate when a new visit is recorded.
 */
export function resolveWorldPlaceStatus(
  place: Pick<
    WorldPlaceEntity,
    "status" | "firstLocatedAt" | "lastVisitedAt" | "visitCount"
  >,
  at = Date.now(),
  rules: PlaceFamiliarityRules = DEFAULT_PLACE_FAMILIARITY_RULES,
): WorldPlaceStatus {
  validateFamiliarityRules(rules);
  if (place.status === "closed") return "closed";
  const visits = Math.max(0, Math.floor(place.visitCount));
  const lastVisit = place.lastVisitedAt;
  if (
    lastVisit !== undefined &&
    at >= lastVisit &&
    at - lastVisit >= rules.dormantAfterMs
  )
    return "dormant";
  if (visits >= rules.familiarVisitCount) return "familiar";
  if (visits >= rules.visitedVisitCount || lastVisit !== undefined)
    return "visited";
  if (place.firstLocatedAt !== undefined) return "located";
  return "rumored";
}

export function isFamiliarWorldPlace(
  place: Pick<
    WorldPlaceEntity,
    "status" | "firstLocatedAt" | "lastVisitedAt" | "visitCount"
  >,
  at = Date.now(),
  rules: PlaceFamiliarityRules = DEFAULT_PLACE_FAMILIARITY_RULES,
): boolean {
  return resolveWorldPlaceStatus(place, at, rules) === "familiar";
}

export interface PlaceBudgetLimits {
  readonly weekly: number;
  readonly monthly: number;
}

export interface PlaceBudgetUsage {
  readonly weeklyUsed: number;
  readonly monthlyUsed: number;
  readonly weeklyRemaining: number;
  readonly monthlyRemaining: number;
  /** Number available now while satisfying both limits. */
  readonly available: number;
}

/** Calculates Monday-first calendar-week and calendar-month budgets locally. */
export function calculatePlaceBudget(
  timestamps: readonly number[],
  at: number,
  timezone: string,
  limits: PlaceBudgetLimits,
): PlaceBudgetUsage {
  validateBudgetLimits(limits);
  const now = createWorldTimeSnapshot(at, timezone);
  const localDay = Date.UTC(now.year, now.month - 1, now.day);
  const weekStart = localDay - (now.weekday - 1) * DAY_MS;
  let weeklyUsed = 0;
  let monthlyUsed = 0;
  for (const timestamp of timestamps) {
    if (!Number.isFinite(timestamp) || timestamp > at) continue;
    const time = createWorldTimeSnapshot(timestamp, timezone);
    const day = Date.UTC(time.year, time.month - 1, time.day);
    if (time.year === now.year && time.month === now.month) monthlyUsed += 1;
    if (day >= weekStart && day < weekStart + 7 * DAY_MS) weeklyUsed += 1;
  }
  const weeklyRemaining = Math.max(0, limits.weekly - weeklyUsed);
  const monthlyRemaining = Math.max(0, limits.monthly - monthlyUsed);
  return {
    weeklyUsed,
    monthlyUsed,
    weeklyRemaining,
    monthlyRemaining,
    available: Math.min(weeklyRemaining, monthlyRemaining),
  };
}

export function calculateWeeklyPlaceBudget(
  timestamps: readonly number[],
  at: number,
  timezone: string,
  limit: number,
): number {
  return calculatePlaceBudget(timestamps, at, timezone, {
    weekly: limit,
    monthly: Number.MAX_SAFE_INTEGER,
  }).weeklyRemaining;
}

export function calculateMonthlyPlaceBudget(
  timestamps: readonly number[],
  at: number,
  timezone: string,
  limit: number,
): number {
  return calculatePlaceBudget(timestamps, at, timezone, {
    weekly: Number.MAX_SAFE_INTEGER,
    monthly: limit,
  }).monthlyRemaining;
}

function validateFamiliarityRules(rules: PlaceFamiliarityRules): void {
  if (
    !Number.isInteger(rules.visitedVisitCount) ||
    !Number.isInteger(rules.familiarVisitCount) ||
    rules.visitedVisitCount < 1 ||
    rules.familiarVisitCount < rules.visitedVisitCount ||
    rules.dormantAfterMs < 0
  )
    throw new RangeError("Invalid place familiarity rules");
}

function validateBudgetLimits(limits: PlaceBudgetLimits): void {
  if (
    !Number.isInteger(limits.weekly) ||
    !Number.isInteger(limits.monthly) ||
    limits.weekly < 0 ||
    limits.monthly < 0
  )
    throw new RangeError("Place budget limits must be non-negative integers");
}
