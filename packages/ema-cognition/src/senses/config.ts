import { requireNonEmptyString, resolveConfigRelativePath } from "@prism-shadow/ema-core/config.js";
import { validatePublicHttpsFeedUrl } from "@prism-shadow/ema-world/public-url.js";
import type { EmaSensesConfig, EmaSttConfig, EmaTtsConfig, EmaTtsTimberWeight } from "./types.js";

export const DEFAULT_MINIMAX_TTS_MODEL = "speech-2.8-hd";
export const DEFAULT_MINIMAX_TTS_MAX_CHARS = 500;
export const DEFAULT_STT_MODEL = "whisper-1";

export function validateSttEndpointUrl(rawBaseUrl: string): string {
  const safeBase = validatePublicHttpsFeedUrl(rawBaseUrl.trim().replace(/\/+$/, ""));
  const parsed = new URL(safeBase);
  const cleanPath = parsed.pathname.replace(/\/+$/, "");
  if (cleanPath.endsWith("/audio/transcriptions")) {
    return `${parsed.origin}${cleanPath}`;
  }
  if (cleanPath.endsWith("/v1")) {
    return `${parsed.origin}${cleanPath}/audio/transcriptions`;
  }
  return `${parsed.origin}${cleanPath}/v1/audio/transcriptions`;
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
