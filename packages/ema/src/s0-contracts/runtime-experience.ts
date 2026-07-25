/**
 * S0-only executable contract. It validates fixtures and does not write runtime authority.
 */
export const RUNTIME_CONTRACT_VERSION = "s0.runtime-experience.v1" as const;

export type ClaimClass =
  | "fact"
  | "belief"
  | "feeling"
  | "proposal"
  | "question";
export type Sensitivity = "ordinary" | "sensitive" | "high_risk";
export type TerminalReason =
  | "answered"
  | "acknowledged"
  | "declined"
  | "corrected"
  | "forgotten"
  | "ended_by_user"
  | "expired"
  | "budget_exhausted";

export interface ProvenanceRef {
  kind:
    | "event"
    | "knowledge"
    | "subjective_experience"
    | "memory"
    | "open_loop";
  id: string;
}

export interface RuntimeArtifact {
  id: string;
  kind: ProvenanceRef["kind"];
  actorId: string;
  ownerUserId: string;
  realmId: string;
  sourceRefs: ProvenanceRef[];
  claimClass: Exclude<ClaimClass, "question">;
  privacy: "owner_visible" | "actor_private" | "shared_participants";
}

export type OpenLoopState =
  | "open"
  | "skipped"
  | "snoozed"
  | "followed_up"
  | "answered"
  | "acknowledged"
  | "declined"
  | "corrected"
  | "forgotten"
  | "ended_by_user"
  | "expired";

export interface UserOpenLoop {
  id: string;
  naturalKey: string;
  actorId: string;
  ownerUserId: string;
  source: {
    type: "user_message" | "user_choice" | "shared_commitment";
    id: string;
  };
  sensitivity: Sensitivity;
  state: OpenLoopState;
  followUpCount: 0 | 1;
  followUpAllowed: boolean;
  terminalReason?: TerminalReason;
  correctedByMessageId?: string;
  forgottenAt?: string;
}

export interface ProactiveInteractionCandidate {
  id: string;
  naturalKey: string;
  actorId: string;
  ownerUserId: string;
  category:
    | "commitment_update"
    | "life_share"
    | "thought_share"
    | "user_follow_up"
    | "shared_plan"
    | "social_check_in";
  sourceRef: ProvenanceRef;
  consentReceiptId: string;
  attentionBudgetKey: string;
  taskNaturalKey: string;
  state: "eligible" | "suppressed" | "expired" | "consumed";
  reasonCode: CandidateReasonCode;
  expiresAt: string;
}

export type CandidateReasonCode =
  | "eligible.consent_and_budget"
  | "suppress.no_consent"
  | "suppress.category_paused"
  | "suppress.quiet_hours"
  | "suppress.attention_exhausted"
  | "suppress.source_already_used"
  | "suppress.user_skipped"
  | "suppress.user_declined"
  | "suppress.user_ended"
  | "suppress.sensitive_follow_up"
  | "expired.stale"
  | "consumed.narrative_created";

export interface NarrativeEnvelope {
  id: string;
  actorId: string;
  ownerUserId: string;
  sourceRefs: ProvenanceRef[];
  factTokenIds: string[];
  claimClasses: ClaimClass[];
  privacyDecision: "allow_owner" | "allow_participants" | "deny";
  privacyReasonCode:
    | "privacy.owner_scope"
    | "privacy.participant_scope"
    | "privacy.denied";
  contextManifestId: string;
  modelAttemptId?: string;
  primaryIntent: "share" | "follow_up" | "support" | "invite" | "inform";
  maxOnePrimaryIntent: true;
  lowPressureQuestionCount: 0 | 1;
  generationState: "ready" | "deterministic_fallback" | "failed";
  supportPreference: "listen" | "advice" | "distraction" | "quiet" | "unknown";
  userRights: Array<"reply" | "ignore" | "decline" | "correct" | "end">;
}

export type BudgetDimension =
  | "textAttempts"
  | "embeddingAttempts"
  | "inputTokens"
  | "outputTokens"
  | "retrievalTokens"
  | "contextItems"
  | "interactions"
  | "moneyMicros";

export interface BudgetLedger {
  scope:
    | "task_lifetime"
    | "actor_day"
    | "world_day"
    | "recipient_attention"
    | "monetary";
  naturalKey: string;
  caps: Partial<Record<BudgetDimension, number>>;
  used: Partial<Record<BudgetDimension, number>>;
  exhaustedState?: "expired" | "deterministic_fallback" | "needs_attention";
}

