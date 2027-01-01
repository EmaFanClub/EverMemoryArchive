import { createBody, desk } from "./coordinates.mjs";

type Mode = "game" | "notice" | "wait" | "rise" | "approach" | "talk" | "return" | "sit";
type Motion = {
  now: number; mode: Mode; since: number; next: number; plan: number[][]; blocked: boolean;
  thresholdWait?: { spot: number[]; caller: number[] } | null;
};

export function initial() {
  const motion: Motion = { now: 0, mode: "game", since: 0, plan: [], next: 0, blocked: false };
  return {
    ...motion,
    game: 0,
    cue: "stay",
    cued: -10,
    p: createBody(3.47, 3.17, 0.27),
    a: createBody(desk.x, desk.z, 0),
    speaking: false,
    thinking: false,
    called: 0,
  };
}

export function enter(s: Motion, mode: Mode) {
  s.mode = mode;
  s.since = s.now;
  s.next = 0;
  s.plan = [];
  s.blocked = false;
  s.thresholdWait = null;
}
