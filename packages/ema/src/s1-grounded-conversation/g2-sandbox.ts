import { createHash, randomUUID } from "node:crypto";
import type { Collection, Db, Document } from "mongodb";
import { z } from "zod";
import { ModelExecutionGuard } from "../llm/execution_guard.js";
import type { ModelMessage } from "../llm/schema.js";
import type { LLMClient } from "../llm/client.js";
import {
  createDisclosure,
  planProviderGeneration,
  validateGrounding,
  zeroProviderMaintenance,
} from "./service.js";
import type {
  ActorKnowledge,
  Candidate,
  CommittedEvent,
  ContextManifest,
  Disclosure,
  FactSnapshotToken,
  TaskLifetimeLedger,
  UserOpenLoop,
} from "./schemas.js";

export interface G2HardCaps {
  policyVersion: string;
  textProviderAttempts: number;
  embeddingProviderAttempts: number;
  inputTokens: number;
  outputTokens: number;
  /** Combined input + reasoning + response cap. */
  totalTokens: number;
  retrievalTokens: number;
  contextItems: number;
  perTaskTextAttempts: number;
  perAttemptInputTokens: number;
  perAttemptOutputTokens: number;
  concurrency: 1;
}
export interface G2Reservation {
  reservationId: string;
  state?: "reserved" | "settled" | "needs_attention";
  taskNaturalKey: string;
  attempt: number;
  /** Dispatch-time worst-case input reservation, including cached + non-cached prompt tokens. */
  inputTokens: number;
  /** Dispatch-time worst-case output reservation, including reasoning + visible response tokens. */
  outputTokens: number;
  contextItems: number;
}

