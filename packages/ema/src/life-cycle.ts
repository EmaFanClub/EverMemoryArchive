/**
 * The Life owner is the only alarm and the only dispatcher. Ports supply IO,
 * not policy: advance already-authorized work, offer one turn, execute the
 * selected action, checkpoint the outcome. All times are Unix seconds.
 */
export interface LifePulse {
  now: number;
  next: number;
  errors: number;
  prevent?: boolean;
  occupiedUntil?: number;
}
export interface LifeOutcome {
  next: number;
  errors: number;
  fault: string | null;
  stage: "budget" | "blocked" | "deferred" | "ok";
}
type Failure = { error: string; now: number; renew?: number; blocked?: boolean };
type Selection = { action: string; seconds?: number; untilEnd?: boolean; now: number };
type Applied = {
  now: number;
  reading?: number;
  duration?: number;
  audit?: { duration?: number; delay?: number };
};
type Effect<T> = T | Promise<T>;

// A port keeps its model packet, grant, meter, turn id and prepared world local.
// There is no API for an observer to inject an action or grant a second turn.
export interface LifePort {
  frame(): Effect<LifePulse | null>;
  idle(): Effect<void>;
  begin(): Effect<Failure | null>;
  choose(): Effect<Selection | Failure | null>;
  apply(interval: number): Effect<Applied | Failure | null>;
  finish(outcome: LifeOutcome): Effect<void>;
  wait(): Effect<boolean>;
}

export function resumeLife(now: number, previous?: {next: number; pending: boolean}): number {
  if (!previous) return Math.floor(now) + 5;
  if (!Number.isSafeInteger(previous.next) || previous.next < 0) throw TypeError("invalid alarm");
  return Math.max(previous.next, Math.floor(now) + (previous.pending ? 300 : 2));
}

export function lifeInterval(plan: Omit<Selection, "now">): number {
  if ((plan.action === "next" || plan.action === "read") &&
      plan.untilEnd === true && plan.seconds === undefined) return 60;
  const n = plan.seconds;
  if (typeof n !== "number" || !Number.isInteger(n) || n < 60 || n > 43200) throw RangeError("bad time");
  return n;
}

export function lifeDeadline(interval: number, result: Applied) {
  const { duration, audit, reading } = result;
  const delay = audit?.delay;
  if (duration && audit?.duration === duration && typeof delay === "number" && Number.isInteger(delay)
      && delay >= Math.max(60, duration) && delay <= interval) interval = delay;
  if (reading && Number.isSafeInteger(reading)) interval = Math.max(interval, reading);
  return Math.floor(result.now) + interval;
}

export function nextPulse(s: LifePulse, heartbeat: number) {
  const due = s.occupiedUntil ?? (s.prevent ? Infinity : s.next);
  return Math.max(.001, Math.min(heartbeat, due - s.now));
}

export function pageDeadline(now: number, next: number, last: number) {
  return Math.max(last + 60, Math.min(next, Math.floor(now) + 1));
}

function failure(s: LifePulse, f: Failure): LifeOutcome {
  if (f.renew) return { next: Math.floor(f.renew) + 2, stage: "budget", errors: s.errors, fault: "budget_limit" };
  const errors = s.errors + 1;
  // No connector may increase retry frequency after repeated outages.
  const cap = 6 * 3600;
  return { stage: f.blocked ? "blocked" : "deferred", errors, fault: f.error,
    next: Math.floor(f.now) + Math.min(cap, 300 * 2 ** Math.min(7, errors - 1)) };
}

async function turn(s: LifePulse, port: LifePort) {
  const denied = await port.begin();
  if (denied) return port.finish(failure(s, denied));
  const plan = await port.choose();
  if (!plan) return; // disposed in flight: keep pending and its reservation
  if ("error" in plan) return port.finish(failure(s, plan));
  let seconds: number;
  try { seconds = lifeInterval(plan); }
  catch { return port.finish(failure(s, { error: "action", now: plan.now })); }
  const result = await port.apply(seconds);
  if (!result) return;
  if ("error" in result) return port.finish(failure(s, result));
  return port.finish({ next: lifeDeadline(seconds, result), stage: "ok", errors: 0, fault: null });
}

// One in-flight frame per owner. Release before wait(): a real external
// invitation may arrive on the same port while the ordinary clock sleeps.
const busy = new WeakSet<LifePort>();

export async function driveLife(port: LifePort, mode: "serve" | "tick" | "invited" = "serve") {
  do {
    if (busy.has(port)) return;
    busy.add(port);
    try {
      const frame = await port.frame();
      if (!frame) return;
      if (!frame.prevent && !frame.occupiedUntil && (mode === "invited" || frame.now >= frame.next))
        await turn(frame, port);
      else await port.idle();
    } finally { busy.delete(port); }
  } while (mode === "serve" && await port.wait());
}
