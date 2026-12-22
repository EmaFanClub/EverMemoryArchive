/**
 * @prism-shadow/ema - MiniMax T2A v2 Text-to-Speech Synthesizer (`speech-2.8-hd`)
 *
 * Calls `POST https://api.minimax.cn/v1/t2a_v2` with raw 24kHz mono PCM output
 * and encodes directly into QQ-native `.silk` via `silk-wasm` (zero `ffmpeg`).
 *
 * Security, privacy & resource invariants:
 * - Production endpoint strictly pinned to official MiniMax allowlist (zero SSRF, `redirect: "error"`).
 * - Never echoes provider response bodies, `status_msg`, raw network exceptions, URLs, or key file paths.
 * - Fail-closed linear scanner for `<OS>` / `<Thought>` / `<Thinking>` blocks: unclosed or mismatched
 *   private blocks refuse synthesis outright rather than risking leaking internal thoughts to TTS.
 * - Streaming bounded HTTP response read, bounded hex decode, pre-WASM duration cap, and a shared
 *   process-wide bounded concurrency/queue gate across config hot-reloads.
 */

import fs from "node:fs";
import path from "node:path";
import { encodePcmToSilk, MAX_SILK_DURATION_SEC, QQ_VOICE_MAX_BYTES } from "./silk.js";
import type {
  EmaTtsConfig,
  EmaTtsEmotion,
  EmaTtsOutputFormat,
  EmaTtsPublicStatus,
  EmaTtsSynthesizeRequest,
  EmaTtsSynthesizeResult,
  EmaTtsSynthesizer,
} from "./types.js";

export const DEFAULT_MINIMAX_T2A_URL = "https://api.minimax.cn/v1/t2a_v2";
export const DEFAULT_MINIMAX_TTS_MODEL = "speech-2.8-hd";
export const DEFAULT_MINIMAX_TTS_MAX_CHARS = 500;
export const DEFAULT_MINIMAX_TTS_TIMEOUT_MS = 25_000;

const MAX_RAW_SANITIZE_BYTES = 16 * 1024;
const MAX_API_KEY_FILE_BYTES = 16 * 1024;
const MAX_MINIMAX_RESPONSE_BYTES = 12 * 1024 * 1024; // Fits 60s 24kHz PCM hex (~5.76 MB) + JSON wrapper
const MAX_PCM_24K_HEX_CHARS = 24_000 * 2 * MAX_SILK_DURATION_SEC * 2; // 5,760,000 hex chars
const MAX_MP3_HEX_CHARS = QQ_VOICE_MAX_BYTES * 2;

const ALLOWED_MINIMAX_ENDPOINTS: ReadonlySet<string> = new Set([
  "https://api.minimax.cn/v1/t2a_v2",
  "https://api.minimaxi.chat/v1/t2a_v2",
]);

export const MINIMAX_VALID_EMOTIONS: ReadonlySet<EmaTtsEmotion> = new Set([
  "auto",
  "happy",
  "calm",
  "sad",
  "surprised",
  "angry",
]);

export const MINIMAX_VALID_OUTPUT_FORMATS: ReadonlySet<EmaTtsOutputFormat> = new Set([
  "silk",
  "pcm",
  "mp3",
]);

/**
 * Official MiniMax T2A v2 vocal sound-effect tags (`(laughs)`, `(sighs)`, etc.).
 * All other parenthesized stage directions are stripped so TTS never reads them aloud.
 */
export const MINIMAX_OFFICIAL_SOUND_TAGS: ReadonlySet<string> = new Set([
  "laughs",
  "chuckle",
  "coughs",
  "clear-throat",
  "groans",
  "breath",
  "pant",
  "inhale",
  "exhale",
  "gasps",
  "sniffs",
  "sighs",
  "snorts",
  "burps",
  "lip-smacking",
  "humming",
  "hissing",
  "emm",
  "sneezes",
]);

const PRIVATE_BLOCK_TAGS = new Set(["os", "thought", "thinking"]);

/**
 * Process-wide bounded concurrency + queue gate shared across config reloads so hot-reloading
 * `MiniMaxTtsSynthesizer` cannot multiply concurrent WASM/TTS jobs.
 */