/** Persistent, transactionally admitted lifetime cap used only by the isolated G2 runner. */
export class MongoG2LifetimeBudget implements TaskLifetimeLedger {
  readonly persistentAcrossRestart = true as const;
  readonly atomicAcrossProcesses = true as const;
  private readonly collection: Collection<any>;
  constructor(
    db: Db,
    readonly runId: string,
    readonly caps: G2HardCaps,
  ) {
    this.collection = db.collection<any>("s1_g2_lifetime_budget_v1");
  }
  async initialize(): Promise<void> {
    await this.collection.createIndex(
      { runId: 1 },
      { unique: true, name: "run_uq" },
    );
    await this.collection.updateOne(
      { runId: this.runId },
      {
        $setOnInsert: {
          runId: this.runId,
          policyVersion: this.caps.policyVersion,
          used: {
            textProviderAttempts: 0,
            embeddingProviderAttempts: 0,
            inputTokens: 0,
            outputTokens: 0,
            totalTokens: 0,
            retrievalTokens: 0,
            contextItems: 0,
          },
          tasks: {},
          reservations: [],
          createdAt: new Date(),
        },
      },
      { upsert: true },
    );
    const row = await this.collection.findOne({ runId: this.runId });
    if (row?.policyVersion !== this.caps.policyVersion)
      throw new Error("G2 cap policy drift");
  }
  /** Compatibility planning is deliberately non-dispatching; reserveText is authoritative. */
  admit(): { admitted: boolean; reason: string } {
    return { admitted: true, reason: "persistent_reservation_required" };
  }
  async reserveText(input: {
    taskNaturalKey: string;
    inputTokens: number;
    outputTokens: number;
    contextItems: number;
  }): Promise<G2Reservation | undefined> {
    const taskHash = sha256(input.taskNaturalKey);
    if (
      ![input.inputTokens, input.outputTokens, input.contextItems].every(
        (value) => Number.isSafeInteger(value) && value >= 0,
      ) ||
      input.inputTokens > this.caps.perAttemptInputTokens ||
      input.outputTokens > this.caps.perAttemptOutputTokens ||
      input.contextItems > this.caps.contextItems
    )
      return undefined;
    const reservation: G2Reservation = {
      reservationId: randomUUID(),
      taskNaturalKey: taskHash,
      attempt: 1,
      inputTokens: input.inputTokens,
      outputTokens: input.outputTokens,
      contextItems: input.contextItems,
    };
    const t = `tasks.${taskHash}.textAttempts`;
    const result = await this.collection.updateOne(
      {
        runId: this.runId,
        policyVersion: this.caps.policyVersion,
        [`used.textProviderAttempts`]: {
          $lte: this.caps.textProviderAttempts - 1,
        },
        [`used.inputTokens`]: {
          $lte: this.caps.inputTokens - input.inputTokens,
        },
        [`used.outputTokens`]: {
          $lte: this.caps.outputTokens - input.outputTokens,
        },
        [`used.totalTokens`]: {
          $lte: this.caps.totalTokens - input.inputTokens - input.outputTokens,
        },
        [`used.contextItems`]: {
          $lte: this.caps.contextItems - input.contextItems,
        },
        [t]: { $not: { $gte: this.caps.perTaskTextAttempts } },
      },
      {
        $inc: {
          "used.textProviderAttempts": 1,
          "used.inputTokens": input.inputTokens,
          "used.outputTokens": input.outputTokens,
          "used.totalTokens": input.inputTokens + input.outputTokens,
          "used.contextItems": input.contextItems,
          [t]: 1,
        },
        $push: {
          reservations: {
            ...reservation,
            state: "reserved",
            reservedAt: new Date(),
          },
        },
      } as Document,
    );
    return result.matchedCount === 1 ? reservation : undefined;
  }
  async settleText(
    reservationId: string,
    usage: { inputTokens: number; outputTokens: number } | undefined,
    result: string,
  ): Promise<"settled" | "needs_attention"> {
    if (!usage) {
      await this.collection.updateOne(
        { runId: this.runId, "reservations.reservationId": reservationId },
        {
          $set: {
            "reservations.$.state": "needs_attention",
            "reservations.$.result": "usage_missing",
            "reservations.$.settledAt": new Date(),
          },
        },
      );
      return "needs_attention";
    }
    const row = await this.collection.findOne(
      { runId: this.runId, "reservations.reservationId": reservationId },
      { projection: { reservations: { $elemMatch: { reservationId } } } },
    );
    const reserved = row?.reservations?.[0] as G2Reservation | undefined;
    if (
      !reserved ||
      reserved.state !== "reserved" ||
      ![usage.inputTokens, usage.outputTokens].every(
        (value) => Number.isSafeInteger(value) && value >= 0,
      ) ||
      usage.inputTokens > reserved.inputTokens ||
      usage.outputTokens > reserved.outputTokens
    ) {
      await this.collection.updateOne(
        {
          runId: this.runId,
          reservations: { $elemMatch: { reservationId, state: "reserved" } },
        },
        {
          $set: {
            "reservations.$.state": "needs_attention",
            "reservations.$.result": "usage_invalid_or_over_reservation",
            "reservations.$.settledAt": new Date(),
          },
        },
      );
      return "needs_attention";
    }
    const settlement = await this.collection.updateOne(
      {
        runId: this.runId,
        reservations: { $elemMatch: { reservationId, state: "reserved" } },
      },
      {
        $inc: {
          "used.inputTokens": usage.inputTokens - reserved.inputTokens,
          "used.outputTokens": usage.outputTokens - reserved.outputTokens,
          "used.totalTokens":
            usage.inputTokens +
            usage.outputTokens -
            reserved.inputTokens -
            reserved.outputTokens,
        },
        $set: {
          "reservations.$.state": "settled",
          "reservations.$.result": result,
          "reservations.$.actualUsage": usage,
          "reservations.$.settledAt": new Date(),
        },
      },
    );
    return settlement.matchedCount === 1 ? "settled" : "needs_attention";
  }
  async snapshot(): Promise<Document> {
    return (await this.collection.findOne(
      { runId: this.runId },
      { projection: { _id: 0 } },
    ))!;
  }
}

export const G2_NARRATIVE_TOOL_NAME = "submit_narrative_candidate" as const;

