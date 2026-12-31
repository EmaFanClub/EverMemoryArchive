/**
 * @prism-shadow/ema - Pure-Node Tencent SILK v3 Audio Codec Wrapper (`silk-wasm`)
 *
 * Encodes 16-bit signed little-endian mono PCM directly into QQ-compatible SILK v3
 * frames in pure WebAssembly (zero `ffmpeg` / native binary dependency).
 * Enforces strict pre-WASM input byte & duration limits (<= 60s, <= 5 MiB).
 */

import { decode, encode, getDuration, isSilk } from "silk-wasm";

export const QQ_VOICE_MAX_BYTES = 5 * 1024 * 1024;
export const DEFAULT_SILK_SAMPLE_RATE = 24_000;
export const MAX_SILK_DURATION_SEC = 60;
export const MAX_SILK_DURATION_MS = MAX_SILK_DURATION_SEC * 1000;

const SUPPORTED_SILK_SAMPLE_RATES = new Set([8000, 12000, 16000, 24000, 32000, 44100, 48000]);

export interface SilkEncodeResult {
  readonly data: Uint8Array;
  readonly durationMs: number;
}

export interface SilkDecodeResult {
  readonly data: Uint8Array;
  readonly durationMs: number;
}

export function isSilkBuffer(buf: Uint8Array): boolean {
  if (!(buf instanceof Uint8Array) || buf.byteLength < 10) return false;
  return isSilk(buf);
}

export function getSilkDurationMs(buf: Uint8Array): number {
  if (!isSilkBuffer(buf)) {
    throw new Error("[EMA SILK] Input buffer is not a valid SILK v3 stream.");
  }
  if (buf.byteLength > QQ_VOICE_MAX_BYTES) {
    throw new Error("[EMA SILK] Input SILK buffer exceeds 5 MiB limit.");
  }
  return getDuration(buf);
}

/**
 * Encodes raw 16-bit signed LE mono PCM bytes into Tencent SILK v3 format.
 * Enforces strict byte and duration caps BEFORE entering WebAssembly.
 */
export async function encodePcmToSilk(
  pcm: Uint8Array,
  sampleRate: number = DEFAULT_SILK_SAMPLE_RATE,
): Promise<SilkEncodeResult> {
  if (!(pcm instanceof Uint8Array) || pcm.byteLength === 0) {
    throw new Error("[EMA SILK] PCM input buffer must be non-empty.");
  }
  if (pcm.byteLength % 2 !== 0) {
    throw new Error(
      `[EMA SILK] PCM input byteLength (${pcm.byteLength}) must be even (16-bit signed LE samples).`,
    );
  }
  if (!Number.isInteger(sampleRate) || !SUPPORTED_SILK_SAMPLE_RATES.has(sampleRate)) {
    throw new Error("[EMA SILK] Unsupported PCM sampleRate.");
  }
  const maxPcmBytes = sampleRate * 2 * MAX_SILK_DURATION_SEC;
  if (pcm.byteLength > maxPcmBytes) {
    throw new Error(
      `[EMA SILK] PCM input exceeds maximum ${MAX_SILK_DURATION_SEC}s duration cap.`,
    );
  }

  const encoded = await encode(pcm, sampleRate);
  if (!encoded?.data || encoded.data.byteLength === 0 || !isSilk(encoded.data)) {
    throw new Error("[EMA SILK] Encoder produced an invalid SILK v3 payload.");
  }
  if (encoded.data.byteLength > QQ_VOICE_MAX_BYTES) {
    throw new Error("[EMA SILK] Encoded SILK voice exceeds QQ 5 MiB limit.");
  }
  const durationMs = Number.isFinite(encoded.duration)
    ? encoded.duration
    : getDuration(encoded.data);
  if (durationMs > MAX_SILK_DURATION_MS + 1000) {
    throw new Error("[EMA SILK] Encoded SILK voice exceeds maximum duration limit.");
  }
  return {
    data: encoded.data,
    durationMs,
  };
}

/**
 * Decodes a Tencent SILK v3 buffer back into raw 16-bit signed LE mono PCM bytes.
 * Enforces both compressed byte cap and decoded duration/frame cap BEFORE entering WASM.
 */
export async function decodeSilkToPcm(
  silk: Uint8Array,
  sampleRate: number = DEFAULT_SILK_SAMPLE_RATE,
): Promise<SilkDecodeResult> {
  if (!isSilkBuffer(silk)) {
    throw new Error("[EMA SILK] Input buffer is not a valid SILK v3 stream.");
  }
  if (silk.byteLength > QQ_VOICE_MAX_BYTES) {
    throw new Error("[EMA SILK] SILK input buffer exceeds 5 MiB limit.");
  }
  if (!Number.isInteger(sampleRate) || !SUPPORTED_SILK_SAMPLE_RATES.has(sampleRate)) {
    throw new Error("[EMA SILK] Unsupported target sampleRate.");
  }
  const durationMs = getDuration(silk);
  if (!Number.isFinite(durationMs) || durationMs <= 0 || durationMs > MAX_SILK_DURATION_MS) {
    throw new Error(
      `[EMA SILK] SILK stream duration (${durationMs}ms) exceeds safe ${MAX_SILK_DURATION_SEC}s decode cap.`,
    );
  }
  const decoded = await decode(silk, sampleRate);
  return {
    data: decoded.data,
    durationMs: decoded.duration,
  };
}

/**
 * Wraps raw 16-bit signed little-endian mono PCM bytes in a standard 44-byte RIFF/WAVE header.
 */
export function encodePcmToWav(
  pcm: Uint8Array,
  sampleRate: number = DEFAULT_SILK_SAMPLE_RATE,
): Buffer {
  if (!(pcm instanceof Uint8Array) || pcm.byteLength === 0 || pcm.byteLength % 2 !== 0) {
    throw new Error("[EMA SILK] PCM buffer must be non-empty 16-bit LE samples.");
  }
  if (!Number.isInteger(sampleRate) || !SUPPORTED_SILK_SAMPLE_RATES.has(sampleRate)) {
    throw new Error("[EMA SILK] Unsupported WAV sampleRate.");
  }
  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = sampleRate * numChannels * (bitsPerSample / 8);
  const blockAlign = numChannels * (bitsPerSample / 8);
  const dataSize = pcm.byteLength;
  const header = Buffer.alloc(44);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + dataSize, 4);
  header.write("WAVE", 8, "ascii");
  header.write("fmt ", 12, "ascii");
  header.writeUInt32LE(16, 16); // PCM subchunk size
  header.writeUInt16LE(1, 20); // PCM audio format
  header.writeUInt16LE(numChannels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write("data", 36, "ascii");
  header.writeUInt32LE(dataSize, 40);
  return Buffer.concat([header, Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength)]);
}

/**
 * Decodes a Tencent SILK v3 stream directly into a playable RIFF/WAVE buffer (pure WASM, zero ffmpeg).
 */
export async function decodeSilkToWav(
  silk: Uint8Array,
  sampleRate: number = DEFAULT_SILK_SAMPLE_RATE,
): Promise<{ wav: Buffer; durationMs: number; sampleRate: number }> {
  const decoded = await decodeSilkToPcm(silk, sampleRate);
  const wav = encodePcmToWav(decoded.data, sampleRate);
  return {
    wav,
    durationMs: decoded.durationMs,
    sampleRate,
  };
}
