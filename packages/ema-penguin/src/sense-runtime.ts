import {
  DEFAULT_MINIMAX_TTS_MAX_CHARS, DEFAULT_MINIMAX_TTS_MODEL, DEFAULT_STT_MODEL,
  MiniMaxTtsSynthesizer, OpenAICompatibleSttTranscriber, type EmaSensesPublicStatus,
} from "@prism-shadow/ema-cognition/senses/index.js";

export type SenseRuntime = ReturnType<typeof createSenseRuntime>;
type Settings = Record<string, unknown>;
const text = (value: unknown) => typeof value === "string" ? value.trim() : "";

function tts(s: Settings) {
  const apiKey = text(s.minimaxApiKey);
  if (!apiKey) return null;
  const voiceId = text(s.ttsVoiceId);
  const model = text(s.ttsModel) || DEFAULT_MINIMAX_TTS_MODEL;
  const { ttsSpeed: speed = 1.02, ttsVolume: volume = 1, ttsPitch: pitch = 0,
    ttsMaxChars: maxChars = DEFAULT_MINIMAX_TTS_MAX_CHARS, ttsAllowOfficialTags: allowOfficialTags = true,
    ttsTimberWeights: mix = [] } = s;
  if (typeof speed !== "number" || !(speed >= 0.5 && speed <= 2) ||
      typeof volume !== "number" || !(volume > 0 && volume <= 10) ||
      typeof pitch !== "number" || !Number.isInteger(pitch) || Math.abs(pitch) > 12 ||
      typeof maxChars !== "number" || !Number.isInteger(maxChars) || maxChars < 1 || maxChars > 2000 ||
      typeof allowOfficialTags !== "boolean" || voiceId.length > 128 || voiceId === apiKey ||
      model === apiKey || !Array.isArray(mix) || mix.length > 4) return null;
  const timberWeights = [];
  for (const part of mix) {
    const match = /^(.{1,128}):([1-9]\d?|100)$/.exec(text(part));
    if (!match?.[1].trim() || match[1].trim() === apiKey) return null;
    timberWeights.push({ voiceId: match[1].trim(), weight: Number(match[2]) });
  }
  return new MiniMaxTtsSynthesizer({ config: {
    provider: "minimax", apiKey, voiceId, model, speed, volume, pitch, maxChars, allowOfficialTags,
    ...(timberWeights.length && { timberWeights }),
  } });
}

function stt(s: Settings) {
  if (s.sttEnabled !== true) return null;
  const apiKey = text(s.sttApiKey);
  const model = text(s.sttModel) || DEFAULT_STT_MODEL;
  const language = text(s.sttLanguage);
  const { sttTimeoutMs: timeoutMs = 15000, sttMaxDurationSec: maxDurationSec = 60 } = s;
  if (!apiKey || language === apiKey || model === apiKey ||
      typeof timeoutMs !== "number" || !Number.isInteger(timeoutMs) || timeoutMs < 2000 || timeoutMs > 60000 ||
      typeof maxDurationSec !== "number" || !Number.isInteger(maxDurationSec) || maxDurationSec < 5 || maxDurationSec > 120) return null;
  const adapter = new OpenAICompatibleSttTranscriber({ provider: "openai-compatible", apiKey,
    baseUrl: text(s.sttBaseUrl), model, language, timeoutMs, maxDurationSec });
  return adapter.isConfigured ? adapter : null;
}

// Each operation sees the current Penguin settings. No adapter survives revocation.
export function createSenseRuntime(getSettings?: () => Settings) {
  function current() {
    try { return getSettings?.() ?? {}; } catch { return null; }
  }
  return {
    getTtsSynthesizer: () => tts(current() ?? {}),
    getWorldTtsSynthesizer() {
      const s = current();
      return s?.qqVoiceEnabled === true ? tts(s) : null;
    },
    getSttTranscriber: () => stt(current() ?? {}),
    status(): EmaSensesPublicStatus {
      const s = current();
      const speech = s && tts(s);
      const hearing = s && stt(s);
      const ttsState = !s || (!speech && text(s.minimaxApiKey)) ? "invalid" : speech?.isConfigured ? "ready" : "disabled";
      const sttState = !s || (s.sttEnabled === true && !hearing) ? "invalid" : hearing ? "ready" : "disabled";
      return {
        state: ttsState === "invalid" || sttState === "invalid" ? "invalid"
          : ttsState === "ready" || sttState === "ready" ? "ready" : "disabled",
        ttsState, sttState, tts: speech?.getPublicStatus() ?? null, stt: hearing?.getPublicStatus() ?? null,
      };
    },
  };
}
