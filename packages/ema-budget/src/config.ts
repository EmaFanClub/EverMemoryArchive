import { DEFAULT_BUDGET_POLICY, validateBudgetPolicyConfig, type EmaBudgetPolicyConfig } from "./pricing-policy.js";

// One spelling for both directions. Defaults, value bounds and pricing stay in the policy.
const fields = {
  mode: "mode",
  timeZone: "time_zone",
  essentialDailyWarnUsd: "essential_daily_warn_usd",
  essentialMonthlyWarnUsd: "essential_monthly_warn_usd",
  leisureDailyCapUsd: "leisure_daily_cap_usd",
  leisureMonthlyCapUsd: "leisure_monthly_cap_usd",
  maxWatchFramesPerDay: "max_watch_frames_per_day",
  maxFramesPerWatch: "max_frames_per_watch",
  maxListenClipsPerDay: "max_listen_clips_per_day",
  maxListenClipSeconds: "max_listen_clip_seconds",
  confirmThresholdUsd: "confirm_threshold_usd",
  audioProvider: "audio_provider",
  audioModel: "audio_model",
  visionProvider: "vision_provider",
  visionModel: "vision_model",
} satisfies Record<keyof EmaBudgetPolicyConfig, string>;
const keys = Object.keys(fields) as (keyof EmaBudgetPolicyConfig)[];

export function parseBudgetConfig(raw: unknown): EmaBudgetPolicyConfig | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const entry = raw as Record<string, unknown>;
  return validateBudgetPolicyConfig(Object.fromEntries(keys
    .filter(key => typeof entry[fields[key]] === typeof DEFAULT_BUDGET_POLICY[key])
    .map(key => [key, entry[fields[key]]])));
}

export function encodeBudgetConfig(policy: EmaBudgetPolicyConfig) {
  return Object.fromEntries(keys.map(key => [fields[key], policy[key]]));
}
