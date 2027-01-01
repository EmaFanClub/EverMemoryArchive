import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { stringify } from "smol-toml";
import { expect, it, onTestFinished } from "vitest";
import { ensureEmaGlobalConfig, loadEmaGlobalConfig } from "../src/project.js";
import { updateEmaWorldSection } from "../src/project-write.js";
import { createSenseRuntime } from "../src/sense-runtime.js";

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

  const initial = fs.readFileSync(cfg.configPath, "utf8");
  let key: string | undefined;
  const senses = createSenseRuntime(cfg.configPath, () => key);
  expect(senses.refreshSensesFromConfig()).toBeNull();
  key = "only-in-server";
  expect(senses.refreshSensesFromConfig()).toMatchObject({ isConfigured: false, canSelectVoice: true });
  key = undefined;
  expect(senses.refreshSensesFromConfig()).toBeNull();
  expect(fs.readFileSync(cfg.configPath, "utf8")).toBe(initial);

  const tts = {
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
  };
  fs.appendFileSync(cfg.configPath, "\n" + stringify({ senses: { tts } }));
  // A project edit must keep existing credentials private, regardless of the section edited.
  updateEmaWorldSection(cfg.configPath, "web", () => ({ enabled: true }), { chmod0600: false });

  const reloaded = loadEmaGlobalConfig(cfg.configPath);
  expect(reloaded.senses?.tts?.voiceId).toBe("bela_dreamin_v1");
  key = "only-in-server";
  expect(senses.refreshSensesFromConfig()?.getPublicStatus()).toMatchObject({ configured: true, voiceId: tts.voice_id });
  if (process.platform !== "win32") {
    expect(fs.statSync(cfg.configPath).mode & 0o777).toBe(0o600);
  }

  // Stringified boolean or base_url must fail fast!
  const invalid = { ...tts, allow_official_tags: "false" };
  fs.writeFileSync(cfg.configPath, initial + "\n" + stringify({ senses: { tts: invalid } }));
  expect(() => loadEmaGlobalConfig(cfg.configPath)).toThrow(/allow_official_tags/);
  expect(senses.refreshSensesFromConfig()).toBeNull();

  const custom = { ...tts, base_url: "https://evil.example.com/v1/t2a_v2" };
  fs.writeFileSync(cfg.configPath, initial + "\n" + stringify({ senses: { tts: custom } }));
  expect(() => loadEmaGlobalConfig(cfg.configPath)).toThrow(/base_url/);
});

it("enforces 0600 on config.toml when senses.stt.api_key is saved", () => {
  const dir = makeTmpDir();
  const cfg = ensureEmaGlobalConfig({ dataRoot: dir });

  const stt = {
    provider: "openai-compatible",
    base_url: "https://api.openai.com/v1",
    api_key: "sk-stt-filemode-secret",
    model: "whisper-1",
    language: "zh",
  };
  fs.appendFileSync(cfg.configPath, "\n" + stringify({ senses: { stt } }));
  updateEmaWorldSection(cfg.configPath, "web", () => ({ enabled: true }));
  const mode = fs.statSync(cfg.configPath).mode & 0o777;
  if (process.platform !== "win32") {
    expect(mode).toBe(0o600);
  }
  const reloaded = loadEmaGlobalConfig(cfg.configPath);
  expect(reloaded.senses?.stt?.provider).toBe("openai-compatible");
  expect(reloaded.senses?.stt?.language).toBe("zh");

});