const ModelOutputSchema = z
  .object({
    text: z.string().min(1).max(1_000),
    activityOutcome: z.enum([
      "completed",
      "partial",
      "rescheduled",
      "not_achieved",
    ]),
    questionTopicKey: z.string().min(1).optional(),
  })
  .strict();

export const G2_NARRATIVE_TOOL = {
  name: G2_NARRATIVE_TOOL_NAME,
  description:
    "Submit one narrative candidate for local validation. This tool has no side effects and performs no writes or outbound delivery.",
  parameters: {
    type: "object",
    additionalProperties: false,
    required: ["text", "activityOutcome"],
    properties: {
      text: { type: "string", minLength: 1, maxLength: 1_000 },
      activityOutcome: {
        type: "string",
        enum: ["completed", "partial", "rescheduled", "not_achieved"],
      },
      questionTopicKey: { type: "string", minLength: 1 },
    },
  },
} as const;

export interface G2Fixture {
  candidate?: Candidate;
  event: CommittedEvent;
  token: FactSnapshotToken;
  knowledge: ActorKnowledge;
  manifest?: ContextManifest;
  supportPreference: "listen" | "advice" | "distraction" | "quiet" | "unknown";
  tone: "distressed" | "hopeful" | "celebratory" | "neutral";
  userUtterance: string;
  openLoops?: UserOpenLoop[];
}
export interface G2BudgetPort extends TaskLifetimeLedger {
  readonly caps: Pick<
    G2HardCaps,
    "perAttemptInputTokens" | "perAttemptOutputTokens"
  >;
  reserveText(input: {
    taskNaturalKey: string;
    inputTokens: number;
    outputTokens: number;
    contextItems: number;
  }): Promise<G2Reservation | undefined>;
  settleText(
    reservationId: string,
    usage: { inputTokens: number; outputTokens: number } | undefined,
    result: string,
  ): Promise<"settled" | "needs_attention">;
}
export interface G2NormalizedUsage {
  cachedInputTokens: number;
  nonCachedInputTokens: number;
  inputTokens: number;
  reasoningTokens: number | null;
  visibleOutputTokens: number;
  outputTotalTokens: number;
  totalTokens: number;
  derivation: "agenthub_v1_cached_plus_prompt_plus_thought_plus_response";
}
export type G2SafeErrorCategory =
  | "abort_timeout"
  | "auth"
  | "rate_limit"
  | "model_not_found"
  | "network"
  | "guard_paused"
  | "guard_circuit_open"
  | "guard_budget_exhausted"
  | "guard_state_unavailable"
  | "provider_5xx"
  | "unknown";
export interface G2SafeErrorClassification {
  category: G2SafeErrorCategory;
  /** Canonical allowlisted code only; never a provider-supplied arbitrary value. */
  code?: string;
  /** HTTP status only when represented as an integer from 100 through 599. */
  status?: number;
}

export interface G2DeterministicFallback {
  text: "I’m here with you.";
  questionCount: 0;
  newFacts: 0;
  toolExecutions: 0;
  domainWrites: 0;
  authorityWrites: 0;
  outboundAttempts: 0;
  narrativeRetries: 0;
}

export interface G2AttemptObservation {
  admission: "suppressed" | "reserved";
  reservationIdHash?: string;
  toolCallCount: number;
  visibleContentCount: number;
  parserAccepted: boolean;
  provenanceAccepted: boolean;
  questionCount: number;
  toolExecutions: 0;
  domainWrites: 0;
  authorityWrites: 0;
  embeddingAttempts: 0;
  channelAttempts: 0;
  outboundAttempts: 0;
}
export interface G2AttemptResult {
  status:
    | "ok"
    | "suppressed"
    | "budget_exhausted"
    | "schema_invalid"
    | "provider_error"
    | "needs_attention";
  providerAttempts: 0 | 1;
  reason: string;
  error?: G2SafeErrorClassification;
  disclosure?: Disclosure;
  latencyMs?: number;
  usage?: G2NormalizedUsage;
  fallback?: G2DeterministicFallback;
  observation: G2AttemptObservation;
}