const MAX_CONCURRENT_TTS_JOBS = 2;
const MAX_QUEUED_TTS_JOBS = 8;
let activeTtsJobs = 0;
const ttsWaitQueue: Array<() => void> = [];

async function withBoundedTtsSlot<T>(fn: () => Promise<T>): Promise<T> {
  if (activeTtsJobs >= MAX_CONCURRENT_TTS_JOBS) {
    if (ttsWaitQueue.length >= MAX_QUEUED_TTS_JOBS) {
      throw new Error("[EMA MiniMax TTS] Concurrency queue full (tts_concurrency_limit).");
    }
    // Slot ownership is handed off directly by the releasing job without decrementing activeTtsJobs.
    await new Promise<void>((resolve) => {
      ttsWaitQueue.push(resolve);
    });
  } else {
    activeTtsJobs += 1;
  }
  try {
    return await fn();
  } finally {
    const next = ttsWaitQueue.shift();
    if (next) {
      next();
    } else {
      activeTtsJobs = Math.max(0, activeTtsJobs - 1);
    }
  }
}

/**
 * Linear, case-insensitive, same-name stack scanner that strips closed `<OS>`/`<Thought>`/`<Thinking>`
 * blocks and FAILS CLOSED on any unclosed, mismatched, or stray private block tag so internal
 * companion monologue can NEVER accidentally leak into TTS audio.
 */
function stripPrivateBlocksFailClosed(input: string): string {
  const tagRe = /<\s*(\/?)\s*(OS|Thought|Thinking)\b([^>]*)>/gi;
  const stack: string[] = [];
  let out = "";
  let cursor = 0;
  let match: RegExpExecArray | null;

  while ((match = tagRe.exec(input)) !== null) {
    const isClosing = match[1] === "/";
    const tagName = match[2].toLowerCase();
    const attrs = match[3] || "";
    const isSelfClosing = !isClosing && /\/\s*$/.test(attrs);
    if (!PRIVATE_BLOCK_TAGS.has(tagName)) continue;

    if (stack.length === 0) {
      out += input.slice(cursor, match.index);
    }
    cursor = tagRe.lastIndex;

    if (isSelfClosing) {
      continue;
    }
    if (!isClosing) {
      stack.push(tagName);
    } else {
      const top = stack.pop();
      if (top !== tagName) {
        throw new Error(
          "[EMA MiniMax TTS] Mismatched or stray private thought block tag; refusing synthesis (private_block_malformed).",
        );
      }
      if (stack.length === 0) {
        out += " ";
      }
    }
  }

  if (stack.length > 0) {
    throw new Error(
      "[EMA MiniMax TTS] Unclosed private thought block; refusing synthesis (private_block_unclosed).",
    );
  }
  out += input.slice(cursor);

  // Also reject truncated/incomplete private opening tags like `<OS` at end of string.
  if (/<\s*\/?\s*(?:OS|Thought|Thinking)\b/i.test(out)) {
    throw new Error(
      "[EMA MiniMax TTS] Malformed private thought block delimiter; refusing synthesis (private_block_malformed).",
    );
  }
  return out;
}

/**
 * Truncates text to `maxChars` code points WITHOUT splitting an official MiniMax `(tag)` token.
 */
function truncateTokenSafe(text: string, maxChars: number, allowOfficialTags: boolean): string {
  if (Array.from(text).length <= maxChars) return text;
  if (!allowOfficialTags) {
    return Array.from(text).slice(0, maxChars).join("").trim();
  }
  const tokenRe = /\([a-z-]+\)|[\s\S]/g;
  const out: string[] = [];
  let count = 0;
  let match: RegExpExecArray | null;
  while ((match = tokenRe.exec(text)) !== null) {
    const tok = match[0];
    const tokLen = Array.from(tok).length;
    if (count + tokLen > maxChars) {
      break;
    }
    out.push(tok);
    count += tokLen;
  }
  return out.join("").trim();
}