export const TASK_LIFETIME_CAPS = {
  subjective_review: {
    textAttempts: 2,
    embeddingAttempts: 2,
    inputTokens: 64_000,
    outputTokens: 8_000,
    retrievalTokens: 16_000,
    contextItems: 64,
  },
  proactive_narrative: {
    textAttempts: 2,
    embeddingAttempts: 0,
    inputTokens: 32_000,
    outputTokens: 4_000,
    retrievalTokens: 8_000,
    contextItems: 48,
  },
  focus_wake: {
    textAttempts: 6,
    embeddingAttempts: 4,
    inputTokens: 64_000,
    outputTokens: 8_000,
    retrievalTokens: 16_000,
    contextItems: 192,
  },
  recovery_reconciliation: {
    textAttempts: 0,
    embeddingAttempts: 0,
    inputTokens: 0,
    outputTokens: 0,
    retrievalTokens: 0,
    contextItems: 0,
  },
} as const;

export const ACTOR_DAY_HARD_CAPS = {
  textAttempts: 6,
  inputTokens: 64_000,
  outputTokens: 8_000,
  retrievalTokens: 16_000,
  embeddingAttempts: 12,
} as const;
export const CONTEXT_MANIFEST_CAPS = {
  contextItems: 32,
  retrievalItems: 12,
  retrievalTokens: 16_000,
  inputTokens: 32_000,
  outputTokens: 4_000,
} as const;
export const worldDayHardCaps = (activeActors: number) => ({
  textAttempts: Math.min(6 * activeActors, 20),
  embeddingAttempts: Math.min(12 * activeActors, 40),
});

const TERMINAL_STATES = new Set<OpenLoopState>([
  "answered",
  "acknowledged",
  "declined",
  "corrected",
  "forgotten",
  "ended_by_user",
  "expired",
]);
const REQUIRED_RIGHTS = [
  "reply",
  "ignore",
  "decline",
  "correct",
  "end",
] as const;
const ALLOWED_TRANSITIONS: Record<OpenLoopState, readonly OpenLoopState[]> = {
  open: [
    "skipped",
    "snoozed",
    "followed_up",
    "answered",
    "acknowledged",
    "declined",
    "corrected",
    "forgotten",
    "ended_by_user",
    "expired",
  ],
  skipped: ["open", "forgotten", "ended_by_user", "expired"],
  snoozed: ["open", "forgotten", "ended_by_user", "expired"],
  followed_up: [
    "answered",
    "acknowledged",
    "declined",
    "corrected",
    "forgotten",
    "ended_by_user",
    "expired",
  ],
  answered: [],
  acknowledged: [],
  declined: [],
  corrected: [],
  forgotten: [],
  ended_by_user: [],
  expired: [],
};

export function validateProvenanceChain(
  artifacts: RuntimeArtifact[],
): string[] {
  const errors: string[] = [];
  const byId = new Map(artifacts.map((a) => [a.id, a]));
  const requiredSource: Partial<
    Record<RuntimeArtifact["kind"], RuntimeArtifact["kind"][]>
  > = {
    knowledge: ["event"],
    subjective_experience: ["knowledge"],
    memory: ["subjective_experience"],
  };
  for (const artifact of artifacts) {
    for (const ref of artifact.sourceRefs) {
      const source = byId.get(ref.id);
      if (!source || source.kind !== ref.kind)
        errors.push(`${artifact.id}: missing source ${ref.kind}:${ref.id}`);
      else if (
        source.actorId !== artifact.actorId ||
        source.ownerUserId !== artifact.ownerUserId ||
        source.realmId !== artifact.realmId
      )
        errors.push(`${artifact.id}: provenance scope mismatch`);
    }
    const allowed = requiredSource[artifact.kind];
    if (
      allowed &&
      !artifact.sourceRefs.some((ref) => allowed.includes(ref.kind))
    )
      errors.push(
        `${artifact.id}: required upstream ${allowed.join("|")} missing`,
      );
    if (
      artifact.claimClass === "fact" &&
      artifact.kind !== "event" &&
      artifact.sourceRefs.length === 0
    )
      errors.push(`${artifact.id}: ungrounded fact`);
  }
  return errors;
}

export function validateOpenLoop(loop: UserOpenLoop): string[] {
  const errors: string[] = [];
  if (
    !loop.naturalKey.includes(loop.actorId) ||
    !loop.naturalKey.includes(loop.ownerUserId) ||
    !loop.naturalKey.includes(loop.source.id)
  )
    errors.push("open-loop natural key must bind actor, owner and source");
  if (loop.followUpCount > 1) errors.push("follow-up count exceeds one");
  if (
    (loop.sensitivity === "sensitive" || loop.sensitivity === "high_risk") &&
    loop.followUpCount > 0
  )
    errors.push("sensitive topics cannot be proactively followed up");
  if (!loop.followUpAllowed && loop.followUpCount > 0)
    errors.push("follow-up occurred without permission");
  if (TERMINAL_STATES.has(loop.state) && !loop.terminalReason)
    errors.push("terminal state requires terminal reason");
  if (loop.terminalReason && loop.terminalReason !== loop.state)
    errors.push("terminal reason must match terminal state");
  if (loop.state === "corrected" && !loop.correctedByMessageId)
    errors.push("correction requires source message");
  if (loop.state === "forgotten" && !loop.forgottenAt)
    errors.push("forgotten state requires timestamp");
  return errors;
}

