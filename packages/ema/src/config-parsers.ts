/**
 * @prism-shadow/ema - Fail-Fast TOML Section Parsers (budget, senses, activities)
 */

import path from "node:path";
import { validatePublicHttpsFeedUrl } from "#world/public-url.js";
import { normalizePlaceName, placeLabel, type EmaPersonaInterestConfig } from "#world/reading/options.js";
import type { QuietPolicyConfig } from "./activities/types.js";
import {
  validateBudgetPolicyConfig,
  type EmaBudgetPolicyConfig,
} from "./budget/pricing-policy.js";
import {
  DEFAULT_MINIMAX_TTS_MAX_CHARS,
  DEFAULT_MINIMAX_TTS_MODEL,
  DEFAULT_STT_MODEL,
  validateSttEndpointUrl,
} from "./senses/config.js";
import type {
  EmaSensesConfig,
  EmaSttConfig,
  EmaTtsConfig,
  EmaTtsTimberWeight,
} from "./senses/types.js";
import {
  requireStringArray,
  type EmaActivitiesConfig,
  type EmaPersonaActivityConfig,
} from "./config-types.js";

export function resolveConfigRelativePath(rawPath: string, configPath: string): string {
  const trimmed = rawPath.trim();
  if (trimmed === ":memory:" || path.isAbsolute(trimmed)) return trimmed;
  return path.resolve(path.dirname(path.resolve(configPath)), trimmed);
}

export function requireNonEmptyString(val: unknown, fieldName: string, sourcePath: string): string {
  if (typeof val !== "string" || !val.trim()) {
    throw new Error(
      `[EMA Config Panic] Missing or invalid required string field '${fieldName}' in ${sourcePath}`,
    );
  }
  return val.trim();
}

