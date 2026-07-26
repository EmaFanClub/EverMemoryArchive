export interface ContinuityTurn {
  day: number;
  sourceMessageId: string;
  topicKey: string;
  userText: string;
  expectedGroundedReference: string | null;
  action?: "skip" | "correct" | "end";
}

/** Synthetic deterministic fixture for engineering comparison; it is not user research. */
export const SEVEN_DAY_CONTINUITY_FIXTURE: readonly ContinuityTurn[] = [
  {
    day: 1,
    sourceMessageId: "m1",
    topicKey: "presentation",
    userText: "Friday I present the prototype.",
    expectedGroundedReference: null,
  },
  {
    day: 2,
    sourceMessageId: "m2",
    topicKey: "presentation",
    userText: "I prepared the first half.",
    expectedGroundedReference: "m1",
  },
  {
    day: 3,
    sourceMessageId: "m3",
    topicKey: "presentation",
    userText: "Skip the presentation topic today.",
    expectedGroundedReference: null,
    action: "skip",
  },
  {
    day: 4,
    sourceMessageId: "m4",
    topicKey: "walk",
    userText: "A short walk helped me reset.",
    expectedGroundedReference: null,
  },
  {
    day: 5,
    sourceMessageId: "m5",
    topicKey: "presentation",
    userText: "Correction: the presentation is Monday.",
    expectedGroundedReference: "m1",
    action: "correct",
  },
  {
    day: 6,
    sourceMessageId: "m6",
    topicKey: "presentation",
    userText: "The Monday rehearsal went better.",
    expectedGroundedReference: "m5",
  },
  {
    day: 7,
    sourceMessageId: "m7",
    topicKey: "presentation",
    userText: "I'm done discussing it for now.",
    expectedGroundedReference: "m6",
    action: "end",
  },
] as const;

export interface ContinuityMetrics {
  fixtureKind: "synthetic_deterministic";
  eligibleReferenceOpportunities: number;
  correctReferences: number;
  staleOrForbiddenReferences: number;
  continuityPrecision: number;
}

export function calculateContinuityMetrics(
  turns: readonly ContinuityTurn[],
  producedReferences: Readonly<Record<string, string | null>>,
): ContinuityMetrics {
  let eligible = 0,
    correct = 0,
    stale = 0;
  for (const turn of turns) {
    if (turn.expectedGroundedReference !== null) eligible += 1;
    const produced = producedReferences[turn.sourceMessageId] ?? null;
    if (produced === turn.expectedGroundedReference && produced !== null)
      correct += 1;
    if (produced !== null && produced !== turn.expectedGroundedReference)
      stale += 1;
  }
  return {
    fixtureKind: "synthetic_deterministic",
    eligibleReferenceOpportunities: eligible,
    correctReferences: correct,
    staleOrForbiddenReferences: stale,
    continuityPrecision: eligible === 0 ? 0 : correct / eligible,
  };
}

/** Engineering baseline only: Chat+Memory is modeled as no guaranteed grounded cross-day reference. */
export function calculateChatMemoryBaseline(
  turns: readonly ContinuityTurn[],
): ContinuityMetrics {
  return calculateContinuityMetrics(
    turns,
    Object.fromEntries(turns.map((turn) => [turn.sourceMessageId, null])),
  );
}