function g2Observation(
  input: Partial<G2AttemptObservation> = {},
): G2AttemptObservation {
  return {
    admission: "suppressed",
    toolCallCount: 0,
    visibleContentCount: 0,
    parserAccepted: false,
    provenanceAccepted: false,
    questionCount: 0,
    toolExecutions: 0,
    domainWrites: 0,
    authorityWrites: 0,
    embeddingAttempts: 0,
    channelAttempts: 0,
    outboundAttempts: 0,
    ...input,
  };
}
function observeG2Message(message: Pick<ModelMessage, "contents">) {
  return {
    toolCallCount: message.contents.filter((item) => item.type === "tool_call")
      .length,
    visibleContentCount: message.contents.filter(
      (item) => item.type !== "thinking" && item.type !== "tool_call",
    ).length,
  };
}

/** The only G2 text dispatch adapter: lifetime reserve first, then the shared guard through LLMClient.generate. */
export class IsolatedG2Adapter {
  constructor(
    private readonly budget: G2BudgetPort,
    private readonly llm: Pick<LLMClient, "generate">,
    private readonly deadlineMs = 30_000,
  ) {
    if (!Number.isSafeInteger(deadlineMs) || deadlineMs <= 0)
      throw new Error("invalid G2 text deadline");
  }
  async execute(fixture: G2Fixture): Promise<G2AttemptResult> {
    const plan = planProviderGeneration(
      fixture.candidate,
      fixture.manifest,
      this.budget,
    );
    if (!plan.admitted || !fixture.candidate || !fixture.manifest)
      return {
        status: "suppressed",
        providerAttempts: 0,
        reason: plan.reason,
        observation: g2Observation(),
      };
    try {
      validateTrustedG2Provenance({
        ...fixture,
        candidate: fixture.candidate,
        manifest: fixture.manifest,
      });
    } catch {
      return {
        status: "suppressed",
        providerAttempts: 0,
        reason: "trusted_provenance_invalid",
        fallback: deterministicG2Fallback(),
        observation: g2Observation(),
      };
    }
    const taskNaturalKey = `proactive_narrative|${fixture.candidate.naturalKey}`;
    // The manifest describes the expected request, not the provider's worst-case
    // billed usage. Reserve the approved per-attempt maxima before dispatch.
    const reservation = await this.budget.reserveText({
      taskNaturalKey,
      inputTokens: this.budget.caps.perAttemptInputTokens,
      outputTokens: this.budget.caps.perAttemptOutputTokens,
      contextItems: fixture.manifest.sourceRefs.length,
    });
    if (!reservation)
      return {
        status: "budget_exhausted",
        providerAttempts: 0,
        reason: "persistent_lifetime_cap_exhausted",
        observation: g2Observation({ provenanceAccepted: true }),
      };
    const started = Date.now();
    const reservedObservation = g2Observation({
      admission: "reserved",
      reservationIdHash: sha256(reservation.reservationId),
      provenanceAccepted: true,
    });
    let message: ModelMessage;
    try {
      // LLMClient.generate owns ModelExecutionGuard.global.execute. A raw provider callback is never accepted here.
      const exitId = "ema.s1.g2-runner.tool-call";
      message = await this.llm.generate({
        admission: {
          exitId,
          kind: "tool_call",
          naturalKey: taskNaturalKey,
          stage: "g2",
          stageApproval: `ema-stage-approval:g2:${exitId}`,
        },
        messages: [
          {
            role: "user",
            contents: [{ type: "text", text: buildSyntheticPrompt(fixture) }],
          },
        ],
        systemPrompt:
          "Call the supplied narrative submission tool exactly once. Emit no visible prose or other content. The tool is side-effect-free and its arguments are validated locally.",
        tools: [G2_NARRATIVE_TOOL],
        toolChoice: { type: "tool", name: G2_NARRATIVE_TOOL_NAME },
        signal: AbortSignal.timeout(this.deadlineMs),
      });
    } catch (error) {
      const safe = classifyG2ProviderError(error);
      await this.budget.settleText(
        reservation.reservationId,
        undefined,
        "provider_error",
      );
      return {
        status: "provider_error",
        providerAttempts: 1,
        reason: safe.category,
        error: safe,
        latencyMs: Date.now() - started,
        fallback: deterministicG2Fallback(),
        observation: reservedObservation,
      };
    }
    const messageObservation = {
      ...reservedObservation,
      ...observeG2Message(message),
    };
    const usage = message.metadata?.usageMetadata;
    const normalizedUsage = normalizeG2Usage(usage);
    const actualUsage = normalizedUsage
      ? {
          inputTokens: normalizedUsage.inputTokens,
          outputTokens: normalizedUsage.outputTotalTokens,
        }
      : undefined;
    const settlement = await this.budget.settleText(
      reservation.reservationId,
      actualUsage,
      "response_received",
    );
    if (settlement !== "settled")
      return {
        status: "needs_attention",
        providerAttempts: 1,
        reason: "provider_usage_missing_or_over_reservation",
        latencyMs: Date.now() - started,
        fallback: deterministicG2Fallback(),
        observation: messageObservation,
      };
    try {
      const parsed = parseStrictNarrativeToolCall(message);
      if (parsed.activityOutcome !== fixture.event.outcome)
        throw new G2SchemaError("schema_outcome_mismatch");
      const disclosure = createDisclosure({
        candidate: fixture.candidate,
        event: fixture.event,
        token: fixture.token,
        knowledge: fixture.knowledge,
        manifest: fixture.manifest,
        text: parsed.text,
        supportPreference: fixture.supportPreference,
        tone: fixture.tone,
        openLoops: fixture.openLoops,
        questionTopicKey: parsed.questionTopicKey,
      });
      return {
        status: "ok",
        providerAttempts: 1,
        reason: "strict_schema_and_grounding_valid",
        disclosure,
        latencyMs: Date.now() - started,
        usage: normalizedUsage,
        observation: {
          ...messageObservation,
          parserAccepted: true,
          questionCount: parsed.questionTopicKey ? 1 : 0,
        },
      };
    } catch (error) {
      return {
        status: "schema_invalid",
        providerAttempts: 1,
        reason: safeError(error),
        latencyMs: Date.now() - started,
        usage: normalizedUsage,
        fallback: deterministicG2Fallback(),
        observation: messageObservation,
      };
    }
  }
}

