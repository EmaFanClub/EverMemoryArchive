import { randomUUID } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { EmaGlobalConfig } from "@prism-shadow/ema-penguin/project.js";
import type { EmaTtsSynthesizer } from "@prism-shadow/ema-cognition/senses/index.js";
import { publishedInstance } from "../personas/persona-store.js";

// Default availability remains independent of a selection on a single companion.
export function canSelectStudioVoice(tts?: EmaTtsSynthesizer | null) {
  return tts?.provider === "minimax" &&
    ("canSelectVoice" in tts ? tts.canSelectVoice === true : tts.isConfigured);
}

// A provider voice ID, never a URL, config fragment, key or arbitrary TTS options.
const valid = (value: string, cfg: EmaGlobalConfig) =>
  /^[a-zA-Z0-9][a-zA-Z0-9_. ()-]{0,127}$/.test(value) && value === value.trim() &&
  !/^(sk[-_]|bearer )/i.test(value) && value !== cfg.senses?.tts?.apiKey;

// Keep private host settings out of character exports. Reusing an ID after deleting
// a companion must not assign the new companion its predecessor's voice.
export function studioVoice(cfg: EmaGlobalConfig, id: string) {
  const instance = publishedInstance(cfg.personasDir, id);
  if (!instance) return;
  const base = resolve(dirname(cfg.configPath), "studio-voices");
  const path = join(base, id + "-" + instance);
  const check = () => {
    if (realpathSync(base) !== base) throw Error("invalid_binding");
  };
  function read() {
    if (!lstatSync(base, { throwIfNoEntry: false })) return;
    check();
    const st = lstatSync(path, { throwIfNoEntry: false });
    if (!st) return;
    if (!st.isFile() || st.size > 128 || st.nlink !== 1) throw Error("invalid_binding");
    const value = readFileSync(path, "utf8");
    if (!valid(value, cfg)) throw Error("invalid_voice");
    return value;
  }
  function change(value?: string) {
    if (value !== undefined && !valid(value, cfg)) return { ok: false, stage: "invalid_voice" };
    if (read() === value) return { ok: true, stage: "unchanged" };
    if (value === undefined) unlinkSync(path);
    else {
      mkdirSync(base, { recursive: true, mode: 0o700 });
      check();
      const tmp = path + "." + randomUUID();
      writeFileSync(tmp, value, { mode: 0o600, flag: "wx" });
      renameSync(tmp, path);
    }
    return read() === value
      ? { ok: true, stage: value ? "selected" : "inherited" }
      : { ok: false, stage: "unverified" };
  }
  return { read, change };
}
