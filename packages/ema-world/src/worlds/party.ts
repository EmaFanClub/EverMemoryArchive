/**
 * Party is a listener, not a second actor. It accepts only envelope facts.
 * The host chooses when candidates can enter its existing conversation flow.
 * No message text, contact identifiers, model calls, timers or outbound tools.
 */
export type PartyAuthor = "companion" | "member";
export type PartyAudience = PartyAuthor | "unresolved" | "unspecified";
export type PartyObservation = {
  /** Opaque route and transport keys, scoped to one adapter instance. */
  room: string;
  key: string;
  author: PartyAuthor;
  at: number;
  now: number;
};
export type PartyCandidate = Pick<PartyObservation, "room" | "at" | "now"> & {
  /** undefined: no quote; null: a quote without a single reliable target. */
  reply?: string | null;
};
export type PartyAttention =
  | { action: "context"; reason: "addressed_elsewhere" | "stale" }
  | { action: "consider"; audience: Exclude<PartyAudience, "member"> };

export interface PartyListener {
  observe(event: PartyObservation): void;
  decide(candidate: PartyCandidate): PartyAttention;
  dispose(): void;
}

const hour = 3_600_000;
const validKey = (key: string) => !!key && key.length <= 128;
type Mark = { author: PartyAuthor | "unresolved"; at: number; until: number };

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
