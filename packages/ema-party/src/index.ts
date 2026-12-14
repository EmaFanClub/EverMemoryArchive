/**
 * Party is a listener, not a second actor. It accepts only envelope facts.
 * The host chooses when candidates can enter its existing conversation flow.
 * No message text, contact identifiers, model calls, timers or outbound tools.
 */
export type Author = "companion" | "member";
export type Audience = Author | "unresolved" | "unspecified";
export type Observation = {
  /** Opaque route and transport keys, scoped to one adapter instance. */
  room: string;
  key: string;
  author: Author;
  at: number;
  now: number;
};
export type Candidate = Pick<Observation, "room" | "at" | "now"> & {
  /** undefined: no quote; null: a quote without a single reliable target. */
  reply?: string | null;
};
export type Attention =
  | { action: "context"; reason: "addressed_elsewhere" | "stale" }
  | { action: "consider"; audience: Exclude<Audience, "member"> };

export interface PartyListener {
  observe(event: Observation): void;
  decide(candidate: Candidate): Attention;
  dispose(): void;
}

const hour = 3_600_000;
const validKey = (key: string) => !!key && key.length <= 128;
type Mark = { author: Author | "unresolved"; at: number; until: number };

/**
 * Resolve a quote by a prior message in the exact room. A missing reference
 * is not a negative: let the actor decide. No guessing from text or names.
 * A conflicting message ID can never prove a recipient.
 */
export function createPartyListener(): PartyListener {
  const rooms = new Map<string, Map<string, Mark>>();
  function sweep(now: number) {
    for (const [room, marks] of rooms) {
      for (const [key, mark] of marks) if (mark.until <= now) marks.delete(key);
      if (!marks.size) rooms.delete(room);
    }
  }
  return {
    observe({ room, key, author, at, now }) {
      if (
        !validKey(room) ||
        !validKey(key) ||
        !Number.isFinite(at) ||
        !Number.isFinite(now) ||
        now - at >= hour ||
        at > now + 60_000
      )
        return;
      sweep(now);
      const marks = rooms.get(room) ?? new Map<string, Mark>();
      const old = marks.get(key);
      if (old) {
        if (old.author !== author || old.at !== at) old.author = "unresolved";
        return;
      }
      marks.set(key, { author, at, until: Math.min(now, at) + hour });
      if (marks.size > 128) marks.delete(marks.keys().next().value!);
      rooms.delete(room);
      rooms.set(room, marks);
      if (rooms.size > 64) rooms.delete(rooms.keys().next().value!);
    },
    decide({ room, reply, at, now }) {
      if (Number.isFinite(now)) sweep(now);
      if (Number.isFinite(now) && Number.isFinite(at) && now - at > 120_000)
        return { action: "context", reason: "stale" };
      if (reply === undefined) return { action: "consider", audience: "unspecified" };
      const target = reply && rooms.get(room)?.get(reply);
      if (!target || !Number.isFinite(at) || !Number.isFinite(now) || target.at > at)
        return { action: "consider", audience: "unresolved" };
      if (target.author === "member") return { action: "context", reason: "addressed_elsewhere" };
      return { action: "consider", audience: target.author };
    },
    dispose() {
      rooms.clear();
    },
  };
}
