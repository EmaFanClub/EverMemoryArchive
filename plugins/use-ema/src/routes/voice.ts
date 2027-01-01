import { SAFE_SEGMENT_RE } from "@prism-shadow/ema-core/config.js";
import type { EmaGlobalConfig } from "@prism-shadow/ema-penguin/project.js";
import { synthesizeBubble } from "@prism-shadow/ema-penguin/voice.js";
import { personaExists } from "@prism-shadow/ema-persona/store.js";

const status = {
  invalid_selection: 400, no_companion_reply: 404, not_configured: 503,
  too_long: 422, no_speech: 422, voice_unavailable: 502,
};
const fail = (error: keyof typeof status) =>
  Response.json({ error }, { status: status[error], headers: { "Cache-Control": "no-store" } });

export async function speakBubble(
  selection: Record<string, unknown>, cfg: EmaGlobalConfig, getTts?: Parameters<typeof synthesizeBubble>[3],
): Promise<Response> {
  const { id, messageId } = selection;
  if (Object.keys(selection).length !== 2 || typeof id !== "string" || !SAFE_SEGMENT_RE.test(id) ||
      typeof messageId !== "string" || !messageId.trim() || messageId.length > 160)
    return fail("invalid_selection");
  if (!personaExists(id, cfg.personasDir)) return fail("no_companion_reply");
  const audio = await synthesizeBubble(cfg, id, messageId, getTts);
  if (typeof audio === "string") return fail(audio);
  return new Response(new Uint8Array(audio), {
    headers: { "Content-Type": "audio/mpeg", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" },
  });
}
