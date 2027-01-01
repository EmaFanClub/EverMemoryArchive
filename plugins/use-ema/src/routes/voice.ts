import { synthesizeBubble } from "@prism-shadow/ema-penguin/voice.js";
import { personaExists } from "@prism-shadow/ema-persona/store.js";
import type { OperationContext } from "./types.js";

const status = {
  invalid_selection: 400, no_companion_reply: 404, not_configured: 503,
  too_long: 422, no_speech: 422, voice_unavailable: 502,
};
const fail = (error: keyof typeof status) =>
  Response.json({ error }, { status: status[error], headers: { "Cache-Control": "no-store" } });

export async function speakBubble({ params: { id, messageId }, body, globalCfg, getTtsSynthesizer }: OperationContext) {
  if (Object.keys(body).length || !messageId.trim() || messageId.length > 160) return fail("invalid_selection");
  if (!personaExists(id, globalCfg.personasDir)) return fail("no_companion_reply");
  const audio = await synthesizeBubble(globalCfg, id, messageId, getTtsSynthesizer);
  if (typeof audio === "string") return fail(audio);
  return new Response(new Uint8Array(audio), {
    headers: { "Content-Type": "audio/mpeg", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" },
  });
}
