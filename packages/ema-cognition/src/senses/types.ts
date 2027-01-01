/**
 * @prism-shadow/ema - Senses Contracts (TTS, ASR, Vision, Avatar)
 *
 * Keeps secret credentials strictly server-side so sandboxed companion agents
 * can speak/hear via router actions without ever reading provider API keys.
 */

export type EmaTtsEmotion = "auto" | "happy" | "calm" | "sad" | "surprised" | "angry";

export type EmaTtsOutputFormat = "silk" | "pcm" | "mp3";

export interface EmaTtsTimberWeight {
  readonly voiceId: string;
  readonly weight: number;
}

export interface EmaTtsConfig {
  readonly provider: "minimax";
  readonly apiKey?: string;
  readonly model: string;
  readonly voiceId: string;
  readonly timberWeights?: ReadonlyArray<EmaTtsTimberWeight>;
  readonly speed: number;
  readonly pitch: number;
  readonly volume: number;
  readonly allowOfficialTags: boolean;
  readonly maxChars: number;
}

export interface EmaSttConfig {
  readonly provider: "openai-compatible";
  readonly apiKey?: string;
  readonly baseUrl: string;
  readonly model: string;
  readonly language?: string;
  readonly timeoutMs?: number;
  readonly maxDurationSec?: number;
}

export interface EmaSttTranscribeRequest {
  readonly bytes: Uint8Array;
  readonly mimeType?: string;
  readonly fileName?: string;
  readonly language?: string;
  readonly durationMs?: number;
}

export interface EmaSttTranscribeResult {
  readonly provider: string;
  readonly model: string;
  readonly transcript: string;
  readonly durationMs?: number;
  readonly decodedFromSilk: boolean;
}

export interface EmaSttPublicStatus {
  readonly configured: boolean;
  readonly provider: string;
  readonly model: string;
  readonly language: string | null;
  readonly silkDecodeSupported: boolean;
}

export interface EmaSttTranscriber {
  readonly provider: string;
  readonly isConfigured: boolean;
  getPublicStatus(): EmaSttPublicStatus;
  transcribe(req: EmaSttTranscribeRequest): Promise<EmaSttTranscribeResult>;
}

export interface EmaTtsSynthesizeRequest {
  readonly text: string;
  readonly emotion?: EmaTtsEmotion;
  readonly voiceId?: string;
  readonly speed?: number;
  readonly pitch?: number;
  readonly outputFormat?: EmaTtsOutputFormat;
}

export interface EmaTtsSynthesizeResult {
  readonly provider: string;
  readonly model: string;
  readonly voiceId: string;
  readonly format: EmaTtsOutputFormat;
  readonly mimeType: string;
  readonly fileName: string;
  readonly bytes: Uint8Array;
  readonly durationMs: number;
  readonly sanitizedText: string;
  readonly sampleRate: number;
}

/**
 * Secret-free public status returned by `/world/senses/status`.
 * Never includes `apiKey`, raw credential paths, or provider error bodies.
 */
export interface EmaTtsPublicStatus {
  readonly configured: boolean;
  readonly provider: string;
  readonly model: string;
  readonly voiceId: string;
  readonly speed: number;
  readonly pitch: number;
  readonly volume: number;
  readonly allowOfficialTags: boolean;
  readonly maxChars: number;
  readonly silkSupported: boolean;
}

export interface EmaTtsSynthesizer {
  readonly provider: string;
  readonly isConfigured: boolean;
  getPublicStatus(): EmaTtsPublicStatus;
  synthesize(req: EmaTtsSynthesizeRequest): Promise<EmaTtsSynthesizeResult>;
}

export type EmaSenseHealthState = "ready" | "disabled" | "invalid";

export interface EmaSensesPublicStatus {
  readonly state: EmaSenseHealthState;
  readonly ttsState: EmaSenseHealthState;
  readonly sttState: EmaSenseHealthState;
  readonly tts: EmaTtsPublicStatus | null;
  readonly stt: EmaSttPublicStatus | null;
}