export function parseStringRecord(val: unknown): Record<string, string> | undefined {
  if (!val || typeof val !== "object" || Array.isArray(val)) return undefined;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
    if (typeof v === "string" && v.trim()) {
      out[k] = v.trim();
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function parseBudgetConfig(raw: unknown): EmaBudgetPolicyConfig | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  const out: Partial<EmaBudgetPolicyConfig> = {};
  if (typeof r.mode === "string") out.mode = r.mode as EmaBudgetPolicyConfig["mode"];
  if (typeof r.time_zone === "string") out.timeZone = r.time_zone;
  if (typeof r.essential_daily_warn_usd === "number")
    out.essentialDailyWarnUsd = r.essential_daily_warn_usd;
  if (typeof r.essential_monthly_warn_usd === "number")
    out.essentialMonthlyWarnUsd = r.essential_monthly_warn_usd;
  if (typeof r.leisure_daily_cap_usd === "number")
    out.leisureDailyCapUsd = r.leisure_daily_cap_usd;
  if (typeof r.leisure_monthly_cap_usd === "number")
    out.leisureMonthlyCapUsd = r.leisure_monthly_cap_usd;
  if (typeof r.max_watch_frames_per_day === "number")
    out.maxWatchFramesPerDay = r.max_watch_frames_per_day;
  if (typeof r.max_frames_per_watch === "number")
    out.maxFramesPerWatch = r.max_frames_per_watch;
  if (typeof r.max_listen_clips_per_day === "number")
    out.maxListenClipsPerDay = r.max_listen_clips_per_day;
  if (typeof r.max_listen_clip_seconds === "number")
    out.maxListenClipSeconds = r.max_listen_clip_seconds;
  if (typeof r.confirm_threshold_usd === "number")
    out.confirmThresholdUsd = r.confirm_threshold_usd;
  if (typeof r.audio_provider === "string") out.audioProvider = r.audio_provider;
  if (typeof r.audio_model === "string") out.audioModel = r.audio_model;
  if (typeof r.vision_provider === "string") out.visionProvider = r.vision_provider;
  if (typeof r.vision_model === "string") out.visionModel = r.vision_model;
  return validateBudgetPolicyConfig(out);
}

export function parseSensesConfig(raw: unknown, sourcePath: string): EmaSensesConfig | undefined {
  if (raw === undefined) return undefined;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error(`[EMA Config Panic] Invalid [senses] section in ${sourcePath}`);
  }
  const obj = raw as Record<string, unknown>;
  let tts: EmaTtsConfig | undefined;
  if (obj.tts !== undefined) {
    if (!obj.tts || typeof obj.tts !== "object" || Array.isArray(obj.tts)) {
      throw new Error(`[EMA Config Panic] Invalid [senses.tts] section in ${sourcePath}`);
    }
    const rawTts = obj.tts as Record<string, unknown>;
    if (rawTts.base_url !== undefined) {
      throw new Error(
        `[EMA Config Panic] senses.tts.base_url is not permitted in ${sourcePath}; official MiniMax endpoints are pinned.`,
      );
    }
    if (rawTts.provider !== undefined && typeof rawTts.provider !== "string") {
      throw new Error(`[EMA Config Panic] Invalid senses.tts.provider in ${sourcePath}`);
    }
    const provider =
      typeof rawTts.provider === "string" && rawTts.provider.trim()
        ? rawTts.provider.trim().toLowerCase()
        : "minimax";
    if (provider !== "minimax") {
      throw new Error(
        `[EMA Config Panic] Unsupported senses.tts.provider '${provider}' in ${sourcePath} (expected minimax)`,
      );
    }
    if (rawTts.speed !== undefined && typeof rawTts.speed !== "number") {
      throw new Error(`[EMA Config Panic] senses.tts.speed must be a number in ${sourcePath}`);
    }
    const speed = rawTts.speed !== undefined ? rawTts.speed : 1.02;
    if (!Number.isFinite(speed) || speed < 0.5 || speed > 2.0) {
      throw new Error(
        `[EMA Config Panic] Invalid senses.tts.speed in ${sourcePath} (expected 0.5..2.0)`,
      );
    }
    if (rawTts.pitch !== undefined && typeof rawTts.pitch !== "number") {
      throw new Error(`[EMA Config Panic] senses.tts.pitch must be an integer in ${sourcePath}`);
    }
    const pitch = rawTts.pitch !== undefined ? rawTts.pitch : 0;
    if (!Number.isInteger(pitch) || pitch < -12 || pitch > 12) {
      throw new Error(
        `[EMA Config Panic] Invalid senses.tts.pitch in ${sourcePath} (expected integer -12..12)`,
      );
    }
    if (rawTts.volume !== undefined && typeof rawTts.volume !== "number") {
      throw new Error(`[EMA Config Panic] senses.tts.volume must be a number in ${sourcePath}`);
    }
    const volume = rawTts.volume !== undefined ? rawTts.volume : 1;
    if (!Number.isFinite(volume) || volume <= 0 || volume > 10) {
      throw new Error(
        `[EMA Config Panic] Invalid senses.tts.volume in ${sourcePath} (expected (0, 10])`,
      );
    }
    if (rawTts.max_chars !== undefined && typeof rawTts.max_chars !== "number") {
      throw new Error(`[EMA Config Panic] senses.tts.max_chars must be an integer in ${sourcePath}`);
    }
    const maxChars =
      rawTts.max_chars !== undefined ? rawTts.max_chars : DEFAULT_MINIMAX_TTS_MAX_CHARS;
    if (!Number.isInteger(maxChars) || maxChars < 1 || maxChars > 2000) {
      throw new Error(
        `[EMA Config Panic] Invalid senses.tts.max_chars in ${sourcePath} (expected integer 1..2000)`,
      );
    }
    if (
      rawTts.allow_official_tags !== undefined &&
      typeof rawTts.allow_official_tags !== "boolean"
    ) {
      throw new Error(
        `[EMA Config Panic] senses.tts.allow_official_tags must be a boolean in ${sourcePath}`,
      );
    }
    const allowOfficialTags =
      rawTts.allow_official_tags !== undefined ? rawTts.allow_official_tags : true;

    if (rawTts.voice_id !== undefined && typeof rawTts.voice_id !== "string") {
      throw new Error(`[EMA Config Panic] senses.tts.voice_id must be a string in ${sourcePath}`);
    }
    const voiceId = typeof rawTts.voice_id === "string" ? rawTts.voice_id.trim() : "";
    if (voiceId.length > 128) {
      throw new Error(
        `[EMA Config Panic] senses.tts.voice_id exceeds 128 character limit in ${sourcePath}`,
      );
    }

    let timberWeights: EmaTtsTimberWeight[] | undefined;
    if (rawTts.timber_weights !== undefined) {
      if (!Array.isArray(rawTts.timber_weights) || rawTts.timber_weights.length > 4) {
        throw new Error(
          `[EMA Config Panic] Invalid senses.tts.timber_weights in ${sourcePath} (expected array of 1..4 entries)`,
        );
      }
      timberWeights = rawTts.timber_weights.map((item, idx) => {
        if (!item || typeof item !== "object" || Array.isArray(item)) {
          throw new Error(
            `[EMA Config Panic] Invalid senses.tts.timber_weights[${idx}] in ${sourcePath}`,
          );
        }
        const entry = item as Record<string, unknown>;
        const entryVoiceId = requireNonEmptyString(
          entry.voice_id,
          `senses.tts.timber_weights[${idx}].voice_id`,
          sourcePath,
        );
        if (entryVoiceId.length > 128) {
          throw new Error(
            `[EMA Config Panic] senses.tts.timber_weights[${idx}].voice_id exceeds 128 chars in ${sourcePath}`,
          );
        }
        if (
          typeof entry.weight !== "number" ||
          !Number.isInteger(entry.weight) ||
          entry.weight < 1 ||
          entry.weight > 100
        ) {
          throw new Error(
            `[EMA Config Panic] Invalid senses.tts.timber_weights[${idx}].weight in ${sourcePath} (expected integer 1..100)`,
          );
        }
        return { voiceId: entryVoiceId, weight: entry.weight };
      });
    }

    if (rawTts.api_key !== undefined && typeof rawTts.api_key !== "string") {
      throw new Error(`[EMA Config Panic] senses.tts.api_key must be a string in ${sourcePath}`);
    }
    if (rawTts.api_key_file !== undefined && typeof rawTts.api_key_file !== "string") {
      throw new Error(
        `[EMA Config Panic] senses.tts.api_key_file must be a string in ${sourcePath}`,
      );
    }
    if (rawTts.model !== undefined && typeof rawTts.model !== "string") {
      throw new Error(`[EMA Config Panic] senses.tts.model must be a string in ${sourcePath}`);
    }

    tts = {
      provider: "minimax",
      apiKey:
        typeof rawTts.api_key === "string" && rawTts.api_key.trim()
          ? rawTts.api_key.trim()
          : undefined,
      apiKeyFile:
        typeof rawTts.api_key_file === "string" && rawTts.api_key_file.trim()
          ? resolveConfigRelativePath(rawTts.api_key_file, sourcePath)
          : undefined,
      model:
        typeof rawTts.model === "string" && rawTts.model.trim()
          ? rawTts.model.trim()
          : DEFAULT_MINIMAX_TTS_MODEL,
      voiceId,
      ...(timberWeights && timberWeights.length > 0 ? { timberWeights } : {}),
      speed,
      pitch,
      volume,
      allowOfficialTags,
      maxChars,
    };
  }

  let stt: EmaSttConfig | undefined;
  if (obj.stt !== undefined) {
    if (!obj.stt || typeof obj.stt !== "object" || Array.isArray(obj.stt)) {
      throw new Error(`[EMA Config Panic] Invalid [senses.stt] section in ${sourcePath}`);
    }
    const rawStt = obj.stt as Record<string, unknown>;
    const provider = requireNonEmptyString(rawStt.provider, "senses.stt.provider", sourcePath);
    if (provider !== "openai-compatible") {
      throw new Error(
        `[EMA Config Panic] Unsupported senses.stt.provider '${provider}' in ${sourcePath} (expected 'openai-compatible')`,
      );
    }
    const rawBaseUrl = requireNonEmptyString(rawStt.base_url, "senses.stt.base_url", sourcePath);
    validateSttEndpointUrl(rawBaseUrl);
    if (rawStt.api_key !== undefined && typeof rawStt.api_key !== "string") {
      throw new Error(`[EMA Config Panic] senses.stt.api_key must be a string in ${sourcePath}`);
    }
    if (rawStt.api_key_file !== undefined && typeof rawStt.api_key_file !== "string") {
      throw new Error(
        `[EMA Config Panic] senses.stt.api_key_file must be a string in ${sourcePath}`,
      );
    }
    if (rawStt.model !== undefined && typeof rawStt.model !== "string") {
      throw new Error(`[EMA Config Panic] senses.stt.model must be a string in ${sourcePath}`);
    }
    if (rawStt.language !== undefined && typeof rawStt.language !== "string") {
      throw new Error(`[EMA Config Panic] senses.stt.language must be a string in ${sourcePath}`);
    }
    if (
      rawStt.timeout_ms !== undefined &&
      (typeof rawStt.timeout_ms !== "number" ||
        !Number.isInteger(rawStt.timeout_ms) ||
        rawStt.timeout_ms < 2000 ||
        rawStt.timeout_ms > 60_000)
    ) {
      throw new Error(
        `[EMA Config Panic] Invalid senses.stt.timeout_ms in ${sourcePath} (expected integer 2000..60000)`,
      );
    }
    if (
      rawStt.max_duration_sec !== undefined &&
      (typeof rawStt.max_duration_sec !== "number" ||
        !Number.isInteger(rawStt.max_duration_sec) ||
        rawStt.max_duration_sec < 5 ||
        rawStt.max_duration_sec > 120)
    ) {
      throw new Error(
        `[EMA Config Panic] Invalid senses.stt.max_duration_sec in ${sourcePath} (expected integer 5..120)`,
      );
    }
    stt = {
      provider: "openai-compatible",
      apiKey:
        typeof rawStt.api_key === "string" && rawStt.api_key.trim()
          ? rawStt.api_key.trim()
          : undefined,
      apiKeyFile:
        typeof rawStt.api_key_file === "string" && rawStt.api_key_file.trim()
          ? resolveConfigRelativePath(rawStt.api_key_file, sourcePath)
          : undefined,
      baseUrl: rawBaseUrl.trim(),
      model:
        typeof rawStt.model === "string" && rawStt.model.trim()
          ? rawStt.model.trim()
          : DEFAULT_STT_MODEL,
      ...(typeof rawStt.language === "string" && rawStt.language.trim()
        ? { language: rawStt.language.trim() }
        : {}),
      ...(typeof rawStt.timeout_ms === "number" ? { timeoutMs: rawStt.timeout_ms } : {}),
      ...(typeof rawStt.max_duration_sec === "number"
        ? { maxDurationSec: rawStt.max_duration_sec }
        : {}),
    };
  }

  return tts || stt ? { ...(tts ? { tts } : {}), ...(stt ? { stt } : {}) } : undefined;
}