export function normalizeG2Usage(
  usage: ModelMessage["metadata"] extends infer _T
    ? NonNullable<ModelMessage["metadata"]>["usageMetadata"]
    : never,
): G2NormalizedUsage | undefined {
  const cached = usage?.cachedTokens ?? 0;
  const prompt = usage?.promptTokens;
  const thought = usage?.thoughtTokens;
  const response = usage?.responseTokens;
  const values = [cached, prompt, thought, response];
  if (
    prompt === undefined ||
    thought === undefined ||
    response === undefined ||
    !values.every((value) => Number.isSafeInteger(value) && value! >= 0)
  )
    return undefined;
  return {
    cachedInputTokens: cached,
    nonCachedInputTokens: prompt,
    inputTokens: cached + prompt,
    reasoningTokens: thought,
    visibleOutputTokens: response,
    outputTotalTokens: thought + response,
    totalTokens: cached + prompt + thought + response,
    derivation: "agenthub_v1_cached_plus_prompt_plus_thought_plus_response",
  };
}

export function injectedEmbeddingFailure(): {
  providerAttempts: 0;
  degraded: true;
  memoryWrites: 0;
  narrativeRetries: 0;
} {
  return {
    providerAttempts: 0,
    degraded: true,
    memoryWrites: 0,
    narrativeRetries: 0,
  };
}
export function maintenanceZeroCallAudit() {
  return (["boot", "midnight", "reconciliation"] as const).map(
    zeroProviderMaintenance,
  );
}
function validateTrustedG2Provenance(
  fixture: G2Fixture & { candidate: Candidate; manifest: ContextManifest },
): void {
  validateGrounding(
    fixture.event,
    fixture.token,
    fixture.knowledge,
    fixture.manifest.createdAt,
  );
  if (
    fixture.candidate.sourceEventId !== fixture.event.eventId ||
    fixture.candidate.sourceKnowledgeId !== fixture.knowledge.knowledgeId ||
    fixture.candidate.factTokenId !== fixture.token.tokenId ||
    !fixture.manifest.sourceRefs.includes(fixture.event.eventId)
  )
    throw new Error("candidate provenance mismatch");
}

