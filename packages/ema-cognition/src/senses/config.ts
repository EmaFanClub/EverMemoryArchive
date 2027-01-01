import { validatePublicHttpsFeedUrl } from "@prism-shadow/ema-world/public-url.js";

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
