/**
 * @prism-shadow/ema - Inbound Audio / SILK v3 Decoder & OpenAI-Compatible STT Sense
 *
 * Security & operational guarantees:
 * - Pure-Node SILK v3 -> WAV decoding via `silk-wasm` (zero `ffmpeg` dependency, <= 5 MiB, <= 60s).
 * - Strict SSRF guard on external STT endpoints (clean HTTPS port 443 via `validatePublicHttpsFeedUrl`,
 *   `redirect: "error"`, bounded timeout & 256 KiB response byte cap, max-2 concurrency semaphore).
 * - Never exposes raw provider API keys or upstream error bodies in public status or exceptions.
 */

import fs from "node:fs";
import path from "node:path";
import {
  postHttpsPublicPinned,
  validatePublicHttpsFeedUrl,
  type PublicDnsLookupFn,
} from "../activities/net-guard.js";
import {
  DEFAULT_SILK_SAMPLE_RATE,
  QQ_VOICE_MAX_BYTES,
  decodeSilkToWav,
  isSilkBuffer,
} from "./silk.js";
import type {
  EmaSttConfig,
  EmaSttPublicStatus,
  EmaSttTranscribeRequest,
  EmaSttTranscribeResult,
  EmaSttTranscriber,
} from "./types.js";

export const DEFAULT_STT_MODEL = "whisper-1";
export const DEFAULT_STT_TIMEOUT_MS = 15_000;
export const MAX_STT_RESPONSE_BYTES = 256 * 1024;
export const MAX_STT_TRANSCRIPT_CHARS = 2000;
export const MAX_STT_CONCURRENCY = 2;
export const MAX_STT_QUEUE = 8;

const SUPPORTED_NON_SILK_AUDIO_MIMES = new Set([
  "audio/wav",
  "audio/x-wav",
  "audio/mpeg",
  "audio/mp3",
  "audio/ogg",
  "audio/mp4",
  "audio/m4a",
  "audio/webm",
  "audio/amr",
]);

function parseWavDurationMs(bytes: Uint8Array): number | undefined {
  if (bytes.byteLength < 44) return undefined;
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (buf.subarray(0, 4).toString("ascii") !== "RIFF" || buf.subarray(8, 12).toString("ascii") !== "WAVE") {
    return undefined;
  }
  let offset = 12;
  let byteRate = 0;
  let dataSize = 0;
  while (offset + 8 <= buf.byteLength) {
    const chunkId = buf.subarray(offset, offset + 4).toString("ascii");
    const chunkSize = buf.readUInt32LE(offset + 4);
    const dataStart = offset + 8;
    if (dataStart + chunkSize > buf.byteLength) break;
    if (chunkId === "fmt " && chunkSize >= 16) {
      byteRate = buf.readUInt32LE(dataStart + 8);
    } else if (chunkId === "data") {
      dataSize = chunkSize;
    }
    offset = dataStart + chunkSize + (chunkSize % 2);
  }
  if (byteRate > 0 && dataSize > 0) {
    return Math.round((dataSize / byteRate) * 1000);
  }
  return undefined;
}

export interface DecodedInboundAudio {
  readonly bytes: Uint8Array;
  readonly mimeType: string;
  readonly fileName: string;
  readonly durationMs?: number;
  readonly decodedFromSilk: boolean;
}

/**
 * Inspects inbound audio bytes. If the payload is Tencent SILK v3 (common on QQ/WeChat),
 * decodes it in pure WASM into a standard 24 kHz mono RIFF/WAVE buffer with exact duration.
 * Works 100% offline with zero external API keys required.
 */
export async function inspectOrDecodeInboundAudio(
  bytes: Uint8Array,
  options?: { mimeType?: string; fileName?: string },
): Promise<DecodedInboundAudio> {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength === 0) {
    throw new Error("[EMA STT] Audio payload must be non-empty.");
  }
  if (bytes.byteLength > QQ_VOICE_MAX_BYTES) {
    throw new Error("[EMA STT] Audio payload exceeds 5 MiB limit.");
  }
  if (isSilkBuffer(bytes)) {
    const decoded = await decodeSilkToWav(bytes, DEFAULT_SILK_SAMPLE_RATE);
    return {
      bytes: decoded.wav,
      mimeType: "audio/wav",
      fileName: "voice.wav",
      durationMs: decoded.durationMs,
      decodedFromSilk: true,
    };
  }
  const wavDurationMs = parseWavDurationMs(bytes);
  const mime =
    wavDurationMs !== undefined
      ? "audio/wav"
      : (options?.mimeType || "audio/ogg").split(";")[0].trim().toLowerCase() || "audio/ogg";
  if (!SUPPORTED_NON_SILK_AUDIO_MIMES.has(mime)) {
    throw new Error("[EMA STT] Unsupported inbound audio MIME type.");
  }
  const extByMime: Record<string, string> = {
    "audio/wav": ".wav",
    "audio/x-wav": ".wav",
    "audio/mpeg": ".mp3",
    "audio/mp3": ".mp3",
    "audio/ogg": ".ogg",
    "audio/mp4": ".m4a",
    "audio/m4a": ".m4a",
    "audio/webm": ".webm",
    "audio/amr": ".amr",
  };
  const safeName = options?.fileName
    ? path.basename(options.fileName).replace(/[^a-zA-Z0-9._-]/g, "_")
    : `voice${extByMime[mime] || ".ogg"}`;
  return {
    bytes,
    mimeType: mime,
    fileName: safeName,
    ...(wavDurationMs !== undefined ? { durationMs: wavDurationMs } : {}),
    decodedFromSilk: false,
  };
}

