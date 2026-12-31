import { resolvePlacesTarget } from "@prism-shadow/ema-penguin/places.js";
import type { EmaInput } from "@prism-shadow/ema-world/interfaces.js";
import { receivePlaceGuidance } from "@prism-shadow/ema-world/reading/places.js";

type Pin = ReturnType<typeof resolvePlacesTarget>["pin"];
type TelegramUpdate = {
  update_id: number;
  message?: {
    date: number;
    text?: string;
    chat: { type: string; id: number };
    from?: { id: number; is_bot: boolean };
    forward_origin?: unknown;
    reply_to_message?: unknown;
    via_bot?: unknown;
    sender_chat?: unknown;
    forward_date?: number;
  };
};

/** A private, direct recommendation is not a new conversation for the actor.
 * No groups, forwards, channels, photos, user names or arbitrary chat history. */
export function telegramPlaceInputs(updates: TelegramUpdate[], since = 0): EmaInput[] {
  const events: EmaInput[] = [];
  for (const row of updates) {
    const m = row?.message;
    if (
      !m ||
      m.chat?.type !== "private" ||
      m.from?.is_bot !== false ||
      m.chat.id !== m.from.id ||
      !Number.isSafeInteger(m.chat.id) ||
      m.chat.id <= 0 ||
      !Number.isSafeInteger(m.date) ||
      m.date < since ||
      m.forward_origin ||
      m.forward_date ||
      m.reply_to_message ||
      m.via_bot ||
      m.sender_chat ||
      typeof m.text !== "string" ||
      m.text.length > 260
    )
      continue;
    events.push({
      id: String(row.update_id),
      world: "telegram",
      partId: String(m.chat.id),
      sender: { id: String(m.from.id), name: "" },
      content: m.text,
      timestamp: m.date * 1000,
    });
  }
  return events;
}
type GetUpdates = (request: {
  offset: number;
  timeout: number;
  allowed_updates: string[];
}) => Promise<TelegramUpdate[]>;
export async function pollPlaceGuides(
  dir: string,
  pin: Pin,
  updates: GetUpdates,
  since: number,
  offset = 0,
) {
  if (
    !pin.publicShelf ||
    !pin.placeGuides?.some(
      (g) => g.world === "telegram" && g.channelId === g.senderId && /^[1-9]\d*$/.test(g.senderId),
    )
  )
    throw new Error("No private Telegram place guide configured.");
  const batch = await updates({ offset, timeout: 20, allowed_updates: ["message"] });
  const fresh = batch.filter((x) => Number.isSafeInteger(x?.update_id) && x.update_id >= offset);
  const receipts = receivePlaceGuidance(dir, pin, telegramPlaceInputs(fresh, since));
  return {
    handled: receipts.length,
    offset: fresh.reduce((n, x) => Math.max(n, x.update_id + 1), offset),
  };
}
export async function runTelegramPlacesCli(args: string[]) {
  if (args[0] !== "places" || args[1] !== "telegram") throw new Error("Expected places telegram.");
  const { dir, pin } = resolvePlacesTarget(
    args.find((_, i) => args[i - 1] === "--persona"),
    args.find((_, i) => args[i - 1] === "--config"),
  );
  const getUpdates: GetUpdates = async (request) => {
    // Read the token only after the shelf and its private guide binding have passed validation.
    const token = process.env.EMA_PLACES_TELEGRAM_BOT_TOKEN?.trim();
    if (!token || !/^\d+:[A-Za-z0-9_-]+$/.test(token))
      throw new Error("Set EMA_PLACES_TELEGRAM_BOT_TOKEN only for a dedicated local process.");
    try {
      const res = await fetch("https://api.telegram.org/bot" + token + "/getUpdates", {
        method: "POST",
        redirect: "error",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(request),
        signal: AbortSignal.timeout(30000),
      });
      if (res.ok) {
        const data = (await res.json()) as { ok?: boolean; result?: TelegramUpdate[] };
        if (data.ok && Array.isArray(data.result)) return data.result;
      }
    } catch {
      /* Never include upstream errors or request URLs in diagnostics. */
    }
    throw new Error(
      "Telegram guide unavailable. Requires a dedicated polling bot without a webhook.",
    );
  };
  let offset = 0;
  const since = Math.floor(Date.now() / 1000) + 1;
  do {
    const result = await pollPlaceGuides(dir, pin, getUpdates, since, offset);
    offset = result.offset;
    if (result.handled) console.log("Place requests processed:", result.handled);
  } while (!args.includes("--once"));
}

export default runTelegramPlacesCli;
