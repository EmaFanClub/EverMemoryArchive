import { z } from "zod";

export const ModelExitKindSchema = z.enum([
  "text",
  "embedding",
  "classifier",
  "evaluator",
  "tool_call",
]);
export type ModelExitKind = z.infer<typeof ModelExitKindSchema>;
export const ModelExecutionStageSchema = z.enum(["production", "rb2", "g2"]);
export type ModelExecutionStage = z.infer<typeof ModelExecutionStageSchema>;

export const ModelExitRegistrationSchema = z
  .object({
    id: z.string().regex(/^ema\.[a-z0-9_.-]+$/),
    kind: ModelExitKindSchema,
    owner: z.enum(["runtime", "memory", "qa"]),
    sourceBoundary: z.string().min(1),
    purpose: z.string().min(1),
    maximumAttemptsPerNaturalKey: z.number().int().min(0).max(16),
    maximumInputTokens: z.number().int().min(0),
    maximumOutputTokens: z.number().int().min(0),
    authority: z.literal("proposal_only"),
    mayWriteAuthority: z.literal(false),
    mayExecuteTool: z.literal(false),
    requiresPersistentAtomicAdmission: z.literal(true),
    approvedStages: z.array(ModelExecutionStageSchema),
  })
  .strict();
export type ModelExitRegistration = z.infer<typeof ModelExitRegistrationSchema>;

const common = {
  maximumAttemptsPerNaturalKey: 1,
  authority: "proposal_only",
  mayWriteAuthority: false,
  mayExecuteTool: false,
  requiresPersistentAtomicAdmission: true,
} as const;
/** Closed authorization registry. RB2/G2 deliberately have no approved entry. */
export const MODEL_EXIT_REGISTRY = [
  {
    ...common,
    id: "ema.settings.llm-probe.text",
    kind: "text",
    owner: "runtime",
    sourceBoundary: "settings probe",
    purpose: "operator-requested connection probe",
    maximumInputTokens: 128,
    maximumOutputTokens: 32,
    approvedStages: ["production"],
  },
  {
    ...common,
    id: "ema.actor.chat.text",
    kind: "text",
    owner: "runtime",
    sourceBoundary: "actor/chat agent",
    purpose: "actor conversational response",
    maximumInputTokens: 32000,
    maximumOutputTokens: 4000,
    approvedStages: ["production"],
  },
  {
    ...common,
    id: "ema.scheduler.actor.text",
    kind: "text",
    owner: "runtime",
    sourceBoundary: "scheduler background agent",
    purpose: "bounded scheduled actor task",
    maximumInputTokens: 32000,
    maximumOutputTokens: 4000,
    approvedStages: ["production"],
  },
  {
    ...common,
    id: "ema.settings.embedding-probe.embedding",
    kind: "embedding",
    owner: "memory",
    sourceBoundary: "settings embedding probe",
    purpose: "operator-requested embedding probe",
    maximumInputTokens: 128,
    maximumOutputTokens: 0,
    approvedStages: ["production"],
  },
  {
    ...common,
    id: "ema.memory.index.embedding",
    kind: "embedding",
    owner: "memory",
    sourceBoundary: "memory vector indexing",
    purpose: "long-term memory index vector",
    maximumInputTokens: 16000,
    maximumOutputTokens: 0,
    approvedStages: ["production"],
  },
  {
    ...common,
    id: "ema.memory.search.embedding",
    kind: "embedding",
    owner: "memory",
    sourceBoundary: "memory vector search",
    purpose: "long-term memory query vector",
    maximumInputTokens: 16000,
    maximumOutputTokens: 0,
    approvedStages: ["production"],
  },
  {
    ...common,
    id: "ema.s1.g2-runner.tool-call",
    kind: "tool_call",
    owner: "qa",
    sourceBoundary: "isolated G2 runner",
    purpose: "side-effect-free G2 evidence proposal",
    maximumInputTokens: 32000,
    maximumOutputTokens: 4000,
    approvedStages: [],
  },
  {
    ...common,
    id: "ema.s1.g2-production.tool-call",
    kind: "tool_call",
    owner: "runtime",
    sourceBoundary: "G2 production adapter",
    purpose: "grounded presentation proposal",
    maximumInputTokens: 8000,
    maximumOutputTokens: 256,
    approvedStages: [],
  },
] as const satisfies readonly ModelExitRegistration[];

const parsedRegistry = MODEL_EXIT_REGISTRY.map((x) =>
  ModelExitRegistrationSchema.parse(x),
);
const byId = new Map(parsedRegistry.map((x) => [x.id, x]));
if (byId.size !== parsedRegistry.length)
  throw new Error("duplicate model exit registration");

export interface ModelCallsiteAdmission {
  exitId: string;
  kind: ModelExitKind;
  naturalKey: string;
  stage: ModelExecutionStage;
  stageApproval: string;
}
export function resolveModelProviderAdmission(
  input: ModelCallsiteAdmission,
): ModelExitRegistration {
  if (!input.naturalKey.trim() || input.naturalKey.length > 512)
    throw new Error("invalid_model_natural_key");
  const entry = byId.get(input.exitId);
  if (!entry || entry.kind !== input.kind)
    throw new Error("unregistered_model_exit");
  const expected = `ema-stage-approval:${input.stage}:${entry.id}`;
  if (
    !entry.approvedStages.includes(input.stage) ||
    input.stageApproval !== expected
  )
    throw new Error("model_exit_stage_not_approved");
  return entry;
}
export function productionStageApproval(exitId: string) {
  return `ema-stage-approval:production:${exitId}`;
}
export function auditModelExitCoverage(
  observed: readonly { id: string; kind: ModelExitKind }[],
) {
  const unregistered = observed.filter((x) => {
    const e = byId.get(x.id);
    return !e || e.kind !== x.kind;
  });
  return {
    observed: observed.length,
    registered: observed.length - unregistered.length,
    unregistered,
  };
}

export function modelExecutionReservation(
  entry: ModelExitRegistration,
  naturalKey: string,
  inputTokens: number,
  outputTokens: number,
) {
  const reservedInputTokens = Math.max(0, Math.floor(inputTokens));
  const reservedOutputTokens = Math.max(0, Math.floor(outputTokens));
  if (
    reservedInputTokens > entry.maximumInputTokens ||
    reservedOutputTokens > entry.maximumOutputTokens
  )
    throw new Error("model_exit_token_cap_exceeded");
  return {
    exitId: entry.id,
    naturalKey,
    kind: entry.kind,
    maximumAttempts: entry.maximumAttemptsPerNaturalKey,
    maximumInputTokens: entry.maximumInputTokens,
    maximumOutputTokens: entry.maximumOutputTokens,
    reservedInputTokens,
    reservedOutputTokens,
  };
}