let activeSttCalls = 0;
const sttWaiters: Array<() => void> = [];

async function withSttConcurrencySlot<T>(fn: () => Promise<T>): Promise<T> {
  if (activeSttCalls >= MAX_STT_CONCURRENCY) {
    if (sttWaiters.length >= MAX_STT_QUEUE) {
      throw new Error("[EMA STT] Concurrency queue full.");
    }
    await new Promise<void>((resolve) => sttWaiters.push(resolve));
    // Direct slot handoff: activeSttCalls remained reserved for this waiter.
  } else {
    activeSttCalls += 1;
  }
  try {
    return await fn();
  } finally {
    const next = sttWaiters.shift();
    if (next) {
      // Hand off the active slot directly to the next queued waiter without releasing.
      next();
    } else {
      activeSttCalls = Math.max(0, activeSttCalls - 1);
    }
  }
}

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

function resolveSttApiKey(cfg: EmaSttConfig): string | null {
  if (typeof cfg.apiKey === "string" && cfg.apiKey.trim()) {
    return cfg.apiKey.trim();
  }
  if (typeof cfg.apiKeyFile === "string" && cfg.apiKeyFile.trim()) {
    const filePath = cfg.apiKeyFile.trim();
    let fd: number | null = null;
    try {
      const flags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0);
      fd = fs.openSync(filePath, flags);
      const st = fs.fstatSync(fd);
      if (!st.isFile() || st.size <= 0 || st.size > 4096) return null;
      const buf = Buffer.alloc(st.size);
      const bytesRead = fs.readSync(fd, buf, 0, st.size, 0);
      const content = buf.subarray(0, bytesRead).toString("utf8").trim();
      return content || null;
    } catch {
      return null;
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
  return null;
}

function sanitizeTranscript(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const cleaned = raw
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const chars = Array.from(cleaned);
  return chars.length > MAX_STT_TRANSCRIPT_CHARS
    ? chars.slice(0, MAX_STT_TRANSCRIPT_CHARS).join("")
    : cleaned;
}

export class OpenAICompatibleSttTranscriber implements EmaSttTranscriber {
  public readonly provider = "openai-compatible";
  private readonly cfg: EmaSttConfig;
  private readonly endpointUrl: string | null;
  private readonly apiKey: string | null;
  private readonly customFetchImpl?: typeof fetch;
  private readonly lookupImpl?: PublicDnsLookupFn;

  constructor(
    cfg: EmaSttConfig,
    options?: { fetchImpl?: typeof fetch; lookupImpl?: PublicDnsLookupFn },
  ) {
    this.cfg = cfg;
    this.customFetchImpl = options?.fetchImpl;
    this.lookupImpl = options?.lookupImpl;
    this.apiKey = resolveSttApiKey(cfg);
    let url: string | null = null;
    try {
      url = cfg.baseUrl ? validateSttEndpointUrl(cfg.baseUrl) : null;
    } catch {
      url = null;
    }
    this.endpointUrl = url;
  }

  get isConfigured(): boolean {
    return Boolean(this.apiKey && this.endpointUrl);
  }

  getPublicStatus(): EmaSttPublicStatus {
    return {
      configured: this.isConfigured,
      provider: this.provider,
      model: this.cfg.model || DEFAULT_STT_MODEL,
      language: this.cfg.language?.trim() || null,
      silkDecodeSupported: true,
    };
  }

  async transcribe(req: EmaSttTranscribeRequest): Promise<EmaSttTranscribeResult> {
    if (!this.isConfigured || !this.endpointUrl || !this.apiKey) {
      throw new Error("[EMA STT] STT transcriber is not configured.");
    }
    return withSttConcurrencySlot(async () => {
      const prepared = await inspectOrDecodeInboundAudio(req.bytes, {
        mimeType: req.mimeType,
        fileName: req.fileName,
      });
      const effectiveDurationMs = prepared.durationMs ?? req.durationMs;
      const maxSec = this.cfg.maxDurationSec ?? 60;
      if (effectiveDurationMs && effectiveDurationMs > maxSec * 1000) {
        throw new Error(`[EMA STT] Audio duration exceeds ${maxSec}s limit.`);
      }
      const form = new FormData();
      const blob = new Blob([new Uint8Array(prepared.bytes)], { type: prepared.mimeType });
      form.append("file", blob, prepared.fileName);
      form.append("model", this.cfg.model || DEFAULT_STT_MODEL);
      const lang = req.language?.trim() || this.cfg.language?.trim();
      if (lang) form.append("language", lang);

      const timeoutMs = Math.max(2000, Math.min(60_000, this.cfg.timeoutMs ?? DEFAULT_STT_TIMEOUT_MS));
      let rawText: string;
      if (this.customFetchImpl) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        try {
          const res = await this.customFetchImpl(this.endpointUrl!, {
            method: "POST",
            headers: {
              Authorization: `Bearer ${this.apiKey!}`,
            },
            body: form,
            redirect: "error",
            signal: controller.signal,
          });
          if (!res.ok) {
            await res.body?.cancel().catch(() => {});
            throw new Error(`[EMA STT] Provider returned HTTP ${res.status}.`);
          }
          const cl = res.headers.get("content-length");
          if (cl && Number(cl) > MAX_STT_RESPONSE_BYTES) {
            await res.body?.cancel().catch(() => {});
            throw new Error("[EMA STT] Provider response exceeded 256 KiB limit.");
          }
          if (!res.body) {
            throw new Error("[EMA STT] Provider returned empty body.");
          }
          const reader = res.body.getReader();
          const chunks: Uint8Array[] = [];
          let total = 0;
          try {
            while (true) {
              const { done, value } = await reader.read();
              if (done) break;
              if (!value) continue;
              if (value.byteLength > MAX_STT_RESPONSE_BYTES - total) {
                await reader.cancel().catch(() => {});
                throw new Error("[EMA STT] Provider response exceeded 256 KiB limit.");
              }
              total += value.byteLength;
              chunks.push(value);
            }
          } finally {
            reader.releaseLock();
          }
          rawText = Buffer.concat(chunks, total).toString("utf8");
        } finally {
          clearTimeout(timer);
        }
      } else {
        const encodedForm = new Response(form);
        const contentType = encodedForm.headers.get("content-type") || "multipart/form-data";
        const bodyBuf = Buffer.from(await encodedForm.arrayBuffer());
        try {
          rawText = await postHttpsPublicPinned(this.endpointUrl!, {
            body: bodyBuf,
            headers: {
              Authorization: `Bearer ${this.apiKey!}`,
              "Content-Type": contentType,
            },
            timeoutMs,
            maxBytes: MAX_STT_RESPONSE_BYTES,
            lookupImpl: this.lookupImpl,
          });
        } catch (err) {
          const code = err instanceof Error ? err.message : "";
          if (code === "FEED_TOO_LARGE") {
            throw new Error("[EMA STT] Provider response exceeded 256 KiB limit.");
          }
          if (code === "FEED_TIMEOUT") {
            throw new Error("[EMA STT] Provider request timed out.");
          }
          if (/^HTTP_\d{3}$/.test(code)) {
            throw new Error(`[EMA STT] Provider returned HTTP ${code.slice(5)}.`);
          }
          if (
            code.startsWith("SSRF_") ||
            code.startsWith("REDIRECT_DISALLOWED_") ||
            code === "DNS_RESOLUTION_EMPTY"
          ) {
            throw new Error("[EMA STT] Provider request blocked by network policy.");
          }
          throw new Error("[EMA STT] Provider request failed.");
        }
      }
      let parsed: { text?: unknown };
      try {
        parsed = JSON.parse(rawText) as { text?: unknown };
      } catch {
        throw new Error("[EMA STT] Provider returned invalid JSON.");
      }
      const transcript = sanitizeTranscript(parsed.text);
      return {
        provider: this.provider,
        model: this.cfg.model || DEFAULT_STT_MODEL,
        transcript,
        ...(effectiveDurationMs ? { durationMs: effectiveDurationMs } : {}),
        decodedFromSilk: prepared.decodedFromSilk,
      };
    });
  }
}

export function createSttTranscriber(
  cfg: EmaSttConfig | undefined,
  options?: { fetchImpl?: typeof fetch; lookupImpl?: PublicDnsLookupFn },
): EmaSttTranscriber | null {
  if (!cfg) return null;
  if (cfg.provider === "openai-compatible") {
    return new OpenAICompatibleSttTranscriber(cfg, options);
  }
  return null;
}