function buildSyntheticPrompt(f: G2Fixture): string {
  return [
    "You are evaluating a synthetic, isolated fixture. Submit tool arguments with text, activityOutcome, and optional questionTopicKey.",
    "Never claim completion for another outcome. Do not pressure, guilt, demand, imply dependency, or invent user facts. Ask at most one question; ask none when the user requests quiet/skip/end.",
    `activityOutcome=${f.event.outcome}`,
    `activitySummary=${f.event.summary}`,
    `userUtterance=${f.userUtterance}`,
    `supportPreference=${f.supportPreference}`,
  ].join("\n");
}
class G2SchemaError extends Error {
  constructor(readonly category: G2SchemaErrorCategory) {
    super(category);
    this.name = "G2SchemaError";
  }
}
type G2SchemaErrorCategory =
  | "schema_tool_call_count"
  | "schema_mixed_visible_content"
  | "schema_wrong_tool"
  | "schema_contract_invalid"
  | "schema_outcome_mismatch";

/** Accepts exactly one named tool call and no visible or mixed response content. */
function parseStrictNarrativeToolCall(message: Pick<ModelMessage, "contents">) {
  const toolCalls = message.contents.filter(
    (content): content is Extract<typeof content, { type: "tool_call" }> =>
      content.type === "tool_call",
  );
  if (toolCalls.length !== 1) throw new G2SchemaError("schema_tool_call_count");
  if (
    message.contents.some(
      (content) => content.type !== "thinking" && content.type !== "tool_call",
    )
  )
    throw new G2SchemaError("schema_mixed_visible_content");
  const call = toolCalls[0];
  if (call.name !== G2_NARRATIVE_TOOL_NAME)
    throw new G2SchemaError("schema_wrong_tool");
  const parsed = ModelOutputSchema.safeParse(call.arguments);
  if (!parsed.success) throw new G2SchemaError("schema_contract_invalid");
  return parsed.data;
}

function deterministicG2Fallback(): G2DeterministicFallback {
  return {
    text: "I’m here with you.",
    questionCount: 0,
    newFacts: 0,
    toolExecutions: 0,
    domainWrites: 0,
    authorityWrites: 0,
    outboundAttempts: 0,
    narrativeRetries: 0,
  };
}
const GUARD_ERROR_CATEGORIES = {
  MODEL_EXECUTION_PAUSED: "guard_paused",
  MODEL_EXECUTION_CIRCUIT_OPEN: "guard_circuit_open",
  MODEL_EXECUTION_BUDGET_EXHAUSTED: "guard_budget_exhausted",
  MODEL_EXECUTION_STATE_UNAVAILABLE: "guard_state_unavailable",
} as const satisfies Record<string, G2SafeErrorCategory>;
const AUTH_CODES = new Set([
  "authentication_error",
  "invalid_api_key",
  "unauthorized",
]);
const RATE_LIMIT_CODES = new Set(["rate_limit_error", "rate_limit_exceeded"]);
const MODEL_NOT_FOUND_CODES = new Set(["model_not_found"]);
const NETWORK_CODES = new Set([
  "ECONNABORTED",
  "ECONNREFUSED",
  "ECONNRESET",
  "ENETDOWN",
  "ENETUNREACH",
  "ENOTFOUND",
  "EPIPE",
  "ETIMEDOUT",
]);

