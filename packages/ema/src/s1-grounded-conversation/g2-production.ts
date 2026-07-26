import { createHash, randomUUID } from "node:crypto";
import type { Db, Document } from "mongodb";
import type { LLMConfig } from "../config/index.js";
import type {
  ActivityFactPage,
  ActivityFactReadRequest,
} from "../life/activity-fact-authority.js";
import { LLMClient, RetryConfig } from "../llm/index.js";
import type { LLMGenerateOptions } from "../llm/base.js";
import type { ModelMessage, ToolCall } from "../llm/schema.js";
import {
  buildAllowedConversationActSet,
  constructGroundedConversationDto,
  serializeGroundedConversationDisplay,
} from "./conversation-policy.js";

export const G2_PRODUCTION_COLLECTIONS = {
  controls: "s1_g2_lite_controls_v1",
  attempts: "s1_g2_lite_attempts_v1",
} as const;
export const G2_PRODUCTION_CONTROL_ID = "global" as const;
export const G2_PRODUCTION_DEFAULTS = {
  enabled: false,
  modelPaused: true,
  actorAllowlist: [] as number[],
  dailyAttemptLimit: 0,
  globalAttemptLimit: 0,
  perTaskAttemptLimit: 1,
  requestMaxOutputTokens: 256,
} as const;
export const G2_PRESENT_TOOL = {
  name: "present_grounded_activity",
  description:
    "Return one grounded, side-effect-free owner-visible activity presentation. Ask no question.",
  parameters: {
    type: "object",
    additionalProperties: false,
    required: ["text"],
    properties: { text: { type: "string", minLength: 1, maxLength: 1000 } },
  },
} as const;

export interface G2ProductionConsentInput {
  ownerId: number;
  actorId: number;
  realmId: string;
  worldId: string;
  authorityEpoch: number;
  privacyRevision: number;
  bindingRevision: number;
  bindingToken: string;
  consented: boolean;
}
export interface G2ProductionRequest {
  ownerId: number;
  actorId: number;
  clickId: string;
  surface: "webui";
}
export interface G2ProductionResult {
  status: "ok" | "suppressed" | "fallback";
  providerAttempts: 0 | 1;
  reason: string;
  text?: string;
}
interface Reserved {
  taskKey: string;
  consentRevision: string;
  read: Omit<ActivityFactReadRequest, "requester" | "limit">;
}
export interface G2ProductionStore {
  migrate(options?: { apply?: boolean }): Promise<unknown>;
  setConsent(input: G2ProductionConsentInput): Promise<void>;
  peek(input: G2ProductionRequest): Promise<Reserved | null>;
  reserve(
    input: G2ProductionRequest,
    eventId: string,
    now: number,
  ): Promise<Reserved | null>;
  beginAttempt(
    taskKey: string,
    consentRevision: string,
    now: number,
  ): Promise<boolean>;
  settle(
    taskKey: string,
    result: G2ProductionResult,
    now: number,
  ): Promise<void>;
}
export interface G2FactReadPort {
  readVerifiedFacts(input: ActivityFactReadRequest): Promise<ActivityFactPage>;
}
export interface G2ModelPort {
  generate(options: LLMGenerateOptions): Promise<ModelMessage>;
}