export function sanitizeTextForMiniMaxTts(
  rawText: string,
  options: { allowOfficialTags?: boolean; maxChars?: number } = {},
): string {
  if (typeof rawText !== "string") {
    throw new Error("[EMA MiniMax TTS] Input text must be a string.");
  }
  if (Buffer.byteLength(rawText, "utf8") > MAX_RAW_SANITIZE_BYTES) {
    throw new Error("[EMA MiniMax TTS] Raw text exceeds 16 KiB sanitization limit.");
  }

  const allowOfficialTags = options.allowOfficialTags !== false;
  const maxChars =
    typeof options.maxChars === "number" && Number.isInteger(options.maxChars) && options.maxChars > 0
      ? Math.min(options.maxChars, 2000)
      : DEFAULT_MINIMAX_TTS_MAX_CHARS;

  // 1. Fail-closed removal of internal companion monologue blocks.
  let text = stripPrivateBlocksFailClosed(rawText);

  // 2. Strip any remaining benign XML/HTML tags (e.g. <br/>).
  text = text.replace(/<\/?[a-zA-Z][^>]*>/g, " ");

  // 3. Strip Chinese/CJK full-width & bracketed stage directions: （...）, 【...】, [...]
  for (let pass = 0; pass < 3; pass++) {
    const next = text
      .replace(/（[^（）]*）/g, " ")
      .replace(/【[^【】]*】/g, " ")
      .replace(/\[[^\[\]]*\]/g, " ");
    if (next === text) break;
    text = next;
  }

  // 4. Handle ASCII parentheses: preserve official MiniMax vocal tags when allowed,
  // strip all other stage directions like `(轻笑)` or `(looks away)`.
  for (let pass = 0; pass < 3; pass++) {
    let changed = false;
    const next = text.replace(/\(([^()]*)\)/g, (_full, inner: string) => {
      const normalized = inner.trim().toLowerCase();
      if (allowOfficialTags && MINIMAX_OFFICIAL_SOUND_TAGS.has(normalized)) {
        return `(${normalized})`;
      }
      changed = true;
      return " ";
    });
    text = next;
    if (!changed) break;
  }

  // 5. Strip markdown code fences, unwrap bold/inline-code text, and strip single-asterisk stage actions.
  text = text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/\*\*([^*\n]+)\*\*/g, "$1")
    .replace(/(?<!\*)\*[^*\n]{1,60}\*(?!\*)/g, " ")
    .replace(/[#*_~|>]+/g, " ");

  // 6. Normalize whitespace and truncate cleanly without slicing official `(tag)` tokens.
  text = text.replace(/\s+/g, " ").trim();
  return truncateTokenSafe(text, maxChars, allowOfficialTags);
}

/**
 * Resolves the MiniMax API key from `apiKeyFile` (regular file <= 16 KiB, raw token or `.env`
 * lines with `MINIMAX_API_KEY` / `MINIMAX_PLAN_KEY`) or direct `apiKey`.
 * Never includes the file path or secret contents in thrown error messages.
 */
export function resolveMiniMaxTtsApiKey(
  cfg: Pick<EmaTtsConfig, "apiKey" | "apiKeyFile">,
): string {
  if (cfg.apiKeyFile) {
    const resolved = path.resolve(cfg.apiKeyFile);
    let fd: number | null = null;
    try {
      const flags =
        fs.constants.O_RDONLY |
        ((fs.constants as Record<string, number>).O_NOFOLLOW ?? 0) |
        ((fs.constants as Record<string, number>).O_NONBLOCK ?? 0);
      fd = fs.openSync(resolved, flags);
      const st = fs.fstatSync(fd);
      if (!st.isFile()) {
        throw new Error("[EMA TTS Config Panic] api_key_file must be a regular file.");
      }
      if (st.size > MAX_API_KEY_FILE_BYTES) {
        throw new Error("[EMA TTS Config Panic] api_key_file exceeds 16 KiB limit.");
      }
      const chunks: Buffer[] = [];
      let total = 0;
      const buf = Buffer.alloc(4096);
      while (true) {
        const n = fs.readSync(fd, buf, 0, buf.length, null);
        if (n === 0) break;
        total += n;
        if (total > MAX_API_KEY_FILE_BYTES) {
          throw new Error("[EMA TTS Config Panic] api_key_file exceeds 16 KiB limit.");
        }
        chunks.push(Buffer.from(buf.subarray(0, n)));
      }
      const raw = Buffer.concat(chunks, total).toString("utf8");
      const lines = raw
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l && !l.startsWith("#"));
      const kv = new Map<string, string>();
      for (const line of lines) {
        const eq = line.indexOf("=");
        if (eq > 0) {
          const k = line.slice(0, eq).trim().replace(/^export\s+/, "");
          let v = line.slice(eq + 1).trim();
          if (
            (v.startsWith('"') && v.endsWith('"')) ||
            (v.startsWith("'") && v.endsWith("'"))
          ) {
            v = v.slice(1, -1);
          }
          if (v) kv.set(k, v);
        }
      }
      if (kv.size > 0) {
        return (kv.get("MINIMAX_API_KEY") || kv.get("MINIMAX_PLAN_KEY") || "").trim();
      }
      return (lines[0] || "").trim();
    } catch (err) {
      if (err instanceof Error && err.message.startsWith("[EMA TTS Config Panic]")) {
        throw err;
      }
      throw new Error("[EMA TTS Config Panic] Unable to read senses.tts.api_key_file.");
    } finally {
      if (fd !== null) {
        try {
          fs.closeSync(fd);
        } catch {
          // Ignore close error
        }
      }
    }
  }
  return (cfg.apiKey || "").trim();
}

