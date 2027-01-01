import { cognitionFor, type CognitionProfile, type EmaCognitionConfig } from "@prism-shadow/ema-cognition/profile.js";
import { parseReadingOptions, type ReadingOptions } from "@prism-shadow/ema-world/reading/options.js";
import { requireNonEmptyString, type RouteKey } from "@prism-shadow/ema-core/config.js";
import { activityFile } from "@prism-shadow/ema-action/delivery-store.js";
import { readActivityStoreSnapshot } from "@prism-shadow/ema-action/activity-archive.js";
import { getLocalTimeParts } from "@prism-shadow/ema-budget/local-clock.js";
import { parseRouteKey } from "@prism-shadow/ema-world/settings.js";
import type { Cadence } from "@prism-shadow/ema-cognition/attention.js";
import { validateQuietPolicyConfig, type QuietPolicyConfig } from "@prism-shadow/ema-action/quiet-policy.js";

export interface EmaPersonaActivityConfig extends Cadence, RouteKey, ReadingOptions {
  /** Explicit opt-in for a single pinned channel; never inferred from persona or world. */
  initiative?: "outgoing";
  /** Private operator-provided preference, for this route only. */
  contactNote?: string;
  /** Confirmed background supplied locally for this route, not messages or inferred interests. */
  contactFacts?: string[];
  /** Local sticker drawer opt-in; does not enable posting. */
  stickerDrawer?: boolean;
  /** Optional human-readable target label (e.g. `"示例交流群"`). */
  label?: string;
  /** Whether to allow drifting to `lastActiveRoute` if unpinned (default `false`). */
  allowRouteDrift?: boolean;
  /** Optional per-persona Quiet Policy overrides. */
  quietPolicy?: Partial<QuietPolicyConfig>;
}

export interface EmaActivitiesConfig {
  personas: Record<string, EmaPersonaActivityConfig>;
}

export function activityRoute(pin?: EmaPersonaActivityConfig): RouteKey | undefined {
  if (!pin) return;
  return { world: pin.world.trim(), channelId: pin.channelId.trim(), scope: pin.scope.trim() };
}

export function activitySettings(pin?: EmaPersonaActivityConfig) {
  return {
    pinnedRoute: activityRoute(pin),
    policy: validateQuietPolicyConfig({ mode: "advisory", ...pin?.quietPolicy }),
  };
}

export function activityHistory(directory: string | undefined, pin?: EmaPersonaActivityConfig) {
  const empty = { openLoops: [], dreamJournal: [], status: null };
  try {
    if (!directory) return { state: "empty", ...empty };
    const { policy, pinnedRoute } = activitySettings(pin);
    const { dayStartMs, dayEndMs } = getLocalTimeParts(Date.now(), policy.timeZone);
    const saved = readActivityStoreSnapshot(activityFile(directory), dayStartMs, dayEndMs, pinnedRoute);
    if (!saved) return { state: "empty", ...empty };
    const { personaSentTodayCount, targetUnansweredStreak, targetLastInboundAtMs, lastActiveRoute } = saved.deliveryStats;
    return {
      state: "ready", openLoops: saved.openLoops, dreamJournal: saved.recentJournal,
      status: {
        openLoopsCount: saved.openLoopsCount, journalCount: saved.journalCount,
        personaSentTodayCount, targetUnansweredStreak, targetLastInboundAtMs, lastActiveRoute,
        pinnedRoute: pinnedRoute ? { ...pinnedRoute, label: pin?.label } : null,
        quietPolicy: policy,
      },
    };
  } catch { return { state: "read_error", ...empty }; }
}

function cadence(entry: Record<string, unknown>, field: string, source: string): Cadence {
  function minutes(key: string, min: number) {
    const value = entry[key];
    if (value === undefined) return;
    if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > 1440)
      throw Error(`[EMA Config Panic] Invalid ${field}.${key} in ${source} (expected integer ${min}..1440)`);
    return value;
  }
  const min = minutes("min_wake_minutes", 15);
  const max = minutes("max_wake_minutes", 15);
  if (min !== undefined && max !== undefined && max < min)
    throw Error(`[EMA Config Panic] ${field}.max_wake_minutes must be >= min_wake_minutes in ${source}`);
  const legacy = minutes("heartbeat_interval_minutes", 1);
  return {
    ...(min !== undefined && { minWakeMinutes: min }),
    ...(max !== undefined && { maxWakeMinutes: max }),
    ...(legacy !== undefined && { heartbeatIntervalMinutes: legacy }),
  };
}

const quietCounts = {
  quiet_hours_start_minute: "quietHoursStartMinute",
  quiet_hours_end_minute: "quietHoursEndMinute",
  daily_proactive_cap: "dailyProactiveCap",
  min_cooldown_minutes: "minCooldownMinutes",
  max_consecutive_unanswered: "maxConsecutiveUnanswered",
  recent_user_grace_minutes: "recentUserGraceMinutes",
} as const;

