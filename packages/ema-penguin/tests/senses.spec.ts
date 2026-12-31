import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { ensureEmaGlobalConfig, loadEmaGlobalConfig } from "../src/project.js";
import { updateEmaSensesSection } from "../src/project-write.js";

function makeTmpDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ema-senses-config-"));
  onTestFinished(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

it("enforces 0600 automatically when secrets exist and rejects coerced config types or base_url", () => {
  const dir = makeTmpDir();
  const cfg = ensureEmaGlobalConfig({
    dataRoot: dir,
    emaDataDir: path.join(dir, "ema"),
  });

  // Even if caller passes chmod0600: false, api_key forces 0600 automatically!
  updateEmaSensesSection(
    cfg.configPath,
    "tts",
    () => ({
      provider: "minimax",
      api_key: "sk-test-only-key",
      model: "speech-2.8-hd",
      voice_id: "bela_dreamin_v1",
      speed: 1.02,
      pitch: 0,
      volume: 1,
      allow_official_tags: true,
      max_chars: 400,
      timber_weights: [{ voice_id: "bela_dreamin_v1", weight: 100 }],
    }),
    { chmod0600: false },
  );

  const reloaded = loadEmaGlobalConfig(cfg.configPath);
  expect(reloaded.senses?.tts?.voiceId).toBe("bela_dreamin_v1");
  if (process.platform !== "win32") {
    expect(fs.statSync(cfg.configPath).mode & 0o777).toBe(0o600);
  }

  // Stringified boolean or base_url must fail fast!
  updateEmaSensesSection(cfg.configPath, "tts", (prev) => ({
    ...prev,
    allow_official_tags: "false",
  }));
  expect(() => loadEmaGlobalConfig(cfg.configPath)).toThrow(/allow_official_tags/);

  updateEmaSensesSection(cfg.configPath, "tts", (prev) => ({
    ...prev,
    allow_official_tags: true,
    base_url: "https://evil.example.com/v1/t2a_v2",
  }));
  expect(() => loadEmaGlobalConfig(cfg.configPath)).toThrow(/base_url/);
});

it("enforces 0600 on config.toml when senses.stt.api_key is saved", () => {
  const dir = makeTmpDir();
  const cfg = ensureEmaGlobalConfig({ dataRoot: dir });

  updateEmaSensesSection(cfg.configPath, "stt", () => ({
    provider: "openai-compatible",
    base_url: "https://api.openai.com/v1",
    api_key: "sk-stt-filemode-secret",
    model: "whisper-1",
    language: "zh",
  }));
  const mode = fs.statSync(cfg.configPath).mode & 0o777;
  if (process.platform !== "win32") {
    expect(mode).toBe(0o600);
  }
  const reloaded = loadEmaGlobalConfig(cfg.configPath);
  expect(reloaded.senses?.stt?.provider).toBe("openai-compatible");
  expect(reloaded.senses?.stt?.language).toBe("zh");

});
