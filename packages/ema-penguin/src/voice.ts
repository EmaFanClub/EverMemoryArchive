import { randomUUID } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { EmaGlobalConfig } from "./project.js";
import type { EmaTtsSynthesizer } from "@prism-shadow/ema-cognition/senses/index.js";
import { publishedInstance } from "./paths.js";

import { parse } from "smol-toml";
import { updateEmaSensesSection } from "./project-write.js";

// Studio administers only its own service entry. Teacher can choose an
// individual voice, but never receives a credential or a file path.
function state(settings: Record<string, unknown>) {
  if (!Object.keys(settings).length) return { service: "missing" };
  const revision = settings.studio_setup;
  if (
    typeof revision === "string" && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(revision) &&
    settings.provider === "minimax" && typeof settings.api_key === "string" &&
    Object.keys(settings).every(k => ["provider", "studio_setup", "api_key"].includes(k))
  ) return { service: "linked", revision };
  return { service: "external" };
}

export function voiceStatus(path: string) {
  const { senses } = parse(readFileSync(path, "utf8")) as { senses?: { tts?: Record<string, unknown> } };
  return state(senses?.tts ?? {});
}

export function setVoiceService(path: string, action: "link" | "unlink", key: unknown, revision: unknown) {
  const link = action === "link";
  if (link && (typeof key !== "string" || !/^[A-Za-z0-9._~+/=-]{12,2048}$/.test(key)))
    return { stage: "invalid" } as const;
  const conflict = Error("stale_settings");
  const next = link ? { provider: "minimax", studio_setup: randomUUID(), api_key: key } : {};
  try {
    updateEmaSensesSection(path, "tts", prev => {
      const current = state(prev);
      if (link ? current.service !== "missing" :
        current.service !== "linked" || current.revision !== revision) throw conflict;
      return next;
    }, { chmod0600: true });
    return { stage: "saved", state: state(next) } as const;
  } catch (e) {
    if (e === conflict) return { stage: "stale" } as const;
    throw e;
  }
}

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

// Omitted: inspect. Null: inherit the service default, even if it is currently disabled.
export function toneSetting(cfg: EmaGlobalConfig, id: string, tts?: EmaTtsSynthesizer | null, change?: string | null) {
  const voice = studioVoice(cfg, id);
  if (!voice) return { ok: false, stage: "unmanaged" };
  const canSelectVoice = canSelectStudioVoice(tts);
  if (typeof change === "string" && !canSelectVoice) return { ok: false, stage: "not_configured" };
  const result = change === undefined ? { ok: true, stage: "status" } : voice.change(change ?? undefined);
  const selected = voice.read() ?? null;
  const configured = selected ? canSelectVoice : !!tts?.isConfigured;
  return { ...result, id, configured, canSelectVoice, selected };
}
