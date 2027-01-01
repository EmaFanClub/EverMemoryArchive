import { hash, randomUUID } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { EmaGlobalConfig } from "./project.js";
import { sanitizeTextForMiniMaxTts, type EmaTtsSynthesizer } from "@prism-shadow/ema-cognition/senses/index.js";
import { isStudioSource, deliveryStyle, isDelivery } from "@prism-shadow/ema-transcript/bubble.js";
import { ActorReader, type ActorStoreMessage } from "@prism-shadow/ema-transcript/reader.js";
import { publishedInstance } from "./paths.js";

import { parse } from "smol-toml";
import { updateEmaSensesSection } from "./project-write.js";

const styles = {
  joy: { emotion: "happy", tempo: 1.04 },
  care: { emotion: "calm", tempo: 0.98 },
  sadness: { emotion: "sad", tempo: 0.97 },
  surprise: { emotion: "surprised", tempo: 1.03 },
  anger: { emotion: "angry", tempo: 1 },
} as const;

export function voiceDelivery(cue: unknown, baseSpeed: number) {
  if (!isDelivery(cue) || !Number.isFinite(baseSpeed)) return {};
  const { emotion, tempo } = styles[deliveryStyle(cue)];
  const relative = cue.endsWith(".soft") ? tempo * 0.96 : tempo;
  return { emotion, speed: Math.max(0.5, Math.min(2, Math.round(baseSpeed * relative * 100) / 100)) };
}

// Read one committed reply; never synthesize request text, private thoughts or actions.
export async function synthesizeBubble(
  cfg: EmaGlobalConfig, id: string, messageId: string, getTts?: () => EmaTtsSynthesizer | null,
) {
  let msg;
  try {
    msg = new ActorReader<ActorStoreMessage & { delivery?: unknown }>(join(cfg.personasDir, id)).unique(messageId);
  } catch { return "no_companion_reply"; }
  if (msg?.role !== "companion" || msg.speaker !== id || typeof msg.text !== "string" || !msg.text.trim())
    return "no_companion_reply";
  try {
    const tts = getTts?.();
    const tone = toneSetting(cfg, id);
    const voiceId = "selected" in tone && tone.selected;
    if (!tts || !(voiceId ? canSelectStudioVoice(tts) : tts.isConfigured)) return "not_configured";
    const { maxChars, allowOfficialTags, speed } = tts.getPublicStatus();
    if (Array.from(msg.text).length > maxChars) return "too_long";
    let text: string;
    try { text = sanitizeTextForMiniMaxTts(msg.text, { maxChars, allowOfficialTags }); }
    catch { return "no_speech"; }
    if (!text) return "no_speech";
    const out = await tts.synthesize({
      ...(voiceId ? { voiceId } : {}),
      text,
      outputFormat: "mp3",
      ...(isStudioSource(msg) ? voiceDelivery(msg.delivery, speed) : {}),
    });
    return out.format === "mp3" && out.bytes.byteLength ? out.bytes : "voice_unavailable";
  } catch { return "voice_unavailable"; }
}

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
// Omitted: inspect. Null: inherit the service default, even if it is currently disabled.
// Studio confirms the same selection it saw, on this instance of the companion.
export function toneSetting(
  cfg: EmaGlobalConfig, id: string, tts?: EmaTtsSynthesizer | null,
  change?: string | null, studio?: { revision?: string },
) {
  const instance = publishedInstance(cfg.personasDir, id);
  if (!instance) return { ok: false, stage: "unmanaged" };
  const base = resolve(dirname(cfg.configPath), "studio-voices");
  const path = join(base, id + "-" + instance);
  const check = () => {
    if (realpathSync(base) !== base) throw Error("invalid_binding");
  };
  function read() {
    if (!lstatSync(base, { throwIfNoEntry: false })) return null;
    check();
    const st = lstatSync(path, { throwIfNoEntry: false });
    if (!st) return null;
    if (!st.isFile() || st.size > 128 || st.nlink !== 1) throw Error("invalid_binding");
    const value = readFileSync(path, "utf8");
    if (!valid(value, cfg)) throw Error("invalid_voice");
    return value;
  }
  let selected = read();
  const canSelectVoice = canSelectStudioVoice(tts);
  const status = (stage: string, ok = true) => ({
    ok, id, stage, configured: selected ? canSelectVoice : !!tts?.isConfigured, canSelectVoice, selected,
  });
  if (studio) {
    const revision = hash("sha256", JSON.stringify(["/persona/tone", id, instance, selected]));
    if (studio.revision === undefined) return { ...status("status"), revision };
    if (studio.revision !== revision) return { ok: false, stage: "stale" };
    if (change === undefined) return { ok: false, stage: "invalid_request" };
  }
  if (change === undefined) return status("status");
  if (change !== null && !canSelectVoice) return { ok: false, stage: "not_configured" };
  if (change !== null && !valid(change, cfg)) return status("invalid_voice", false);
  if (selected === change) return status("unchanged");
  if (change === null) unlinkSync(path);
  else {
    mkdirSync(base, { recursive: true, mode: 0o700 });
    check();
    const tmp = path + "." + randomUUID();
    writeFileSync(tmp, change, { mode: 0o600, flag: "wx" });
    renameSync(tmp, path);
  }
  selected = read();
  return selected === change ? status(change ? "selected" : "inherited") : status("unverified", false);
}