/** Additive, default-off, persistent and cross-process atomic G2/Lite controls. */
export class MongoG2ProductionStore implements G2ProductionStore {
  constructor(private readonly db: Db) {}
  async migrate(options: { apply?: boolean } = {}) {
    const manifest = {
      dryRun: options.apply !== true,
      collections: Object.values(G2_PRODUCTION_COLLECTIONS),
      indexes: ["g2_attempt_task_uq", "g2_attempt_owner_day"],
      defaults: G2_PRODUCTION_DEFAULTS,
    };
    if (!options.apply) return manifest;
    for (const name of Object.values(G2_PRODUCTION_COLLECTIONS))
      await this.db.createCollection(name).catch((e: { code?: number }) => {
        if (e.code !== 48) throw e;
      });
    await this.db
      .collection(G2_PRODUCTION_COLLECTIONS.attempts)
      .createIndex(
        { taskKey: 1 },
        { unique: true, name: "g2_attempt_task_uq" },
      );
    await this.db
      .collection(G2_PRODUCTION_COLLECTIONS.attempts)
      .createIndex({ ownerId: 1, day: 1 }, { name: "g2_attempt_owner_day" });
    await this.controls().updateOne(
      { id: G2_PRODUCTION_CONTROL_ID },
      {
        $setOnInsert: {
          id: G2_PRODUCTION_CONTROL_ID,
          schemaVersion: 1,
          ...G2_PRODUCTION_DEFAULTS,
          consents: {},
          claims: [],
          globalAttempts: 0,
          dailyAttempts: {},
          createdAt: Date.now(),
        },
      },
      { upsert: true },
    );
    return { ...manifest, dryRun: false };
  }
  async setConsent(input: G2ProductionConsentInput): Promise<void> {
    validatePositive(
      input.ownerId,
      input.actorId,
      input.authorityEpoch,
      input.privacyRevision,
    );
    if (!input.realmId || !input.worldId)
      throw new Error("G2_CONSENT_SCOPE_INVALID");
    const key = consentKey(input.ownerId, input.actorId),
      revision = randomUUID();
    const value = input.consented
      ? {
          active: true,
          revision,
          realmId: input.realmId,
          worldId: input.worldId,
          authorityEpoch: input.authorityEpoch,
          privacyRevision: input.privacyRevision,
          bindingRevision: input.bindingRevision,
          bindingToken: input.bindingToken,
          updatedAt: Date.now(),
        }
      : { active: false, revision, updatedAt: Date.now() };
    const result = await this.controls().updateOne(
      { id: G2_PRODUCTION_CONTROL_ID, schemaVersion: 1 },
      { $set: { [`consents.${key}`]: value } },
    );
    if (!result.matchedCount) throw new Error("G2_CONTROLS_UNAVAILABLE");
  }
  async peek(input: G2ProductionRequest): Promise<Reserved | null> {
    const key = consentKey(input.ownerId, input.actorId);
    const doc = await this.controls().findOne({
      id: G2_PRODUCTION_CONTROL_ID,
      schemaVersion: 1,
      enabled: true,
      modelPaused: false,
      actorAllowlist: input.actorId,
      [`consents.${key}.active`]: true,
    });
    const consent = doc?.consents?.[key];
    if (
      !doc ||
      consent?.active !== true ||
      typeof consent.revision !== "string"
    )
      return null;
    return {
      taskKey: "",
      consentRevision: consent.revision,
      read: {
        ownerId: input.ownerId,
        actorId: input.actorId,
        realmId: consent.realmId,
        worldId: consent.worldId,
        authorityEpoch: consent.authorityEpoch,
        privacyRevision: consent.privacyRevision,
        bindingRevision: consent.bindingRevision,
        bindingToken: consent.bindingToken,
      },
    };
  }
  async reserve(
    input: G2ProductionRequest,
    eventId: string,
    now: number,
  ): Promise<Reserved | null> {
    const day = new Date(now).toISOString().slice(0, 10),
      key = consentKey(input.ownerId, input.actorId);
    const taskKey = createHash("sha256")
      .update(`${input.ownerId}|${input.actorId}|${eventId}`)
      .digest("hex");
    const filter: Document = {
      id: G2_PRODUCTION_CONTROL_ID,
      schemaVersion: 1,
      enabled: true,
      modelPaused: false,
      actorAllowlist: input.actorId,
      perTaskAttemptLimit: 1,
      requestMaxOutputTokens: { $gte: 1, $lte: 1000 },
      globalAttemptLimit: { $gt: 0 },
      dailyAttemptLimit: { $gt: 0 },
      [`consents.${key}.active`]: true,
      claims: { $not: { $elemMatch: { taskKey } } },
      $expr: {
        $and: [
          { $lt: ["$globalAttempts", "$globalAttemptLimit"] },
          {
            $lt: [
              { $ifNull: [`$dailyAttempts.${day}`, 0] },
              "$dailyAttemptLimit",
            ],
          },
        ],
      },
    };
    // findOneAndUpdate is the single linearization point for task/daily/global admission.
    const update: Document = {
      $inc: { globalAttempts: 1, [`dailyAttempts.${day}`]: 1 },
      $push: {
        claims: {
          taskKey,
          ownerId: input.ownerId,
          actorId: input.actorId,
          eventId,
          state: "reserved",
          createdAt: now,
        },
      },
    };
    const doc = await this.controls().findOneAndUpdate(filter, update, {
      returnDocument: "before",
    });
    const consent = doc?.consents?.[key];
    if (
      !doc ||
      consent?.active !== true ||
      typeof consent.revision !== "string"
    )
      return null;
    return {
      taskKey,
      consentRevision: consent.revision,
      read: {
        ownerId: input.ownerId,
        actorId: input.actorId,
        realmId: consent.realmId,
        worldId: consent.worldId,
        authorityEpoch: consent.authorityEpoch,
        privacyRevision: consent.privacyRevision,
        bindingRevision: consent.bindingRevision,
        bindingToken: consent.bindingToken,
      },
    };
  }
  async beginAttempt(
    taskKey: string,
    consentRevision: string,
    now: number,
  ): Promise<boolean> {
    const claim = await this.controls().findOne(
      {
        id: G2_PRODUCTION_CONTROL_ID,
        claims: { $elemMatch: { taskKey, state: "reserved" } },
      },
      { projection: { claims: { $elemMatch: { taskKey } } } },
    );
    const c = claim?.claims?.[0];
    if (!c) return false;
    const key = consentKey(Number(c.ownerId), Number(c.actorId));
    const result = await this.controls().updateOne(
      {
        id: G2_PRODUCTION_CONTROL_ID,
        schemaVersion: 1,
        enabled: true,
        modelPaused: false,
        [`consents.${key}.active`]: true,
        [`consents.${key}.revision`]: consentRevision,
        claims: { $elemMatch: { taskKey, state: "reserved" } },
      },
      { $set: { "claims.$.state": "attempting", "claims.$.attemptedAt": now } },
    );
    return result.modifiedCount === 1;
  }
  async settle(
    taskKey: string,
    result: G2ProductionResult,
    now: number,
  ): Promise<void> {
    await this.controls().updateOne(
      {
        id: G2_PRODUCTION_CONTROL_ID,
        claims: { $elemMatch: { taskKey, state: "attempting" } },
      },
      { $set: { "claims.$.state": "settled", "claims.$.settledAt": now } },
    );
    await this.db
      .collection(G2_PRODUCTION_COLLECTIONS.attempts)
      .updateOne(
        { taskKey },
        { $setOnInsert: { taskKey, ...result, settledAt: now } },
        { upsert: true },
      );
  }
  private controls() {
    return this.db.collection(G2_PRODUCTION_COLLECTIONS.controls);
  }
}

