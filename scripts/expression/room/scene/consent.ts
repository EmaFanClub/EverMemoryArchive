import type { HD0Scene } from "../../../../packages/ema/src/worlds/hd0-actions.ts";

type Place = { seat: HD0Scene["seat"]; slot?: number };
type Visitor = Place & { book?: number; record?: number; side?: number };

export function samePlace(a: Place, b: Place) {
  return a.seat === b.seat && a.slot === b.slot;
}

export function sameSource(kind: string | undefined, a: Visitor, b: Visitor) {
  if (kind === "read") return a.book != null && a.book === b.book;
  if (kind === "listen") return a.record != null && a.record === b.record && a.side === b.side;
  return true;
}

// A snapshot can show the question, but cannot answer it. Consume the live
// reply before starting the activity: starting it can itself change the room.
type Question = Readonly<{ id: string; skill: string }>;
type Room = { house: { ask?: Question } };
type Reply = {
  question: Question;
  here(): boolean;
  decide(reason?: "changed" | "declined"): boolean;
};
const replies = new WeakMap<Room, Reply>();

export function askToJoin(s: Room, reply: Reply) {
  if (pending(s) || !reply.here()) return false;
  replies.set(s, reply);
  s.house.ask = reply.question;
  return true;
}

export function pending(s: Room) {
  const reply = replies.get(s);
  if (reply && s.house.ask === reply.question && reply.here()) return reply.question;
  if (reply || s.house.ask) answer(s, false, "changed");
  return undefined;
}

export function answer(s: Room, yes: boolean, reason: "changed" | "declined" = "declined") {
  const reply = replies.get(s);
  const current = reply && s.house.ask === reply.question;
  replies.delete(s);
  delete s.house.ask;
  if (!reply) return false;
  if (!current || (yes && !reply.here())) return reply.decide("changed");
  return reply.decide(yes ? undefined : reason);
}
