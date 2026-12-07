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

export interface EmaSensesConfig {
  readonly tts?: EmaTtsConfig;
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
  readonly tts: EmaTtsPublicStatus | null;
}

export class EmaSenseRegistry {
  private tts: EmaTtsSynthesizer | null = null;
  private state: EmaSenseHealthState = "disabled";

  setTts(synthesizer: EmaTtsSynthesizer | null, state?: EmaSenseHealthState): void {
    this.tts = synthesizer;
    if (state) {
      this.state = state;
    } else if (!synthesizer) {
      this.state = "disabled";
    } else {
      this.state = synthesizer.isConfigured ? "ready" : "disabled";
    }
  }

  getTts(): EmaTtsSynthesizer | null {
    return this.tts;
  }

  getState(): EmaSenseHealthState {
    return this.state;
  }

  getPublicStatus(): EmaSensesPublicStatus {
    return {
      state: this.state,
      tts: this.tts ? this.tts.getPublicStatus() : null,
    };
  }
}