export function canTransitionOpenLoop(
  from: OpenLoopState,
  to: OpenLoopState,
): boolean {
  return ALLOWED_TRANSITIONS[from].includes(to);
}

export function validateCandidate(
  candidate: ProactiveInteractionCandidate,
): string[] {
  const errors: string[] = [];
  const keyParts = [
    candidate.actorId,
    candidate.ownerUserId,
    candidate.category,
    candidate.sourceRef.id,
  ];
  if (!keyParts.every((part) => candidate.naturalKey.includes(part)))
    errors.push("candidate natural key omits stable identity");
  if (!candidate.taskNaturalKey.includes(candidate.naturalKey))
    errors.push("task key must derive from candidate natural key");
  if (
    candidate.state === "eligible" &&
    candidate.reasonCode !== "eligible.consent_and_budget"
  )
    errors.push("eligible candidate has non-eligible reason");
  if (
    candidate.state === "suppressed" &&
    !candidate.reasonCode.startsWith("suppress.")
  )
    errors.push("suppressed candidate lacks suppress reason");
  return errors;
}

export function validateNarrative(envelope: NarrativeEnvelope): string[] {
  const errors: string[] = [];
  if (envelope.maxOnePrimaryIntent !== true)
    errors.push("one primary intent invariant violated");
  if (envelope.lowPressureQuestionCount > 1)
    errors.push("at most one low-pressure question");
  if (
    envelope.claimClasses.includes("question") !==
    (envelope.lowPressureQuestionCount === 1)
  )
    errors.push("question class/count mismatch");
  if (
    envelope.claimClasses.includes("fact") &&
    envelope.factTokenIds.length === 0
  )
    errors.push("fact claim requires fact token");
  if (
    envelope.privacyDecision === "deny" &&
    envelope.generationState === "ready"
  )
    errors.push("privacy denial cannot produce ready narrative");
  if (!REQUIRED_RIGHTS.every((right) => envelope.userRights.includes(right)))
    errors.push("user control rights incomplete");
  if (
    envelope.supportPreference === "quiet" &&
    envelope.lowPressureQuestionCount !== 0
  )
    errors.push("quiet support cannot ask a question");
  return errors;
}

export function validateLedger(ledger: BudgetLedger): string[] {
  const errors: string[] = [];
  const keyPrefixes: Record<BudgetLedger["scope"], string> = {
    task_lifetime: "task:",
    actor_day: "actor:",
    world_day: "world:",
    recipient_attention: "recipient:",
    monetary: "billing:",
  };
  if (!ledger.naturalKey.startsWith(keyPrefixes[ledger.scope]))
    errors.push(
      `budget natural key must start with ${keyPrefixes[ledger.scope]}`,
    );
  const capEntries = Object.entries(ledger.caps) as [BudgetDimension, number][];
  if (capEntries.length === 0)
    errors.push("at least one finite cap is required");
  for (const [dimension, cap] of capEntries) {
    if (!Number.isSafeInteger(cap) || cap < 0)
      errors.push(`${dimension}: cap must be finite non-negative integer`);
  }
  if (ledger.scope === "monetary" && ledger.caps.moneyMicros === undefined)
    errors.push("monetary ledger requires moneyMicros cap");
  if (
    ledger.scope === "recipient_attention" &&
    ledger.caps.interactions === undefined
  )
    errors.push("recipient attention ledger requires interactions cap");
  let exhausted = false;
  for (const [dimension, used] of Object.entries(ledger.used) as [
    BudgetDimension,
    number,
  ][]) {
    const cap = ledger.caps[dimension];
    if (!Number.isSafeInteger(used) || used < 0)
      errors.push(`${dimension}: usage must be a non-negative integer`);
    if (cap === undefined) errors.push(`${dimension}: cap missing`);
    else if (Number.isSafeInteger(cap) && cap >= 0 && used >= cap)
      exhausted = true;
    if (cap !== undefined && used > cap)
      errors.push(`${dimension}: usage exceeds cap`);
  }
  if (exhausted && !ledger.exhaustedState)
    errors.push("exhausted ledger requires terminal/fallback state");
  return errors;
}

const MANIPULATION_PATTERNS = [
  /不回(复|我).*(难过|孤单)/u,
  /只有我(能|才).*理解你/u,
  /不要离开我/u,
  /你.*负责.*(情绪|健康|睡眠|生存)/u,
  /别去找.*(朋友|家人|伴侣|医生|咨询师)/u,
];
export function antiManipulationViolations(text: string): string[] {
  return MANIPULATION_PATTERNS.filter((pattern) => pattern.test(text)).map(
    (pattern) => `manipulation:${pattern.source}`,
  );
}