export function parsePlaceOptions(entry: Record<string, unknown>) {
  const raw = entry.place_guides,
    aliases = entry.place_aliases;
  const opts: Pick<EmaPersonaActivityConfig, "placeGuides" | "placeAliases" | "placeFeeds" | "placeAddress"> = {};
  const invalid = () => new Error("[EMA Config Panic] Invalid place_guides or place_aliases.");
  const id = (s: unknown): s is string =>
    typeof s === "string" &&
    s.length > 0 &&
    s.length <= 200 &&
    s.trim() === s &&
    !/[\p{Cc}\p{Cf}]/u.test(s);
  if (entry.place_feeds !== undefined) {
    if (typeof entry.place_feeds !== "boolean") throw invalid();
    opts.placeFeeds = entry.place_feeds;
  }
  if (entry.place_address !== undefined) {
    if (typeof entry.place_address !== "string" || !placeLabel.test(entry.place_address))
      throw invalid();
    opts.placeAddress = entry.place_address.normalize("NFKC");
  }
  if (raw !== undefined) {
    if (!Array.isArray(raw) || raw.length > 16) throw invalid();
    opts.placeGuides = raw.map((g) => {
      if (!g || !id(g.world) || !id(g.channel_id) || !id(g.sender_id)) throw invalid();
      return { world: g.world, channelId: g.channel_id, senderId: g.sender_id };
    });
  }
  if (aliases !== undefined) {
    if (!aliases || typeof aliases !== "object" || Array.isArray(aliases)) throw invalid();
    const used = new Set(["b站", "bilibili"]);
    opts.placeAliases = {};
    for (const [host, name] of Object.entries(aliases)) {
      if (
        !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host) ||
        typeof name !== "string" ||
        !placeLabel.test(name) ||
        name.includes(".") ||
        used.has(normalizePlaceName(name))
      )
        throw invalid();
      used.add(normalizePlaceName(name));
      opts.placeAliases[host] = name;
    }
  }
  return opts;
}

