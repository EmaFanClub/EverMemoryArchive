import { createHash } from "node:crypto";
import type { EmaInput } from "@prism-shadow/ema-world/interfaces.js";

export function addressedElsewhere(input: EmaInput): boolean {
  return input.metadata?.partyAudience === "member" || input.metadata?.audience === "other";
}

export function normalizeFriendlySpeakerName(name: string | undefined, fallback: string) {
  const trimmed = typeof name === "string" ? name.trim() : "";
  return !trimmed || /^(?:obs:|[0-9a-f]{24,}$)/i.test(trimmed) ? fallback : trimmed;
}

/** A route-local display label, never proof of identity or authority. */
export function worldSpeaker(world: string, channel: string, senderId: string | undefined, senderName: string | undefined) {
  const name = normalizeFriendlySpeakerName(senderName, "");
  // Observer records can pair an obs:<id> key with the bare ID as a fallback name.
  if (name && name !== senderId && senderId !== "obs:" + name) return name;
  if (!senderId) return "对方";
  const key = JSON.stringify([world, channel, senderId]);
  return "访客·" + createHash("sha256").update(key).digest("hex").slice(0, 8);
}
