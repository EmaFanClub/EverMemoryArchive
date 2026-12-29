import { randomUUID } from "node:crypto";

// One Actor owns the slot table. A trusted adapter can transport its projection to
// a worker, but a worker's return value is data, never a command or memory item.
type Fresh = Readonly<{ slot: number; draw: boolean }>;
type Lead = Readonly<{ slot: number; link: "byline" | "section" | "revisit" }>;
export type ReadingFrame = Readonly<{
  fresh: readonly Fresh[];
  trail: readonly Lead[];
  wander: boolean;
}>;
export type InterestView = Readonly<{ round: string; choices: readonly Fresh[]; wander: boolean }>;
export type ContinuityView = Readonly<{ round: string; choices: readonly Lead[] }>;
type Agent<T> = (view: T, signal: AbortSignal) => unknown;
export type ReadingAgents = Readonly<{
  interest?: Agent<InterestView>;
  continuity?: Agent<ContinuityView>;
}>;

type Outcome = "empty" | "failed" | "invalid" | "timeout" | "accepted" | "abstained";
type Advice = { status: Outcome; slots: number[] };
export interface ReadingDecision {
  slots: number[];
  trailSlot?: number;
  status: { interest: Outcome; continuity: Outcome };
}

/** Cost-free defaults. No directory, title, URL, persona, message or post handle. */
export function interestAgent({ round, choices, wander }: InterestView) {
  const first = choices.find((c) => c.draw) ?? choices[0];
  if (!first) return { round, slots: [] };
  const others = choices.filter((c) => c.slot !== first.slot);
  const second = (!wander && others.find((c) => c.draw)) || others[0];
  return { round, slots: second ? [first.slot, second.slot] : [first.slot] };
}

export function continuityAgent({ round, choices }: ContinuityView) {
  const lead =
    choices.find((c) => c.link === "byline") ??
    choices.find((c) => c.link === "section") ??
    choices[0];
  return { round, slots: lead ? [lead.slot] : [] };
}

function validate(answer: unknown, view: InterestView | ContinuityView, limit: number): Advice {
  const invalid: Advice = { status: "invalid", slots: [] };
  if (!answer || typeof answer !== "object" || Array.isArray(answer)) return invalid;
  const proto = Object.getPrototypeOf(answer);
  if (proto !== null && proto !== Object.prototype) return invalid;
  const keys = Reflect.ownKeys(answer);
  if (keys.length !== 2 || !keys.includes("round") || !keys.includes("slots")) return invalid;
  const { round, slots } = answer as { round: unknown; slots: unknown };
  if (round !== view.round || !Array.isArray(slots) || slots.length > limit) return invalid;
  const accepted: number[] = [];
  for (let i = 0; i < slots.length; i++) {
    const slot: unknown = slots[i];
    if (typeof slot !== "number" || !Number.isSafeInteger(slot) || slot < 0) return invalid;
    if (accepted.includes(slot) || !view.choices.some((c) => c.slot === slot)) return invalid;
    accepted.push(slot);
  }
  return { status: accepted.length ? "accepted" : "abstained", slots: accepted };
}

// Only an external adviser needs a deadline. The local ranks have no jobs,
// transport, or authority to cause an action.
async function consult<V extends InterestView | ContinuityView>(
  view: V, local: (view: V) => unknown, agent: Agent<V> | undefined, ms: number,
): Promise<Advice> {
  if (!view.choices.length) return { status: "empty", slots: [] };
  const limit = "wander" in view ? 2 : 1;
  if (!agent) return validate(local(view), view, limit);
  const ctl = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<Advice>((resolve) => {
    timer = setTimeout(() => {
      resolve({ status: "timeout", slots: [] });
      ctl.abort();
    }, ms);
  });
  const proposal = Promise.resolve()
    .then(() => agent(view, ctl.signal))
    .then((value) => validate(value, view, limit))
    .catch((): Advice => ({ status: "failed", slots: [] }));
  try {
    return await Promise.race([proposal, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

// Independent invocation keys prevent cross-role replay by adapters.
export async function conveneReading(
  frame: ReadingFrame,
  agents: ReadingAgents = {},
  timeoutMs = 100,
): Promise<ReadingDecision> {
  const ms = Number.isFinite(timeoutMs) ? Math.max(1, Math.min(250, timeoutMs)) : 100;
  const fresh: InterestView = agents.interest ? Object.freeze({
    round: randomUUID(),
    wander: frame.wander,
    choices: Object.freeze(frame.fresh.map(({ slot, draw }) => Object.freeze({ slot, draw }))),
  }) : { round: "", wander: frame.wander, choices: frame.fresh };
  const trail: ContinuityView = agents.continuity ? Object.freeze({
    round: randomUUID(),
    choices: Object.freeze(frame.trail.map(({ slot, link }) => Object.freeze({ slot, link }))),
  }) : { round: "", choices: frame.trail };
  const [interest, continuity] = await Promise.all([
    consult(fresh, interestAgent, agents.interest, ms),
    consult(trail, continuityAgent, agents.continuity, ms),
  ]);
  const [lead] = continuity.slots;
  const [first, second] = interest.slots;
  const slots = [
    ...new Set([first, lead, second].filter((s): s is number => s !== undefined)),
  ].slice(0, 2);
  return {
    slots,
    ...(lead !== undefined ? { trailSlot: lead } : {}),
    status: { interest: interest.status, continuity: continuity.status },
  };
}