// Read only explicit overrides. Evaluating delivery applies the bounds and defaults.
function quietOverrides(raw: unknown, field: string, source: string) {
  if (raw === undefined) return;
  if (!raw || typeof raw !== "object" || Array.isArray(raw))
    throw Error(`[EMA Config Panic] Invalid ${field}.quiet_policy in ${source}`);
  const entry = raw as Record<string, unknown>;
  const policy: Partial<QuietPolicyConfig> = {};
  if (entry.mode !== undefined) {
    if (entry.mode !== "advisory" && entry.mode !== "enforce")
      throw Error(`[EMA Config Panic] Invalid quiet_policy.mode in ${source}`);
    policy.mode = entry.mode;
  }
  if (entry.time_zone !== undefined)
    policy.timeZone = requireNonEmptyString(entry.time_zone, `${field}.quiet_policy.time_zone`, source);
  for (const [name, key] of Object.entries(quietCounts)) {
    const value = entry[name];
    if (value === undefined) continue;
    if (typeof value !== "number" || !Number.isInteger(value))
      throw Error(`[EMA Config Panic] Invalid ${name} in ${source}`);
    policy[key] = value;
  }
  return policy;
}

export function parseActivitiesConfig(
  raw: unknown,
  sourcePath: string,
): EmaActivitiesConfig | undefined {
  if (raw === undefined) return undefined;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error(`[EMA Config Panic] Invalid [activities] section in ${sourcePath}`);
  }
  const obj = raw as Record<string, unknown>;
  if (obj.personas === undefined) return undefined;
  if (!obj.personas || typeof obj.personas !== "object" || Array.isArray(obj.personas)) {
    throw new Error(`[EMA Config Panic] Invalid [activities.personas] section in ${sourcePath}`);
  }
  const personas: Record<string, EmaPersonaActivityConfig> = Object.create(null);
  for (const [personaId, entryRaw] of Object.entries(obj.personas as Record<string, unknown>)) {
    if (!entryRaw || typeof entryRaw !== "object" || Array.isArray(entryRaw)) {
      throw new Error(
        `[EMA Config Panic] Invalid [activities.personas.${personaId}] in ${sourcePath}`,
      );
    }
    const entry = entryRaw as Record<string, unknown>;
    const route = parseRouteKey(entry, personaId, sourcePath);
    const field = `activities.personas.${personaId}`;
    if (entry.label !== undefined && typeof entry.label !== "string")
      throw Error(`[EMA Config Panic] ${field}.label must be a string in ${sourcePath}`);
    const timing = cadence(entry, field, sourcePath);
    if (entry.allow_route_drift !== undefined && typeof entry.allow_route_drift !== "boolean")
      throw Error(`[EMA Config Panic] ${field}.allow_route_drift must be a boolean in ${sourcePath}`);
    if (entry.allow_route_drift === true)
      throw Error(`[EMA Config Panic] ${field}.allow_route_drift=true conflicts with pinned route (world/channel_id/scope) in ${sourcePath}`);
    if (entry.sticker_drawer !== undefined && typeof entry.sticker_drawer !== "boolean")
      throw Error(`[EMA Config Panic] Expected boolean ${field}.sticker_drawer`);
    const facts = entry.contact_facts;
    if (facts !== undefined && (!Array.isArray(facts) || facts.length > 8 ||
        facts.some(x => typeof x !== "string" || !x.trim() || x.length > 120)))
      throw Error(`[EMA Config Panic] Invalid ${field}.contact_facts`);
    const note = entry.contact_note;
    if (note !== undefined && (typeof note !== "string" || !note.trim() || note.length > 400))
      throw Error(`[EMA Config Panic] Invalid ${field}.contact_note (1..400 characters)`);
    if (entry.initiative !== undefined && entry.initiative !== "outgoing")
      throw Error(`[EMA Config Panic] Invalid ${field}.initiative in ${sourcePath}`);
    const quietPolicy = quietOverrides(entry.quiet_policy, field, sourcePath);
    personas[personaId] = {
      ...parseReadingOptions(entry, personaId, sourcePath),
      ...(entry.sticker_drawer === true && { stickerDrawer: true }),
      ...(entry.initiative === "outgoing" && { initiative: entry.initiative }),
      ...(facts?.length && { contactFacts: facts.map(x => x.trim()) }),
      ...(note && { contactNote: note.trim() }),
      ...route,
      ...(entry.label?.trim() && { label: entry.label.trim() }),
      ...timing,
      allowRouteDrift: false,
      ...(quietPolicy && { quietPolicy }),
    };
  }
  return Object.keys(personas).length > 0 ? { personas } : undefined;
}

/** No model-name guessing, no route fallback. Never put channel tastes in the shared prefix. */
export function dialogueForRoute<C extends object>(
  cfg: (C & { cognition?: EmaCognitionConfig; activities?: EmaActivitiesConfig }) | undefined,
  id: string,
  world: string,
  channelId: string,
): Pick<CognitionProfile, "dialogue"> &
    Pick<EmaPersonaActivityConfig, "initiative" | "contactNote" | "contactFacts" | "stickerDrawer" | "publicShelf"> {
  const { dialogue } = cognitionFor(cfg, id);
  const pin = cfg?.activities?.personas[id];
  if (!pin || pin.world !== world || pin.channelId !== channelId) return { dialogue };
  return { dialogue, initiative: pin.initiative, contactNote: pin.contactNote, contactFacts: pin.contactFacts,
    stickerDrawer: pin.stickerDrawer, publicShelf: pin.publicShelf };
}