function validateOfficialMiniMaxEndpoint(rawUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error("[EMA TTS Config Panic] Invalid MiniMax TTS endpoint.");
  }
  if (
    parsed.username ||
    parsed.password ||
    parsed.port ||
    parsed.search ||
    parsed.hash ||
    parsed.protocol !== "https:"
  ) {
    throw new Error("[EMA TTS Config Panic] MiniMax TTS endpoint violates strict origin policy.");
  }
  const normalized = `${parsed.origin}${parsed.pathname}`;
  if (!ALLOWED_MINIMAX_ENDPOINTS.has(normalized)) {
    throw new Error("[EMA TTS Config Panic] Endpoint is not in official MiniMax T2A v2 allowlist.");
  }
  return normalized;
}

async function readResponseUtf8Bounded(res: Response, maxBytes: number): Promise<string> {
  const clHeader = res.headers.get("content-length");
  if (clHeader) {
    const parsedLen = Number(clHeader);
    if (Number.isFinite(parsedLen) && parsedLen > maxBytes) {
      await res.body?.cancel().catch(() => {});
      throw new Error("[EMA MiniMax TTS] Provider response exceeded maximum byte limit.");
    }
  }
  if (!res.body) {
    return "";
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new Error("[EMA MiniMax TTS] Provider response exceeded maximum byte limit.");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, total).toString("utf8");
}

function decodeHexAudioStrict(hex: string, maxHexChars: number): Uint8Array {
  if (typeof hex !== "string") {
    throw new Error("[EMA MiniMax TTS] Provider returned non-string audio payload.");
  }
  if (hex.length === 0) {
    throw new Error("[EMA MiniMax TTS] Provider returned empty audio payload.");
  }
  if (hex.length > maxHexChars) {
    throw new Error("[EMA MiniMax TTS] Provider audio payload exceeds maximum byte cap.");
  }
  if (hex.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(hex)) {
    throw new Error("[EMA MiniMax TTS] Provider returned invalid hex audio payload.");
  }
  const buf = Buffer.from(hex, "hex");
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
}

