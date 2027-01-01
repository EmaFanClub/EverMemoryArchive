import { expect, it } from "vitest";
import { createSenseRuntime } from "../src/sense-runtime.js";

it("allows Studio voice selection without enabling QQ and revokes live settings", () => {
  let settings: Record<string, unknown> = { minimaxApiKey: "fixture-a" };
  const runtime = createSenseRuntime(() => settings);
  expect(runtime.getTtsSynthesizer()?.canSelectVoice).toBe(true);
  expect(runtime.getTtsSynthesizer()?.isConfigured).toBe(false);
  settings.ttsVoiceId = "voice-1";
  expect(runtime.status().ttsState).toBe("ready");
  expect(runtime.getWorldTtsSynthesizer()).toBeNull();
  settings.qqVoiceEnabled = true;
  expect(runtime.getWorldTtsSynthesizer()?.isConfigured).toBe(true);
  settings.ttsSpeed = "2";
  expect(runtime.getWorldTtsSynthesizer()).toBeNull();
  settings = {};
  expect(runtime.getTtsSynthesizer()).toBeNull();
  expect(runtime.status().state).toBe("disabled");
});

it("only transcribes after explicit opt-in with a public HTTPS endpoint", () => {
  const settings = { minimaxApiKey: "fixture-a", ttsVoiceId: "voice-1",
    sttEnabled: false, sttApiKey: "fixture-b", sttBaseUrl: "http://localhost" };
  const runtime = createSenseRuntime(() => settings);
  expect(runtime.getSttTranscriber()).toBeNull();
  settings.sttEnabled = true;
  expect(runtime.status()).toMatchObject({ ttsState: "ready", sttState: "invalid" });
  settings.sttBaseUrl = "https://transcribe.example.org/v1";
  expect(runtime.getSttTranscriber()?.isConfigured).toBe(true);
  expect(JSON.stringify(runtime.status())).not.toContain("fixture-");
  settings.sttEnabled = false;
  expect(runtime.getSttTranscriber()).toBeNull();
});
