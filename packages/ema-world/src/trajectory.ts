/** The finite facts shared by a World, its Actor and a read-only inspector. */
export const reviewResults = Object.freeze(["applied","started","completed","cancelled","failed","unconfirmed"] as const);
export const reviewEffects = Object.freeze(["echo","offered","release"] as const);
// A turn and its observers must agree which failures admit a retry.
const transport = Object.freeze(["timeout","connection","transport","upstream","stream"]);
export const actorFaults = Object.freeze({
  transport,
  turn: Object.freeze([...transport,"setup","format","auth","quota","rate","request","usage","action"]),
});
export type ReviewResult = typeof reviewResults[number];
export type ReviewEffect = typeof reviewEffects[number];

/**
 * Link only actor-declared intentions. This is an observer, not a planner:
 * the last observation is not a pending job, a preference or a motive.
 */
export interface CourseEvidence {
  goal?: "formed" | "blocked" | "possible" | "attempted" | "chosen" | "dropped";
  goalAction?: string; goalSource?: number; goalReplaces?: number;
  change?: "formed" | "replaced" | "wait" | "offered" | "attempt" | "unavailable" | "dropped";
  source?: number; ref?: number; replaces?: number;
  channel?: "outside" | "voice" | "motion";
  delivery?: "sent" | "uncertain" | "cancelled" | "displayed";
}

export const evidenceToken = (x: unknown): x is string =>
  typeof x === "string" && /^[a-zA-Z][a-zA-Z0-9_.:-]{0,63}$/.test(x);
export const positiveInteger = (x: unknown): x is number => typeof x === "number" && Number.isSafeInteger(x) && x > 0;

/** Finite projection at both adapter boundaries. No themes, body text or OS. */
export function courseEvidence(raw: CourseEvidence | undefined, turn: number,
  allowed: ReadonlySet<string>): CourseEvidence | undefined {
  if (!raw || !positiveInteger(turn)) return;
  const out: CourseEvidence = {};
  if (positiveInteger(raw.goalSource) && raw.goalSource <= turn && evidenceToken(raw.goalAction) &&
      allowed.has(raw.goalAction) && ["formed","blocked","possible","attempted","chosen","dropped"].includes(raw.goal!)) {
    out.goal=raw.goal; out.goalAction=raw.goalAction; out.goalSource=raw.goalSource;
    if (raw.goal==="formed" && raw.goalSource===turn && positiveInteger(raw.goalReplaces) &&
        raw.goalReplaces<turn) out.goalReplaces=raw.goalReplaces;
  }
  if (positiveInteger(raw.source) && raw.source<=turn && positiveInteger(raw.ref) &&
      ["formed","replaced","wait","offered","attempt","unavailable","dropped"].includes(raw.change!)) {
    out.change=raw.change; out.ref=raw.ref; out.source=raw.source;
    if (raw.change==="replaced" && raw.source===turn && positiveInteger(raw.replaces) &&
        raw.replaces<turn) out.replaces=raw.replaces;
    if (raw.change==="attempt" && ["outside","voice","motion"].includes(raw.channel!)) {
      out.channel=raw.channel;
      if ((raw.channel==="outside" && ["sent","cancelled","uncertain"].includes(raw.delivery!)) ||
          (raw.channel==="voice" && raw.delivery==="displayed")) out.delivery=raw.delivery;
    }
  }
  return out.change || out.goal ? out : undefined;
}
