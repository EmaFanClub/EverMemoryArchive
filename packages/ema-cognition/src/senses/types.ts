/**
 * @prism-shadow/ema - Senses Contracts (TTS, ASR, Vision, Avatar)
 *
 * Aligns with `ema-specs/specs/extensions.vil` (`UseEmaPlugin.senses` / `EmaSenseRegistry`).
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
  readonly apiKeyFile?: string;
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
  readonly apiKeyFile?: string;
  readonly baseUrl: string;
  readonly model: string;
  readonly language?: string;
  readonly timeoutMs?: number;
  readonly maxDurationSec?: number;
}

export interface EmaSensesConfig {
  readonly tts?: EmaTtsConfig;
  readonly stt?: EmaSttConfig;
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

export class EmaSenseRegistry {
  private tts: EmaTtsSynthesizer | null = null;
  private stt: EmaSttTranscriber | null = null;
  private ttsState: EmaSenseHealthState = "disabled";
  private sttState: EmaSenseHealthState = "disabled";
  private configInvalid = false;

  private deriveAggregateState(): EmaSenseHealthState {
    if (this.configInvalid || this.ttsState === "invalid" || this.sttState === "invalid") {
      return "invalid";
    }
    if (this.ttsState === "ready" || this.sttState === "ready") {
      return "ready";
    }
    return "disabled";
  }

  /**
   * Atomically publishes a full TTS + STT snapshot so one disabled sense never overwrites
   * the healthy state of another sense.
   */
  setSnapshot(snapshot: {
    tts: EmaTtsSynthesizer | null;
    ttsState: EmaSenseHealthState;
    stt: EmaSttTranscriber | null;
    sttState: EmaSenseHealthState;
    configInvalid?: boolean;
  }): void {
    this.tts = snapshot.tts;
    this.ttsState = snapshot.ttsState;
    this.stt = snapshot.stt;
    this.sttState = snapshot.sttState;
    this.configInvalid = Boolean(snapshot.configInvalid);
  }

  setTts(synthesizer: EmaTtsSynthesizer | null, state?: EmaSenseHealthState): void {
    this.tts = synthesizer;
    this.ttsState = state ?? (synthesizer?.isConfigured ? "ready" : "disabled");
    if (this.ttsState !== "invalid" && this.sttState !== "invalid") {
      this.configInvalid = false;
    }
  }

  getTts(): EmaTtsSynthesizer | null {
    return this.tts;
  }

  setStt(transcriber: EmaSttTranscriber | null, state?: EmaSenseHealthState): void {
    this.stt = transcriber;
    this.sttState = state ?? (transcriber?.isConfigured ? "ready" : "disabled");
    if (this.ttsState !== "invalid" && this.sttState !== "invalid") {
      this.configInvalid = false;
    }
  }

  getStt(): EmaSttTranscriber | null {
    return this.stt;
  }

  getState(): EmaSenseHealthState {
    return this.deriveAggregateState();
  }

  getPublicStatus(): EmaSensesPublicStatus {
    return {
      state: this.deriveAggregateState(),
      ttsState: this.ttsState,
      sttState: this.sttState,
      tts: this.tts ? this.tts.getPublicStatus() : null,
      stt: this.stt ? this.stt.getPublicStatus() : null,
    };
  }
}