export interface MiniMaxTtsSynthesizerOptions {
  config: EmaTtsConfig;
  /** Optional official endpoint override (must still be in official MiniMax allowlist). */
  endpointUrl?: string;
  /** Optional fetch implementation override for unit tests / controlled transport. */
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export class MiniMaxTtsSynthesizer implements EmaTtsSynthesizer {
  readonly provider = "minimax";
  private readonly config: EmaTtsConfig;
  private readonly endpointUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private readonly cachedHasKey: boolean;

  constructor(options: MiniMaxTtsSynthesizerOptions) {
    this.config = options.config;
    this.endpointUrl = validateOfficialMiniMaxEndpoint(
      options.endpointUrl || DEFAULT_MINIMAX_T2A_URL,
    );
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_MINIMAX_TTS_TIMEOUT_MS;
    this.cachedHasKey = Boolean(this.tryResolveKey());
  }

  private tryResolveKey(): string {
    try {
      return resolveMiniMaxTtsApiKey(this.config);
    } catch {
      return "";
    }
  }

  get canSelectVoice(): boolean {
    return this.cachedHasKey;
  }

  get isConfigured(): boolean {
    return Boolean(this.cachedHasKey && this.config.voiceId.trim());
  }

  getPublicStatus(): EmaTtsPublicStatus {
    return {
      configured: this.isConfigured,
      provider: this.provider,
      model: this.config.model,
      voiceId: this.config.voiceId,
      speed: this.config.speed,
      pitch: this.config.pitch,
      volume: this.config.volume,
      allowOfficialTags: this.config.allowOfficialTags,
      maxChars: this.config.maxChars,
      silkSupported: true,
    };
  }

  async synthesize(req: EmaTtsSynthesizeRequest): Promise<EmaTtsSynthesizeResult> {
    // Pure local validation BEFORE acquiring a TTS concurrency slot or calling network!
    const apiKey = resolveMiniMaxTtsApiKey(this.config);
    if (!apiKey) {
      throw new Error("[EMA MiniMax TTS] API key is not configured (tts_unconfigured).");
    }

    const voiceId = (req.voiceId ?? this.config.voiceId).trim();
    if (!voiceId || voiceId.length > 128) {
      throw new Error("[EMA MiniMax TTS] Invalid or missing voice_id (invalid_voice_id).");
    }

    const outputFormat: EmaTtsOutputFormat = req.outputFormat ?? "silk";
    if (!MINIMAX_VALID_OUTPUT_FORMATS.has(outputFormat)) {
      throw new Error("[EMA MiniMax TTS] Invalid outputFormat (invalid_output_format).");
    }

    const emotion: EmaTtsEmotion = req.emotion ?? "auto";
    if (!MINIMAX_VALID_EMOTIONS.has(emotion)) {
      throw new Error("[EMA MiniMax TTS] Invalid emotion (invalid_emotion).");
    }

    const sanitizedText = sanitizeTextForMiniMaxTts(req.text, {
      allowOfficialTags: this.config.allowOfficialTags,
      maxChars: this.config.maxChars,
    });
    if (!sanitizedText) {
      throw new Error("[EMA MiniMax TTS] Text is empty after sanitization (empty_tts_text).");
    }

    const speed = req.speed ?? this.config.speed;
    const pitch = req.pitch ?? this.config.pitch;
    if (typeof speed !== "number" || !Number.isFinite(speed) || speed < 0.5 || speed > 2.0) {
      throw new Error("[EMA MiniMax TTS] speed must be a finite number in [0.5, 2.0].");
    }
    if (typeof pitch !== "number" || !Number.isInteger(pitch) || pitch < -12 || pitch > 12) {
      throw new Error("[EMA MiniMax TTS] pitch must be an integer in [-12, 12].");
    }

    return await withBoundedTtsSlot(async () => {
      const usePcm = outputFormat === "silk" || outputFormat === "pcm";
      const requestedSampleRate = usePcm ? 24_000 : 32_000;

      const voiceSetting: Record<string, unknown> = {
        voice_id: voiceId,
        speed,
        vol: this.config.volume,
        pitch,
      };
      if (emotion !== "auto") {
        voiceSetting.emotion = emotion;
      }

      const body: Record<string, unknown> = {
        model: this.config.model,
        text: sanitizedText,
        stream: false,
        output_format: "hex",
        voice_setting: voiceSetting,
        audio_setting: usePcm
          ? { sample_rate: requestedSampleRate, format: "pcm", channel: 1 }
          : { sample_rate: requestedSampleRate, bitrate: 128_000, format: "mp3", channel: 1 },
      };

      // An explicit single voice replaces the default blend for this request only.
      if (req.voiceId === undefined && this.config.timberWeights?.length) {
        body.timber_weights = this.config.timberWeights.map((tw) => ({
          voice_id: tw.voiceId,
          weight: tw.weight,
        }));
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);

      let rawJson: {
        base_resp?: { status_code?: number };
        data?: { audio?: string; status?: number };
        extra_info?: { audio_length?: number; audio_sample_rate?: number };
      };
      try {
        const res = await this.fetchImpl(this.endpointUrl, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${apiKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(body),
          redirect: "error",
          signal: controller.signal,
        });
        if (!res.ok) {
          // Do NOT read or forward provider error body (could echo credentials or untrusted data).
          await res.body?.cancel().catch(() => {});
          throw new Error(`[EMA MiniMax TTS] Provider HTTP error (http_${res.status}).`);
        }
        const rawText = await readResponseUtf8Bounded(res, MAX_MINIMAX_RESPONSE_BYTES);
        try {
          rawJson = JSON.parse(rawText) as typeof rawJson;
        } catch {
          throw new Error("[EMA MiniMax TTS] Provider returned malformed JSON (invalid_json).");
        }
      } catch (err) {
        if (err instanceof Error && err.message.startsWith("[EMA MiniMax TTS]")) {
          throw err;
        }
        const isAbort = err instanceof Error && err.name === "AbortError";
        throw new Error(
          isAbort
            ? "[EMA MiniMax TTS] Request timed out (tts_timeout)."
            : "[EMA MiniMax TTS] Network request failed (tts_network_error).",
        );
      } finally {
        clearTimeout(timer);
      }

      const statusCode = rawJson?.base_resp?.status_code;
      if (typeof statusCode === "number" && statusCode !== 0) {
        throw new Error(`[EMA MiniMax TTS] Provider rejected request (status_code=${statusCode}).`);
      }

      const audioHex = rawJson?.data?.audio;
      if (typeof audioHex !== "string" || !audioHex) {
        throw new Error("[EMA MiniMax TTS] Provider returned empty audio data.");
      }

      const reportedRate = rawJson?.extra_info?.audio_sample_rate;
      if (
        usePcm &&
        typeof reportedRate === "number" &&
        reportedRate > 0 &&
        reportedRate !== requestedSampleRate
      ) {
        throw new Error(
          `[EMA MiniMax TTS] Provider PCM sample_rate mismatch (expected ${requestedSampleRate}, got ${reportedRate}).`,
        );
      }

      const maxHexChars = usePcm ? MAX_PCM_24K_HEX_CHARS : MAX_MP3_HEX_CHARS;
      const rawBytes = decodeHexAudioStrict(audioHex, maxHexChars);

      if (outputFormat === "silk") {
        const encoded = await encodePcmToSilk(rawBytes, requestedSampleRate);
        return {
          provider: this.provider,
          model: this.config.model,
          voiceId,
          format: "silk",
          mimeType: "audio/silk",
          fileName: "voice.silk",
          bytes: encoded.data,
          durationMs: encoded.durationMs,
          sanitizedText,
          sampleRate: requestedSampleRate,
        };
      }

      if (rawBytes.byteLength > QQ_VOICE_MAX_BYTES) {
        throw new Error("[EMA MiniMax TTS] Synthesized audio exceeds 5 MiB limit.");
      }

      const durationMs =
        typeof rawJson?.extra_info?.audio_length === "number" && rawJson.extra_info.audio_length > 0
          ? rawJson.extra_info.audio_length
          : outputFormat === "pcm"
            ? Math.round((rawBytes.byteLength / (requestedSampleRate * 2)) * 1000)
            : 0;

      return {
        provider: this.provider,
        model: this.config.model,
        voiceId,
        format: outputFormat,
        mimeType: outputFormat === "mp3" ? "audio/mpeg" : "audio/pcm",
        fileName: outputFormat === "mp3" ? "voice.mp3" : "voice.pcm",
        bytes: rawBytes,
        durationMs,
        sanitizedText,
        sampleRate: requestedSampleRate,
      };
    });
  }
}

export function createMiniMaxTtsSynthesizer(
  options: MiniMaxTtsSynthesizerOptions,
): MiniMaxTtsSynthesizer {
  return new MiniMaxTtsSynthesizer(options);
}
