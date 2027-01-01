import { join } from "node:path";
import { sanitizeTextForMiniMaxTts, type EmaTtsSynthesizer } from "@prism-shadow/ema-cognition/senses/index.js";
import type { EmaGlobalConfig } from "@prism-shadow/ema-penguin/project.js";
import { isStudioSource } from "./companion.js";
import { voiceDelivery } from "./delivery.js";
import { SAFE_SEGMENT_RE } from "../shared.js";
import { ActorReader } from "@prism-shadow/ema-transcript/reader.js";
import type { PersonaChatMessage } from "../actors/chat-session.js";
import { canSelectStudioVoice, studioVoice } from "./studio-voice.js";
import { personaExists } from "../personas/persona-store.js";

const fail = (status: number, error: string) =>
  Response.json({ error }, { status, headers: { "Cache-Control": "no-store" } });

// A read of a single, already-visible companion bubble, never a free-text
// synthesis or world-post action. It cannot start an actor or create a session.
export async function speakBubble(
  input: unknown,
  cfg: EmaGlobalConfig,
  getTts?: () => EmaTtsSynthesizer | null,
): Promise<Response> {
  if (!input || typeof input !== "object" || Array.isArray(input))
    return fail(400, "invalid_selection");
  const { id, messageId } = input as Record<string, unknown>;
  if (
    Object.keys(input).length !== 2 ||
    typeof id !== "string" ||
    !SAFE_SEGMENT_RE.test(id) ||
    typeof messageId !== "string" ||
    !messageId.trim() ||
    messageId.length > 160
  )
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
