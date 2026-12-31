import type { RoomSession } from "./runtime/actor/managed.mjs";

// Start in order. A slow action must never delay or consume a withdrawal.
export function roomEvent(session: RoomSession, frame: unknown, fail: () => void): void {
  if (!frame || typeof frame !== "object" || Array.isArray(frame) ||
      !("type" in frame) || typeof frame.type !== "string" ||
      Object.hasOwn(frame, "op") || Object.hasOwn(frame, "client")) return fail();
  try {
    const work = session.onEvent(frame);
    if (work) Promise.resolve(work).catch(() => fail());
  } catch { fail(); }
}
