import { join } from "node:path";
import { sanitizeTextForMiniMaxTts, type EmaTtsSynthesizer } from "@prism-shadow/ema-cognition/senses/index.js";
import type { EmaGlobalConfig } from "@prism-shadow/ema-penguin/project.js";
import { isStudioSource, deliveryStyle, isDelivery } from "@prism-shadow/ema-transcript/bubble.js";
import { asRecord, SAFE_SEGMENT_RE } from "@prism-shadow/ema-core/config.js";
import { ActorReader } from "@prism-shadow/ema-transcript/reader.js";
import type { PersonaChatMessage } from "@prism-shadow/ema-actor/chat.js";
import { canSelectStudioVoice, studioVoice } from "@prism-shadow/ema-penguin/voice.js";
import { personaExists } from "@prism-shadow/ema-persona/store.js";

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
  return {
    emotion,
    speed: Math.max(0.5, Math.min(2, Math.round(baseSpeed * relative * 100) / 100)),
  };
}

const fail = (status: number, error: string) =>
  Response.json({ error }, { status, headers: { "Cache-Control": "no-store" } });

// A read of a single, already-visible companion bubble, never a free-text
// synthesis or world-post action. It cannot start an actor or create a session.
export async function speakBubble(
  input: unknown,
  cfg: EmaGlobalConfig,
  getTts?: () => EmaTtsSynthesizer | null,
): Promise<Response> {
  const selection = asRecord(input);
  const { id, messageId } = selection;
  if (Object.keys(selection).length !== 2 || typeof id !== "string" || !SAFE_SEGMENT_RE.test(id) ||
      typeof messageId !== "string" || !messageId.trim() || messageId.length > 160)
    return fail(400, "invalid_selection");

  const dir = cfg.personasDir;
  let msg;
  try { msg = personaExists(id, dir) ? new ActorReader<PersonaChatMessage>(join(dir, id)).unique(messageId) : undefined; }
  catch { return fail(404, "no_companion_reply"); }
  if (
    msg?.role !== "companion" ||
    msg.speaker !== id ||
    typeof msg.text !== "string" ||
    !msg.text.trim()
  )
    return fail(404, "no_companion_reply");

  try {
    const tts = getTts?.();
    const voiceId = studioVoice(cfg, id)?.read();
    if (!tts || !(voiceId ? canSelectStudioVoice(tts) : tts.isConfigured))
      return fail(503, "not_configured");
    const { maxChars, allowOfficialTags, speed } = tts.getPublicStatus();
    // Never silently clip a reply, or fall back to reading OS/actions.
    if (Array.from(msg.text).length > maxChars) return fail(422, "too_long");
    let text: string;
    try {
      text = sanitizeTextForMiniMaxTts(msg.text, { maxChars, allowOfficialTags });
    } catch {
      return fail(422, "no_speech");
    }
    if (!text) return fail(422, "no_speech");
    const out = await tts.synthesize({
      ...(voiceId ? { voiceId } : {}),
      text,
      outputFormat: "mp3",
      ...(isStudioSource(msg) ? voiceDelivery(msg.delivery, speed) : {}),
    });
    if (out.format !== "mp3" || !out.bytes.byteLength) return fail(502, "voice_unavailable");
    return new Response(new Uint8Array(out.bytes), {
      headers: {
        "Content-Type": "audio/mpeg",
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return fail(502, "voice_unavailable");
  }
}