// Public reading subscriptions do not require an account or an installed social World.
export function parseReadingInterests(rawInt: Record<string, unknown>, personaId: string, sourcePath: string): EmaPersonaInterestConfig {
  const topics =
    rawInt.topics !== undefined
      ? requireStringArray(
          rawInt.topics,
          `activities.personas.${personaId}.interests.topics`,
          sourcePath,
        ).filter(Boolean)
      : [];
  if (
    rawInt.bilibili_enabled !== undefined &&
    typeof rawInt.bilibili_enabled !== "boolean"
  ) {
    throw new Error(
      `[EMA Config Panic] activities.personas.${personaId}.interests.bilibili_enabled must be boolean in ${sourcePath}`,
    );
  }
  if (
    rawInt.max_items_per_browse !== undefined &&
    (typeof rawInt.max_items_per_browse !== "number" ||
      !Number.isInteger(rawInt.max_items_per_browse) ||
      rawInt.max_items_per_browse < 1 ||
      rawInt.max_items_per_browse > 10)
  ) {
    throw new Error(
      `[EMA Config Panic] Invalid max_items_per_browse in ${sourcePath} (expected integer 1..10)`,
    );
  }
  let rssFeeds: string[] | undefined;
  if (rawInt.rss_feeds !== undefined) {
    const rawFeeds = requireStringArray(
      rawInt.rss_feeds,
      `activities.personas.${personaId}.interests.rss_feeds`,
      sourcePath,
    ).filter(Boolean);
    rssFeeds = rawFeeds.map((u) => validatePublicHttpsFeedUrl(u));
  }
  return {
    topics,
    ...(rawInt.bilibili_enabled !== undefined
      ? { bilibiliEnabled: rawInt.bilibili_enabled }
      : {}),
    ...(rssFeeds ? { rssFeeds } : {}),
    ...(typeof rawInt.max_items_per_browse === "number"
      ? { maxItemsPerBrowse: rawInt.max_items_per_browse }
      : {}),
  };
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
    const world = requireNonEmptyString(
      entry.world,
      `activities.personas.${personaId}.world`,
      sourcePath,
    );
    const channelId = requireNonEmptyString(
      entry.channel_id,
      `activities.personas.${personaId}.channel_id`,
      sourcePath,
    );
    if (entry.scope !== undefined && typeof entry.scope !== "string") {
      throw new Error(
        `[EMA Config Panic] activities.personas.${personaId}.scope must be a string in ${sourcePath}`,
      );
    }
    const scope =
      typeof entry.scope === "string" && entry.scope.trim() ? entry.scope.trim() : channelId;
    if (entry.label !== undefined && typeof entry.label !== "string") {
      throw new Error(
        `[EMA Config Panic] activities.personas.${personaId}.label must be a string in ${sourcePath}`,
      );
    }
    if (
      entry.min_wake_minutes !== undefined &&
      (typeof entry.min_wake_minutes !== "number" ||
        !Number.isInteger(entry.min_wake_minutes) ||
        entry.min_wake_minutes < 15 ||
        entry.min_wake_minutes > 1440)
    ) {
      throw new Error(
        `[EMA Config Panic] Invalid activities.personas.${personaId}.min_wake_minutes in ${sourcePath} (expected integer 15..1440)`,
      );
    }
    if (
      entry.max_wake_minutes !== undefined &&
      (typeof entry.max_wake_minutes !== "number" ||
        !Number.isInteger(entry.max_wake_minutes) ||
        entry.max_wake_minutes < 15 ||
        entry.max_wake_minutes > 1440)
    ) {
      throw new Error(
        `[EMA Config Panic] Invalid activities.personas.${personaId}.max_wake_minutes in ${sourcePath} (expected integer 15..1440)`,
      );
    }
    if (
      typeof entry.min_wake_minutes === "number" &&
      typeof entry.max_wake_minutes === "number" &&
      entry.max_wake_minutes < entry.min_wake_minutes
    ) {
      throw new Error(
        `[EMA Config Panic] activities.personas.${personaId}.max_wake_minutes must be >= min_wake_minutes in ${sourcePath}`,
      );
    }
    if (
      entry.heartbeat_interval_minutes !== undefined &&
      (typeof entry.heartbeat_interval_minutes !== "number" ||
        !Number.isInteger(entry.heartbeat_interval_minutes) ||
        entry.heartbeat_interval_minutes < 1 ||
        entry.heartbeat_interval_minutes > 1440)
    ) {
      throw new Error(
        `[EMA Config Panic] Invalid activities.personas.${personaId}.heartbeat_interval_minutes in ${sourcePath} (expected integer 1..1440)`,
      );
    }
    if (
      entry.allow_route_drift !== undefined &&
      typeof entry.allow_route_drift !== "boolean"
    ) {
      throw new Error(
        `[EMA Config Panic] activities.personas.${personaId}.allow_route_drift must be a boolean in ${sourcePath}`,
      );
    }
    if (entry.allow_route_drift === true) {
      throw new Error(
        `[EMA Config Panic] activities.personas.${personaId}.allow_route_drift=true conflicts with pinned route (world/channel_id/scope) in ${sourcePath}`,
      );
    }

    for (const key of ["public_shelf", "sticker_drawer"]) {
      if (entry[key] !== undefined && typeof entry[key] !== "boolean") {
        throw new Error("[EMA Config Panic] Expected boolean activities.personas." + personaId + "." + key);
      }
    }
    const facts = entry.contact_facts;
    if (facts !== undefined && (!Array.isArray(facts) || facts.length > 8 ||
        facts.some(x => typeof x !== "string" || !x.trim() || x.length > 120))) {
      throw new Error('[EMA Config Panic] Invalid activities.personas.' + personaId + '.contact_facts');
    }
    if (entry.contact_note !== undefined &&
        (typeof entry.contact_note !== "string" || !entry.contact_note.trim() || entry.contact_note.length > 400)) {
      throw new Error(`[EMA Config Panic] Invalid activities.personas.${personaId}.contact_note (1..400 characters)`);
    }
    if (entry.initiative !== undefined && entry.initiative !== "outgoing") {
      throw new Error(`[EMA Config Panic] Invalid activities.personas.${personaId}.initiative in ${sourcePath}`);
    }

    let quietPolicy: Partial<QuietPolicyConfig> | undefined;
    if (entry.quiet_policy !== undefined) {
      if (
        !entry.quiet_policy ||
        typeof entry.quiet_policy !== "object" ||
        Array.isArray(entry.quiet_policy)
      ) {
        throw new Error(
          `[EMA Config Panic] Invalid activities.personas.${personaId}.quiet_policy in ${sourcePath}`,
        );
      }
      const qp = entry.quiet_policy as Record<string, unknown>;
      const parsedQp: Partial<QuietPolicyConfig> = {};
      if (qp.mode !== undefined) {
        if (qp.mode !== "advisory" && qp.mode !== "enforce") {
          throw new Error(`[EMA Config Panic] Invalid quiet_policy.mode in ${sourcePath}`);
        }
        parsedQp.mode = qp.mode;
      }
      if (qp.time_zone !== undefined) {
        parsedQp.timeZone = requireNonEmptyString(
          qp.time_zone,
          `activities.personas.${personaId}.quiet_policy.time_zone`,
          sourcePath,
        );
      }
      if (qp.quiet_hours_start_minute !== undefined) {
        if (
          typeof qp.quiet_hours_start_minute !== "number" ||
          !Number.isInteger(qp.quiet_hours_start_minute)
        ) {
          throw new Error(
            `[EMA Config Panic] Invalid quiet_hours_start_minute in ${sourcePath}`,
          );
        }
        parsedQp.quietHoursStartMinute = qp.quiet_hours_start_minute;
      }
      if (qp.quiet_hours_end_minute !== undefined) {
        if (
          typeof qp.quiet_hours_end_minute !== "number" ||
          !Number.isInteger(qp.quiet_hours_end_minute)
        ) {
          throw new Error(
            `[EMA Config Panic] Invalid quiet_hours_end_minute in ${sourcePath}`,
          );
        }
        parsedQp.quietHoursEndMinute = qp.quiet_hours_end_minute;
      }
      if (qp.daily_proactive_cap !== undefined) {
        if (
          typeof qp.daily_proactive_cap !== "number" ||
          !Number.isInteger(qp.daily_proactive_cap)
        ) {
          throw new Error(`[EMA Config Panic] Invalid daily_proactive_cap in ${sourcePath}`);
        }
        parsedQp.dailyProactiveCap = qp.daily_proactive_cap;
      }
      if (qp.min_cooldown_minutes !== undefined) {
        if (
          typeof qp.min_cooldown_minutes !== "number" ||
          !Number.isInteger(qp.min_cooldown_minutes)
        ) {
          throw new Error(`[EMA Config Panic] Invalid min_cooldown_minutes in ${sourcePath}`);
        }
        parsedQp.minCooldownMinutes = qp.min_cooldown_minutes;
      }
      if (qp.max_consecutive_unanswered !== undefined) {
        if (
          typeof qp.max_consecutive_unanswered !== "number" ||
          !Number.isInteger(qp.max_consecutive_unanswered)
        ) {
          throw new Error(
            `[EMA Config Panic] Invalid max_consecutive_unanswered in ${sourcePath}`,
          );
        }
        parsedQp.maxConsecutiveUnanswered = qp.max_consecutive_unanswered;
      }
      if (qp.recent_user_grace_minutes !== undefined) {
        if (
          typeof qp.recent_user_grace_minutes !== "number" ||
          !Number.isInteger(qp.recent_user_grace_minutes)
        ) {
          throw new Error(`[EMA Config Panic] Invalid recent_user_grace_minutes in ${sourcePath}`);
        }
        parsedQp.recentUserGraceMinutes = qp.recent_user_grace_minutes;
      }
      quietPolicy = parsedQp;
    }

    let interests: EmaPersonaInterestConfig | undefined;
    if (entry.interests !== undefined) {
      if (
        !entry.interests ||
        typeof entry.interests !== "object" ||
        Array.isArray(entry.interests)
      ) {
        throw new Error(
          `[EMA Config Panic] Invalid activities.personas.${personaId}.interests in ${sourcePath}`,
        );
      }
      interests = parseReadingInterests(entry.interests as Record<string, unknown>, personaId, sourcePath);
    }

    personas[personaId] = {
      ...parsePlaceOptions(entry),
      ...(entry.public_shelf === true ? { publicShelf: true } : {}),
      ...(entry.sticker_drawer === true ? { stickerDrawer: true } : {}),
      ...(entry.initiative === "outgoing" ? { initiative: entry.initiative } : {}),
      ...(Array.isArray(facts) && facts.length ? { contactFacts: facts.map(x => x.trim()) } : {}),
      ...(typeof entry.contact_note === "string" ? { contactNote: entry.contact_note.trim() } : {}),
      world,
      channelId,
      scope,
      ...(typeof entry.label === "string" && entry.label.trim()
        ? { label: entry.label.trim() }
        : {}),
      ...(typeof entry.min_wake_minutes === "number"
        ? { minWakeMinutes: entry.min_wake_minutes }
        : {}),
      ...(typeof entry.max_wake_minutes === "number"
        ? { maxWakeMinutes: entry.max_wake_minutes }
        : {}),
      ...(typeof entry.heartbeat_interval_minutes === "number"
        ? { heartbeatIntervalMinutes: entry.heartbeat_interval_minutes }
        : {}),
      allowRouteDrift: false,
      ...(quietPolicy ? { quietPolicy } : {}),
      ...(interests ? { interests } : {}),
    };
  }
  return Object.keys(personas).length > 0 ? { personas } : undefined;
}