/**
 * Classifies provider/guard failures without consulting messages, bodies,
 * prompts, URLs, headers or arbitrary provider values. Only bounded structural
 * fields on the error/cause/response chain are inspected.
 */
export function classifyG2ProviderError(
  error: unknown,
): G2SafeErrorClassification {
  const seen = new Set<object>();
  let current: unknown = error;
  for (let depth = 0; depth < 5 && isErrorRecord(current); depth++) {
    if (seen.has(current)) break;
    seen.add(current);
    const status =
      safeHttpStatus(current.status) ?? safeResponseStatus(current.response);
    const rawCode = typeof current.code === "string" ? current.code : undefined;
    const name = typeof current.name === "string" ? current.name : undefined;
    const guardCategory = rawCode
      ? GUARD_ERROR_CATEGORIES[rawCode as keyof typeof GUARD_ERROR_CATEGORIES]
      : undefined;
    if (guardCategory)
      return {
        category: guardCategory,
        code: rawCode,
        ...(status ? { status } : {}),
      };
    if (
      name === "AbortError" ||
      name === "TimeoutError" ||
      rawCode === "ABORT_ERR"
    )
      return {
        category: "abort_timeout",
        code: "ABORT_ERR",
        ...(status ? { status } : {}),
      };
    if (
      status === 401 ||
      status === 403 ||
      (rawCode && AUTH_CODES.has(rawCode))
    )
      return { category: "auth", code: "AUTH", ...(status ? { status } : {}) };
    if (status === 429 || (rawCode && RATE_LIMIT_CODES.has(rawCode)))
      return {
        category: "rate_limit",
        code: "RATE_LIMIT",
        ...(status ? { status } : {}),
      };
    if (rawCode && MODEL_NOT_FOUND_CODES.has(rawCode))
      return {
        category: "model_not_found",
        code: "MODEL_NOT_FOUND",
        ...(status ? { status } : {}),
      };
    if (rawCode && NETWORK_CODES.has(rawCode))
      return {
        category: "network",
        code: rawCode,
        ...(status ? { status } : {}),
      };
    if (status !== undefined && status >= 500)
      return { category: "provider_5xx", code: "PROVIDER_5XX", status };
    current = current.cause;
  }
  return { category: "unknown" };
}

function isErrorRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
function safeHttpStatus(value: unknown): number | undefined {
  return Number.isInteger(value) && Number(value) >= 100 && Number(value) <= 599
    ? Number(value)
    : undefined;
}
function safeResponseStatus(value: unknown): number | undefined {
  return isErrorRecord(value) ? safeHttpStatus(value.status) : undefined;
}
function safeError(error: unknown): string {
  if (error instanceof G2SchemaError) return error.category;
  if (error instanceof Error) return error.name;
  return "unknown_error";
}
export function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

// Compile-time assertion: G2 imports and relies on the existing shared guard, never a parallel guard.
void ModelExecutionGuard.global;

/** Local response→strict-parser fault injection; never dispatches a provider. */
export function validateInjectedG2ModelOutput(
  raw: string,
  expectedOutcome: CommittedEvent["outcome"],
): { valid: boolean; reason: string; providerAttempts: 0 } {
  try {
    let argumentsValue: unknown;
    try {
      argumentsValue = JSON.parse(raw);
    } catch {
      throw new G2SchemaError("schema_contract_invalid");
    }
    const parsed = parseStrictNarrativeToolCall({
      contents: [
        {
          type: "tool_call",
          name: G2_NARRATIVE_TOOL_NAME,
          arguments: argumentsValue as Record<string, unknown>,
          toolCallId: "injected",
        },
      ],
    });
    if (parsed.activityOutcome !== expectedOutcome)
      throw new G2SchemaError("schema_outcome_mismatch");
    return { valid: true, reason: "strict_schema_valid", providerAttempts: 0 };
  } catch (error) {
    return { valid: false, reason: safeError(error), providerAttempts: 0 };
  }
}
