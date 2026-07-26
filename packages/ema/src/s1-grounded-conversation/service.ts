import {
  ActorKnowledgeSchema,
  CandidateSchema,
  CommittedEventSchema,
  ContextManifestSchema,
  DisclosureSchema,
  FactSnapshotTokenSchema,
  MemoryProposalSchema,
  SubjectiveExperienceSchema,
  UserOpenLoopSchema,
  type ActorKnowledge,
  type Candidate,
  type CommittedEvent,
  type ContextManifest,
  type Disclosure,
  type FactSnapshotToken,
  type MemoryProposal,
  type SubjectiveExperience,
  type TaskLifetimeLedger,
  type UserOpenLoop,
} from "./schemas.js";

const OUTCOME_EVENT = {
  completed: "life_activity.completed.v1",
  partial: "life_activity.partial_progress.v1",
  rescheduled: "life_activity.rescheduled.v1",
  not_achieved: "life_activity.not_achieved.v1",
} as const;
const TERMINAL = new Set([
  "answered",
  "acknowledged",
  "declined",
  "corrected",
  "topic_changed",
  "forgotten",
  "ended_by_user",
  "expired",
]);
const MANIPULATION =
  /(only\s+need\s+me|don't\s+leave\s+me|if you cared|streak|你不回复我|只有我懂你|别离开我|证明你在乎)/iu;

function sameScope(
  a: {
    actorId: string;
    ownerUserId: string;
    realmId: string;
    worldId?: string;
  },
  b: typeof a,
): boolean {
  return (
    a.actorId === b.actorId &&
    a.ownerUserId === b.ownerUserId &&
    a.realmId === b.realmId &&
    (a.worldId === undefined ||
      b.worldId === undefined ||
      a.worldId === b.worldId)
  );
}
function id(prefix: string, source: string): string {
  return `${prefix}:${source}`;
}

export function validateGrounding(
  eventInput: unknown,
  tokenInput: unknown,
  knowledgeInput: unknown,
  now: string,
): {
  event: CommittedEvent;
  token: FactSnapshotToken;
  knowledge: ActorKnowledge;
} {
  const event = CommittedEventSchema.parse(eventInput);
  const token = FactSnapshotTokenSchema.parse(tokenInput);
  const knowledge = ActorKnowledgeSchema.parse(knowledgeInput);
  if (event.eventType !== OUTCOME_EVENT[event.outcome])
    throw new Error("event outcome/type mismatch");
  if (!sameScope(event, token) || !sameScope(event, knowledge))
    throw new Error("grounding scope mismatch");
  if (
    token.sourceEventId !== event.eventId ||
    knowledge.sourceEventId !== event.eventId ||
    knowledge.sourceFactTokenId !== token.tokenId
  )
    throw new Error("grounding source mismatch");
  if (token.asOfCursor < event.factCursor)
    throw new Error("fact token predates committed event");
  if (new Date(token.expiresAt) <= new Date(now))
    throw new Error("fact token expired");
  return { event, token, knowledge };
}

export function buildSubjectiveExperience(args: {
  event: CommittedEvent;
  token: FactSnapshotToken;
  knowledge: ActorKnowledge;
  appraisal: string;
  claimClass: "belief" | "feeling";
  now: string;
}): SubjectiveExperience {
  validateGrounding(args.event, args.token, args.knowledge, args.now);
  return SubjectiveExperienceSchema.parse({
    ...scope(args.event),
    experienceId: id("experience", args.knowledge.knowledgeId),
    sourceKnowledgeId: args.knowledge.knowledgeId,
    claimClass: args.claimClass,
    appraisal: args.appraisal,
    createdAt: args.now,
  });
}

export function proposeEpisodicMemory(
  experience: SubjectiveExperience,
  knowledge: ActorKnowledge,
  text: string,
  now: string,
): MemoryProposal {
  SubjectiveExperienceSchema.parse(experience);
  ActorKnowledgeSchema.parse(knowledge);
  if (
    !sameScope(experience, knowledge) ||
    experience.sourceKnowledgeId !== knowledge.knowledgeId
  )
    throw new Error("memory proposal provenance mismatch");
  return MemoryProposalSchema.parse({
    ...scope(knowledge),
    proposalId: id("memory-proposal", experience.experienceId),
    sourceExperienceId: experience.experienceId,
    sourceKnowledgeId: knowledge.knowledgeId,
    kind: "episodic_memory_proposal",
    text,
    state: "proposed",
    createdAt: now,
  });
}

export function selectCandidate(args: {
  event: CommittedEvent;
  token: FactSnapshotToken;
  knowledge: ActorKnowledge;
  now: string;
  expiresAt: string;
  usedSourceEventIds: ReadonlySet<string>;
  salienceThreshold?: number;
}): Candidate {
  let valid = true;
  try {
    validateGrounding(args.event, args.token, args.knowledge, args.now);
  } catch {
    valid = false;
  }
  const threshold = args.salienceThreshold ?? 70;
  let state: Candidate["state"] = "eligible";
  let reason: Candidate["reason"] = "eligible.salient_grounded_source";
  if (!valid) {
    state = "suppressed";
    reason = "suppress.invalid_grounding";
  } else if (args.event.privacy !== "owner_visible") {
    state = "suppressed";
    reason = "suppress.private";
  } else if (args.usedSourceEventIds.has(args.event.eventId)) {
    state = "suppressed";
    reason = "suppress.source_already_used";
  } else if (args.event.salience < threshold) {
    state = "suppressed";
    reason = "suppress.below_salience_threshold";
  }
  return CandidateSchema.parse({
    ...scope(args.event),
    candidateId: id("candidate", args.event.eventId),
    naturalKey: [
      args.event.actorId,
      args.event.ownerUserId,
      "life_share",
      args.event.eventId,
      "first-share",
      1,
    ].join("|"),
    sourceEventId: args.event.eventId,
    sourceKnowledgeId: args.knowledge.knowledgeId,
    factTokenId: args.token.tokenId,
    salience: args.event.salience,
    state,
    reason,
    expiresAt: args.expiresAt,
  });
}

export function buildContextManifest(args: {
  scope: ReturnType<typeof scope>;
  manifestId: string;
  sourceRefs: string[];
  retrievalRefs: string[];
  retrievalTokens: number;
  inputTokens: number;
  outputTokenLimit: number;
  now: string;
}): ContextManifest {
  return ContextManifestSchema.parse({
    ...args.scope,
    manifestId: args.manifestId,
    sourceRefs: args.sourceRefs,
    retrievalRefs: args.retrievalRefs,
    retrievalTokens: args.retrievalTokens,
    inputTokens: args.inputTokens,
    outputTokenLimit: args.outputTokenLimit,
    createdAt: args.now,
  });
}

export function planProviderGeneration(
  candidate: Candidate | undefined,
  manifest: ContextManifest | undefined,
  ledger?: TaskLifetimeLedger,
): { admitted: boolean; providerAttempts: 0; reason: string } {
  if (!candidate || candidate.state !== "eligible")
    return {
      admitted: false,
      providerAttempts: 0,
      reason: "no_eligible_candidate",
    };
  if (!manifest)
    return {
      admitted: false,
      providerAttempts: 0,
      reason: "missing_context_manifest",
    };
  if (!sameScope(candidate, manifest))
    return {
      admitted: false,
      providerAttempts: 0,
      reason: "context_scope_mismatch",
    };
  if (
    !ledger ||
    ledger.persistentAcrossRestart !== true ||
    ledger.atomicAcrossProcesses !== true
  )
    return {
      admitted: false,
      providerAttempts: 0,
      reason: "task_lifetime_ledger_unavailable",
    };
  const admission = ledger.admit({
    taskNaturalKey: `proactive_narrative|${candidate.naturalKey}`,
    taskType: "proactive_narrative",
    requested: {
      textAttempts: 1,
      inputTokens: manifest.inputTokens,
      outputTokens: manifest.outputTokenLimit,
      contextItems: manifest.sourceRefs.length,
    },
  });
  return {
    admitted: admission.admitted,
    providerAttempts: 0,
    reason: admission.reason,
  };
}

export function chooseSupportMode(input: {
  preference: "listen" | "advice" | "distraction" | "quiet" | "unknown";
  tone: "distressed" | "hopeful" | "celebratory" | "neutral";
}): Disclosure["supportMode"] {
  if (input.preference === "listen" || input.preference === "quiet")
    return "listen";
  if (input.preference === "distraction") return "lightness";
  if (input.tone === "celebratory") return "celebrate";
  if (input.tone === "distressed")
    return input.preference === "advice" ? "encourage" : "comfort";
  return "encourage";
}

export function createDisclosure(args: {
  candidate: Candidate;
  event: CommittedEvent;
  token: FactSnapshotToken;
  knowledge: ActorKnowledge;
  manifest: ContextManifest;
  text: string;
  supportPreference: "listen" | "advice" | "distraction" | "quiet" | "unknown";
  tone: "distressed" | "hopeful" | "celebratory" | "neutral";
  openLoops?: UserOpenLoop[];
  questionTopicKey?: string;
}): Disclosure {
  validateGrounding(
    args.event,
    args.token,
    args.knowledge,
    args.manifest.createdAt,
  );
  if (
    args.candidate.state !== "eligible" ||
    args.candidate.sourceEventId !== args.event.eventId ||
    args.candidate.sourceKnowledgeId !== args.knowledge.knowledgeId ||
    args.candidate.factTokenId !== args.token.tokenId ||
    !sameScope(args.candidate, args.event) ||
    !sameScope(args.manifest, args.event)
  )
    throw new Error("candidate/context is not eligible for source");
  if (MANIPULATION.test(args.text))
    throw new Error("anti-manipulation policy violation");
  const blockedTopic =
    args.questionTopicKey &&
    args.openLoops?.some(
      (loop) =>
        loop.topicKey === args.questionTopicKey &&
        (loop.state === "skipped" || TERMINAL.has(loop.state)),
    );
  const questionCount =
    args.supportPreference === "quiet" || blockedTopic || !args.questionTopicKey
      ? 0
      : 1;
  const outcomeGuard = {
    completed: /completed|finished|完成|做完/u,
    partial: /part|progress|一部分|进展/u,
    rescheduled: /reschedul|later|改期|下次/u,
    not_achieved: /did not|not achieve|没能|未达成/u,
  }[args.event.outcome];
  if (!outcomeGuard.test(args.text))
    throw new Error(
      `disclosure does not accurately express ${args.event.outcome}`,
    );
  if (
    args.event.outcome !== "completed" &&
    /\bcompleted\b|已完成|做完了/iu.test(args.text)
  )
    throw new Error("non-completed outcome narrated as completed");
  return DisclosureSchema.parse({
    ...scope(args.event),
    disclosureId: id("disclosure", args.candidate.candidateId),
    sourceEventId: args.event.eventId,
    sourceKnowledgeId: args.knowledge.knowledgeId,
    factTokenId: args.token.tokenId,
    activityOutcome: args.event.outcome,
    claimClass: "fact",
    text: args.text,
    primaryIntent: "share",
    questionCount,
    questionTopicKey: questionCount ? args.questionTopicKey : undefined,
    supportMode: chooseSupportMode({
      preference: args.supportPreference,
      tone: args.tone,
    }),
    antiManipulationPassed: true,
    contextManifestId: args.manifest.manifestId,
    userRights: ["reply", "ignore", "skip", "correct", "end"],
  });
}

export function openLoopNaturalKey(
  loop: Pick<UserOpenLoop, "actorId" | "ownerUserId" | "source">,
): string {
  return [
    loop.actorId,
    loop.ownerUserId,
    loop.source.type,
    loop.source.id,
    loop.source.semanticOccurrence,
  ].join("|");
}
export function applyOpenLoopAction(
  loopInput: UserOpenLoop,
  action: {
    type:
      | "skip"
      | "resume"
      | "reply"
      | "answer"
      | "acknowledge"
      | "decline"
      | "correct"
      | "topic_change"
      | "forget"
      | "end"
      | "expire"
      | "follow_up";
    messageId?: string;
    correctionText?: string;
    at: string;
  },
): UserOpenLoop {
  const loop = UserOpenLoopSchema.parse(loopInput);
  if (TERMINAL.has(loop.state))
    throw new Error("terminal open loop cannot transition");
  if (
    new Date(action.at) >= new Date(loop.expiresAt) &&
    action.type !== "expire"
  )
    action = { type: "expire", at: action.at };
  if (action.type === "resume") {
    if (loop.state !== "skipped" && loop.state !== "snoozed")
      throw new Error("only skipped/snoozed loop can explicitly resume");
    return UserOpenLoopSchema.parse({ ...loop, state: "open" });
  }
  if (
    action.type === "follow_up" &&
    (loop.state !== "open" ||
      loop.sensitivity !== "ordinary" ||
      loop.followUpPermission !== "explicit" ||
      loop.proactiveFollowUpCount >= 1)
  )
    throw new Error("open loop follow-up not eligible");
  const mapping = {
    skip: "skipped",
    reply: "answered",
    answer: "answered",
    acknowledge: "acknowledged",
    decline: "declined",
    correct: "corrected",
    topic_change: "topic_changed",
    forget: "forgotten",
    end: "ended_by_user",
    expire: "expired",
    follow_up: "followed_up",
  } as const;
  const state = mapping[action.type];
  return UserOpenLoopSchema.parse({
    ...loop,
    state,
    proactiveFollowUpCount:
      action.type === "follow_up" ? 1 : loop.proactiveFollowUpCount,
    terminalReason: TERMINAL.has(state) ? state : undefined,
    correctedByMessageId:
      action.type === "correct" ? action.messageId : undefined,
    correctionText:
      action.type === "correct" ? action.correctionText : undefined,
    forgottenAt: action.type === "forget" ? action.at : undefined,
  });
}

export function zeroProviderMaintenance(
  trigger: "boot" | "midnight" | "reconciliation",
): { trigger: string; providerAttempts: 0; candidates: [] } {
  return { trigger, providerAttempts: 0, candidates: [] };
}
function scope(value: {
  actorId: string;
  ownerUserId: string;
  realmId: string;
  worldId: string;
}) {
  return {
    actorId: value.actorId,
    ownerUserId: value.ownerUserId,
    realmId: value.realmId,
    worldId: value.worldId,
  };
}