export class G2ProductionService {
  constructor(
    private readonly store: G2ProductionStore,
    private readonly facts: G2FactReadPort,
    private readonly model: G2ModelPort,
    private readonly maxOutputTokens = G2_PRODUCTION_DEFAULTS.requestMaxOutputTokens,
  ) {}
  static withLLM(
    store: G2ProductionStore,
    facts: G2FactReadPort,
    config: LLMConfig,
  ) {
    return new G2ProductionService(
      store,
      facts,
      new LLMClient(config, new RetryConfig(false)),
    );
  }
  async request(input: G2ProductionRequest): Promise<G2ProductionResult> {
    if (
      input.surface !== "webui" ||
      !Number.isInteger(input.ownerId) ||
      !Number.isInteger(input.actorId) ||
      !input.clickId
    )
      return suppressed("invalid_authenticated_webui_request");
    // Read-only canonical authority only. No legacy activity row is consulted or synthesized.
    let page: ActivityFactPage;
    try {
      // Scope is resolved from active consent by the store; a harmless probe key cannot reserve without a fact.
      const scope = await this.store.peek(input);
      if (!scope) return suppressed("controls_or_consent_closed");
      page = await this.facts.readVerifiedFacts({
        ...scope.read,
        requester: { kind: "owner", ownerId: input.ownerId },
        limit: 1,
      });
    } catch {
      return suppressed("canonical_fact_unavailable");
    }
    const fact = page.facts[0];
    if (!fact) return suppressed("no_eligible_fact");
    const reservation = await this.store.reserve(
      input,
      fact.eventId,
      Date.now(),
    );
    if (!reservation) return suppressed("controls_consent_or_budget_closed");
    if (
      !(await this.store.beginAttempt(
        reservation.taskKey,
        reservation.consentRevision,
        Date.now(),
      ))
    )
      return suppressed("revoked_before_attempt");
    let result: G2ProductionResult;
    try {
      const exitId = "ema.s1.g2-production.tool-call";
      const message = await this.model.generate({
        admission: {
          exitId,
          kind: "tool_call",
          naturalKey: reservation.taskKey,
          stage: "g2",
          stageApproval: `ema-stage-approval:g2:${exitId}`,
        },
        messages: [
          {
            role: "user",
            contents: [
              {
                type: "text",
                text: JSON.stringify({
                  outcome: fact.outcome,
                  summary: fact.summary,
                  progress: fact.progress,
                  reason: fact.reason,
                }),
              },
            ],
          },
        ],
        systemPrompt:
          "Present only the supplied verified activity fact warmly and briefly. Ask zero questions, create zero open loops, and propose no memory. Call the tool exactly once with no visible prose.",
        tools: [G2_PRESENT_TOOL],
        toolChoice: { type: "tool", name: G2_PRESENT_TOOL.name },
        maxTokens: this.maxOutputTokens,
      });
      const calls = message.contents.filter(
        (x): x is ToolCall => x.type === "tool_call",
      );
      const proposal =
        calls.length === 1 &&
        calls[0].name === G2_PRESENT_TOOL.name &&
        Object.keys(calls[0].arguments).length === 1 &&
        typeof calls[0].arguments.text === "string" &&
        !/[?？]/u.test(calls[0].arguments.text)
          ? { act: "share", naturalLanguage: calls[0].arguments.text }
          : calls[0]?.arguments;
      const trusted = buildAllowedConversationActSet({
        setId: reservation.taskKey,
        actorId: String(input.actorId),
        ownerUserId: String(input.ownerId),
        conversationId: input.clickId,
        sourceEventId: fact.eventId,
        sourceKnowledgeId: fact.knowledgeId,
        factTokenId: page.snapshot.factSnapshotToken,
        contextManifestId: reservation.consentRevision,
        activityOutcome: fact.outcome,
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
        consent: true,
        privacyAllowed: fact.privacy === "owner_visible",
        sensitivity: "ordinary",
        quiet: false,
        questionAllowed: false,
      });
      const dto = constructGroundedConversationDto(trusted, proposal);
      result =
        dto.status === "accepted"
          ? {
              status: "ok",
              providerAttempts: 1,
              reason: "grounded",
              text: serializeGroundedConversationDisplay(dto),
            }
          : fallback("invalid_model_output");
    } catch {
      result = fallback("model_unavailable");
    }
    await this.store.settle(reservation.taskKey, result, Date.now());
    return result;
  }
}
function suppressed(reason: string): G2ProductionResult {
  return { status: "suppressed", providerAttempts: 0, reason };
}
function fallback(reason: string): G2ProductionResult {
  return {
    status: "fallback",
    providerAttempts: 1,
    reason,
    text: "这条近况暂时无法安全整理，请稍后再试。",
  };
}
function consentKey(ownerId: number, actorId: number) {
  return `${ownerId}_${actorId}`;
}
function validatePositive(...values: number[]) {
  if (values.some((x) => !Number.isSafeInteger(x) || x <= 0))
    throw new Error("G2_SCOPE_INVALID");
}
