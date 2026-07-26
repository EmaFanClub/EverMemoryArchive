import {
  createHash,
  createHmac,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import type { ClientSession, Db, IndexDescription, MongoClient } from "mongodb";

export const LIFE_ACTIVITY_FACT_COLLECTIONS = {
  events: "life_activity_events_v1",
  outbox: "life_activity_fact_outbox_v1",
  knowledge: "life_activity_actor_knowledge_v1",
  cursors: "life_activity_fact_cursors_v1",
  controls: "life_activity_fact_controls_v1",
  bindings: "life_activity_fact_bindings_v1",
} as const;

export type LifeActivityOutcome =
  | "completed"
  | "partial"
  | "rescheduled"
  | "not_achieved";
export type ActivityAssertionState = "current" | "corrected" | "invalidated";
export type ActivityFactPrivacy = "owner_visible" | "actor_private";

export interface ActivityFactScope {
  realmId: string;
  worldId: string;
  ownerId: number;
  actorId: number;
  /** Immutable trusted ownership/world binding revision presented by the caller. */
  bindingRevision: number;
  /** Opaque immutable binding token; it is verified but never copied to an event. */
  bindingToken: string;
}

/** Injected trusted boundary; implementations must read current ownership and world binding. */
export interface ActivityFactScopeVerifier {
  verifyCurrentScope(
    scope: ActivityFactScope,
    session?: ClientSession,
  ): Promise<boolean>;
}
export interface CommitActivityOutcome extends ActivityFactScope {
  activityId: number;
  executionKey: string;
  generation: number;
  attemptNumber: number;
  occurredAt: number;
  outcome: LifeActivityOutcome;
  summary: string;
  progress?: string;
  reason?: string;
  nextAttemptAt?: number;
  privacy: ActivityFactPrivacy;
  authorityEpoch: number;
  privacyRevision: number;
}
export interface ActivityFactReadRequest extends ActivityFactScope {
  requester:
    | { kind: "owner"; ownerId: number }
    | { kind: "actor"; actorId: number; ownerId: number };
  authorityEpoch: number;
  privacyRevision: number;
  asOf?: number;
  asOfCursor?: number;
  limit?: number;
}
export interface VerifiedActivityFact {
  eventId: string;
  activityId: number;
  outcome: LifeActivityOutcome;
  state: ActivityAssertionState;
  summary: string;
  progress?: string;
  reason?: string;
  nextAttemptAt?: number;
  occurredAt: number;
  committedAt: number;
  factCursor: number;
  privacy: ActivityFactPrivacy;
  knowledgeId: string;
}
export interface ActivityFactPage {
  facts: VerifiedActivityFact[];
  snapshot: {
    asOf: number;
    factCursor: number;
    authorityEpoch: number;
    privacyRevision: number;
    factSnapshotToken: string;
  };
}

const INDEXES: ReadonlyArray<{ collection: string; spec: IndexDescription }> = [
  {
    collection: LIFE_ACTIVITY_FACT_COLLECTIONS.events,
    spec: {
      key: {
        realmId: 1,
        worldId: 1,
        actorId: 1,
        activityId: 1,
        generation: 1,
        attemptNumber: 1,
      },
      name: "activity_attempt_outcome_uq",
      unique: true,
      partialFilterExpression: {
        schemaVersion: 1,
        generation: { $type: "number" },
        attemptNumber: { $type: "number" },
      },
    },
  },
  {
    collection: LIFE_ACTIVITY_FACT_COLLECTIONS.events,
    spec: {
      key: { sourceEventId: 1, eventType: 1, occurredAt: 1 },
      name: "event_revision_uq",
      unique: true,
      partialFilterExpression: { sourceEventId: { $type: "string" } },
    },
  },
  {
    collection: LIFE_ACTIVITY_FACT_COLLECTIONS.events,
    spec: {
      key: { realmId: 1, worldId: 1, actorId: 1, factCursor: 1 },
      name: "actor_cursor_read",
    },
  },
  {
    collection: LIFE_ACTIVITY_FACT_COLLECTIONS.outbox,
    spec: {
      key: { projector: 1, sourceEventId: 1 },
      name: "projector_source_uq",
      unique: true,
    },
  },
  {
    collection: LIFE_ACTIVITY_FACT_COLLECTIONS.outbox,
    spec: { key: { state: 1, factCursor: 1 }, name: "projection_queue" },
  },
  {
    collection: LIFE_ACTIVITY_FACT_COLLECTIONS.knowledge,
    spec: {
      key: {
        realmId: 1,
        worldId: 1,
        actorId: 1,
        sourceEventId: 1,
        revision: 1,
      },
      name: "actor_source_revision_uq",
      unique: true,
    },
  },
  {
    collection: LIFE_ACTIVITY_FACT_COLLECTIONS.controls,
    spec: {
      key: { realmId: 1, worldId: 1, actorId: 1 },
      name: "scope_control_uq",
      unique: true,
    },
  },
  {
    collection: LIFE_ACTIVITY_FACT_COLLECTIONS.bindings,
    spec: {
      key: { realmId: 1, worldId: 1, actorId: 1, bindingRevision: 1 },
      name: "scope_binding_revision_uq",
      unique: true,
    },
  },
];

/** Life/world-owned canonical authority. It is not a channel/model adapter. */
export class MongoLifeActivityFactAuthority {
  readonly db: Db;
  constructor(
    readonly client: MongoClient,
    dbName: string,
    private readonly tokenSecret: string,
    private readonly scopeVerifier: ActivityFactScopeVerifier,
  ) {
    if (tokenSecret.length < 16)
      throw new Error(
        "activity fact token secret must be at least 16 characters",
      );
    this.db = client.db(dbName);
  }

  /** Default dry-run inventories duplicate conflicts; apply only creates additive collections/indexes. */
  async migrate(options: { apply?: boolean } = {}) {
    const conflicts: Array<{
      collection: string;
      index: string;
      groups: number;
    }> = [];
    for (const { collection, spec } of INDEXES.filter((x) => x.spec.unique)) {
      const keys = Object.keys(spec.key as Record<string, unknown>);
      const id: Record<string, string> = {};
      for (const key of keys) id[key] = `$${key}`;
      const groups = await this.db
        .collection(collection)
        .aggregate([
          ...(spec.partialFilterExpression
            ? [{ $match: spec.partialFilterExpression }]
            : []),
          { $group: { _id: id, count: { $sum: 1 } } },
          { $match: { count: { $gt: 1 } } },
          { $limit: 1 },
          { $count: "groups" },
        ])
        .toArray();
      if (groups[0]?.groups)
        conflicts.push({
          collection,
          index: String(spec.name),
          groups: Number(groups[0].groups),
        });
    }
    const manifest = {
      dryRun: !options.apply,
      applicable: conflicts.length === 0,
      conflicts,
      indexes: INDEXES.map((x) => ({
        collection: x.collection,
        name: String(x.spec.name),
      })),
    };
    if (!options.apply) return manifest;
    if (conflicts.length)
      throw Object.assign(new Error("LIFE_ACTIVITY_FACT_INDEX_CONFLICT"), {
        code: "LIFE_ACTIVITY_FACT_INDEX_CONFLICT",
        conflicts,
      });
    for (const name of Object.values(LIFE_ACTIVITY_FACT_COLLECTIONS))
      await this.db.createCollection(name).catch((error: { code?: number }) => {
        if (error.code !== 48) throw error;
      });
    for (const { collection, spec } of INDEXES)
      await this.db.collection(collection).createIndex(spec.key, spec);
    return { ...manifest, dryRun: false };
  }

  /** Exact authoritative result commit: activity CAS, cursor, event and projection responsibility are one transaction. */
  async commitOutcome(
    input: CommitActivityOutcome,
  ): Promise<{ eventId: string; factCursor: number; replayed: boolean }> {
    validateCommit(input);
    const naturalKey = pickNaturalKey(input);
    const fingerprint = commitFingerprint(input);
    const session = this.client.startSession();
    let answer:
      | { eventId: string; factCursor: number; replayed: boolean }
      | undefined;
    try {
      await session.withTransaction(
        async () => {
          await this.verifyCurrentScope(input, session);
          await this.assertImmutableBinding(input, session);
          const replay = await this.db
            .collection(LIFE_ACTIVITY_FACT_COLLECTIONS.events)
            .findOne(naturalKey, { session });
          if (replay) {
            if (replay.commitFingerprint !== fingerprint)
              throw fail("ACTIVITY_OUTCOME_IDEMPOTENCY_CONFLICT");
            answer = {
              eventId: String(replay.eventId),
              factCursor: Number(replay.factCursor),
              replayed: true,
            };
            return;
          }
          await this.assertScope(input, session);
          const activityFilter = {
            id: input.activityId,
            actorId: input.actorId,
            status: "running",
            executionKey: input.executionKey,
            leaseExpiresAt: { $gt: input.occurredAt },
            $or: [
              { activityGeneration: input.generation },
              ...(input.generation === 1
                ? [{ activityGeneration: { $exists: false } }]
                : []),
            ],
          };
          const activityPatch = outcomePatch(input);
          const activity = await this.db
            .collection("life_activities")
            .findOneAndUpdate(activityFilter, activityPatch, {
              returnDocument: "after",
              session,
            });
          if (!activity) throw fail("ACTIVITY_COMMIT_FENCE_LOST");
          const cursorRow = await this.db
            .collection(LIFE_ACTIVITY_FACT_COLLECTIONS.cursors)
            .findOneAndUpdate(
              {
                realmId: input.realmId,
                worldId: input.worldId,
                factClass: "life_activity",
                authorityEpoch: input.authorityEpoch,
              },
              { $inc: { cursor: 1 } },
              { upsert: true, returnDocument: "after", session },
            );
          const factCursor = Number(cursorRow!.cursor),
            eventId = randomUUID(),
            committedAt = Date.now();
          const { executionKey: _executionKey, ...durableInput } = input;
          const event = {
            schemaVersion: 1,
            eventId,
            eventType: `life_activity.${input.outcome === "partial" ? "partial_progress" : input.outcome}.v1`,
            ...durableInput,
            factCursor,
            committedAt,
            assertionState: "current",
            eligible: true,
            bindingRevision: input.bindingRevision,
            commitFingerprint: fingerprint,
          };
          await this.db
            .collection(LIFE_ACTIVITY_FACT_COLLECTIONS.events)
            .insertOne(event, { session });
          await this.db
            .collection(LIFE_ACTIVITY_FACT_COLLECTIONS.outbox)
            .insertOne(
              {
                projector: "life_activity_actor_knowledge",
                projectorVersion: 1,
                sourceEventId: eventId,
                factCursor,
                state: "queued",
                attempts: 0,
                scope: pickScope(input),
                bindingRevision: input.bindingRevision,
              },
              { session },
            );
          answer = { eventId, factCursor, replayed: false };
        },
        { writeConcern: { w: "majority" } },
      );
    } catch (error: any) {
      if (error?.code === 11000) {
        const replay = await this.db
          .collection(LIFE_ACTIVITY_FACT_COLLECTIONS.events)
          .findOne(naturalKey);
        if (replay) {
          if (replay.commitFingerprint !== fingerprint)
            throw fail("ACTIVITY_OUTCOME_IDEMPOTENCY_CONFLICT");
          return {
            eventId: String(replay.eventId),
            factCursor: Number(replay.factCursor),
            replayed: true,
          };
        }
      }
      throw error;
    } finally {
      await session.endSession();
    }
    if (!answer) throw fail("ACTIVITY_COMMIT_RESULT_UNKNOWN");
    return answer;
  }

  /** Bounded, idempotent, restart-safe no-provider projection. */
  async projectKnowledge(limit = 20): Promise<number> {
    const now = Date.now();
    await this.db.collection(LIFE_ACTIVITY_FACT_COLLECTIONS.outbox).updateMany(
      { state: "claimed", claimedAt: { $lt: now - 30_000 } },
      {
        $set: { state: "queued" },
        $unset: { claimToken: "", claimedAt: "" },
      },
    );
    let processed = 0;
    for (let i = 0; i < Math.min(20, Math.max(0, limit)); i++) {
      const row = await this.db
        .collection(LIFE_ACTIVITY_FACT_COLLECTIONS.outbox)
        .findOneAndUpdate(
          { state: "queued" },
          {
            $set: {
              state: "claimed",
              claimToken: randomUUID(),
              claimedAt: Date.now(),
            },
            $inc: { attempts: 1 },
          },
          { sort: { factCursor: 1 }, returnDocument: "after" },
        );
      if (!row) break;
      const event = await this.db
        .collection(LIFE_ACTIVITY_FACT_COLLECTIONS.events)
        .findOne({ eventId: row.sourceEventId, eligible: true });
      if (!event) {
        await this.db
          .collection(LIFE_ACTIVITY_FACT_COLLECTIONS.outbox)
          .updateOne(
            { _id: row._id, claimToken: row.claimToken },
            { $set: { state: "needs_attention", reason: "source_missing" } },
          );
        continue;
      }
      await this.db
        .collection(LIFE_ACTIVITY_FACT_COLLECTIONS.knowledge)
        .updateOne(
          {
            realmId: event.realmId,
            worldId: event.worldId,
            actorId: event.actorId,
            sourceEventId: event.eventId,
            revision: 1,
          },
          {
            $setOnInsert: {
              knowledgeId: randomUUID(),
              realmId: event.realmId,
              worldId: event.worldId,
              ownerId: event.ownerId,
              actorId: event.actorId,
              sourceEventId: event.eventId,
              sourceCursor: event.factCursor,
              revision: 1,
              epistemicState: "observed",
              privacy: event.privacy,
              privacyRevision: event.privacyRevision,
              authorityEpoch: event.authorityEpoch,
              capturedAt: Date.now(),
            },
          },
          { upsert: true },
        );
      await this.db.collection(LIFE_ACTIVITY_FACT_COLLECTIONS.outbox).updateOne(
        { _id: row._id, claimToken: row.claimToken },
        {
          $set: { state: "dispatched", dispatchedAt: Date.now() },
          $unset: { claimToken: "" },
        },
      );
      processed++;
    }
    return processed;
  }

  /** Appends a correction/invalidation; history is never overwritten. */
  async reviseEvent(
    input: ActivityFactScope & {
      sourceEventId: string;
      state: "corrected" | "invalidated";
      summary?: string;
      authorityEpoch: number;
      privacyRevision: number;
      at: number;
    },
  ): Promise<string> {
    const eventType = `life_activity.${input.state}.v1`;
    const revisionKey = {
      sourceEventId: input.sourceEventId,
      eventType,
      occurredAt: input.at,
    };
    const fingerprint = revisionFingerprint(input);
    const session = this.client.startSession();
    let eventId: string | undefined;
    try {
      await session.withTransaction(
        async () => {
          await this.verifyCurrentScope(input, session);
          await this.assertImmutableBinding(input, session);
          const replay = await this.db
            .collection(LIFE_ACTIVITY_FACT_COLLECTIONS.events)
            .findOne(revisionKey, { session });
          if (replay) {
            if (replay.commitFingerprint !== fingerprint)
              throw fail("ACTIVITY_REVISION_IDEMPOTENCY_CONFLICT");
            eventId = String(replay.eventId);
            return;
          }
          const source = await this.db
            .collection(LIFE_ACTIVITY_FACT_COLLECTIONS.events)
            .findOne(
              {
                eventId: input.sourceEventId,
                ...pickScope(input),
                eligible: true,
              },
              { session },
            );
          if (!source) throw fail("SOURCE_EVENT_NOT_ELIGIBLE");
          await this.assertScope(input, session);
          const cursor = await this.db
            .collection(LIFE_ACTIVITY_FACT_COLLECTIONS.cursors)
            .findOneAndUpdate(
              {
                realmId: input.realmId,
                worldId: input.worldId,
                factClass: "life_activity",
                authorityEpoch: input.authorityEpoch,
              },
              { $inc: { cursor: 1 } },
              { upsert: true, returnDocument: "after", session },
            );
          eventId = randomUUID();
          await this.db
            .collection(LIFE_ACTIVITY_FACT_COLLECTIONS.events)
            .insertOne(
              {
                schemaVersion: 1,
                eventId,
                eventType,
                ...pickScope(input),
                sourceEventId: input.sourceEventId,
                activityId: source.activityId,
                outcome: source.outcome,
                summary: input.summary ?? source.summary,
                privacy: source.privacy,
                authorityEpoch: input.authorityEpoch,
                privacyRevision: input.privacyRevision,
                factCursor: Number(cursor!.cursor),
                occurredAt: input.at,
                committedAt: Date.now(),
                assertionState: input.state,
                eligible: true,
                bindingRevision: input.bindingRevision,
                commitFingerprint: fingerprint,
              },
              { session },
            );
        },
        { writeConcern: { w: "majority" } },
      );
    } catch (error: any) {
      if (error?.code === 11000) {
        const replay = await this.db
          .collection(LIFE_ACTIVITY_FACT_COLLECTIONS.events)
          .findOne(revisionKey);
        if (replay) {
          if (replay.commitFingerprint !== fingerprint)
            throw fail("ACTIVITY_REVISION_IDEMPOTENCY_CONFLICT");
          return String(replay.eventId);
        }
      }
      throw error;
    } finally {
      await session.endSession();
    }
    if (!eventId) throw fail("ACTIVITY_REVISION_COMMIT_RESULT_UNKNOWN");
    return eventId;
  }

  async setReadControl(
    scope: ActivityFactScope,
    input: {
      authorityEpoch: number;
      privacyRevision: number;
      revoked?: boolean;
    },
  ): Promise<void> {
    const session = this.client.startSession();
    try {
      await session.withTransaction(
        async () => {
          await this.verifyCurrentScope(scope, session);
          await this.bindImmutableScope(scope, session);
          await this.db
            .collection(LIFE_ACTIVITY_FACT_COLLECTIONS.controls)
            .updateOne(
              pickScope(scope),
              {
                $set: {
                  ...pickScope(scope),
                  ...input,
                  bindingRevision: scope.bindingRevision,
                  updatedAt: Date.now(),
                },
              },
              { upsert: true, session },
            );
        },
        { writeConcern: { w: "majority" } },
      );
    } finally {
      await session.endSession();
    }
  }

  /** Read-only S1 port. It joins canonical Event to actor-local Knowledge and fails closed on every scope/control mismatch. */
  async readVerifiedFacts(
    input: ActivityFactReadRequest,
  ): Promise<ActivityFactPage> {
    await this.verifyCurrentScope(input);
    await this.assertImmutableBinding(input);
    if (
      input.requester.ownerId !== input.ownerId ||
      (input.requester.kind === "actor" &&
        input.requester.actorId !== input.actorId)
    )
      throw fail("READ_SCOPE_MISMATCH");
    await this.assertScope(input);
    const asOf = input.asOf ?? Date.now(),
      limit = Math.min(100, Math.max(1, input.limit ?? 25));
    const match: Record<string, unknown> = {
      ...pickScope(input),
      eligible: true,
      authorityEpoch: input.authorityEpoch,
      privacyRevision: input.privacyRevision,
      occurredAt: { $lte: asOf },
      ...(input.asOfCursor === undefined
        ? {}
        : { factCursor: { $lte: input.asOfCursor } }),
    };
    const events = await this.db
      .collection(LIFE_ACTIVITY_FACT_COLLECTIONS.events)
      .find(match)
      .sort({ factCursor: -1 })
      .limit(limit * 3)
      .toArray();
    const latestState = new Map<string, any>();
    for (const event of events) {
      const key = String(event.sourceEventId ?? event.eventId);
      if (!latestState.has(key)) latestState.set(key, event);
    }
    const facts: VerifiedActivityFact[] = [];
    for (const event of events) {
      if (event.sourceEventId) continue;
      const revision = latestState.get(String(event.eventId)) ?? event;
      if (revision.assertionState === "invalidated") continue;
      if (
        input.requester.kind === "owner"
          ? event.privacy !== "owner_visible"
          : !["owner_visible", "actor_private"].includes(String(event.privacy))
      )
        continue;
      const knowledge = await this.db
        .collection(LIFE_ACTIVITY_FACT_COLLECTIONS.knowledge)
        .findOne({
          ...pickScope(input),
          sourceEventId: event.eventId,
          revision: 1,
          authorityEpoch: input.authorityEpoch,
          privacyRevision: input.privacyRevision,
        });
      if (!knowledge) continue;
      facts.push({
        eventId: String(event.eventId),
        activityId: Number(event.activityId),
        outcome: event.outcome as LifeActivityOutcome,
        state: revision.assertionState as ActivityAssertionState,
        summary: String(revision.summary),
        ...(event.progress ? { progress: String(event.progress) } : {}),
        ...(event.reason ? { reason: String(event.reason) } : {}),
        ...(event.nextAttemptAt
          ? { nextAttemptAt: Number(event.nextAttemptAt) }
          : {}),
        occurredAt: Number(event.occurredAt),
        committedAt: Number(event.committedAt),
        factCursor: Number(event.factCursor),
        privacy: event.privacy as ActivityFactPrivacy,
        knowledgeId: String(knowledge.knowledgeId),
      });
      if (facts.length === limit) break;
    }
    const factCursor = Math.max(0, ...events.map((x) => Number(x.factCursor)));
    const claims = {
      v: 1,
      ...pickScope(input),
      authorityEpoch: input.authorityEpoch,
      privacyRevision: input.privacyRevision,
      asOf,
      factCursor,
    };
    return {
      facts,
      snapshot: {
        asOf,
        factCursor,
        authorityEpoch: input.authorityEpoch,
        privacyRevision: input.privacyRevision,
        factSnapshotToken: this.sign(claims),
      },
    };
  }

  private async bindImmutableScope(
    scope: ActivityFactScope,
    session: ClientSession,
  ): Promise<void> {
    const key = { ...pickScope(scope), bindingRevision: scope.bindingRevision };
    const tokenHash = bindingTokenHash(scope.bindingToken);
    await this.db
      .collection(LIFE_ACTIVITY_FACT_COLLECTIONS.bindings)
      .updateOne(
        key,
        { $setOnInsert: { ...key, tokenHash, createdAt: Date.now() } },
        { upsert: true, session },
      );
    const row = await this.db
      .collection(LIFE_ACTIVITY_FACT_COLLECTIONS.bindings)
      .findOne(key, { session });
    if (!row || row.tokenHash !== tokenHash)
      throw fail("ACTIVITY_SCOPE_BINDING_CONFLICT");
  }

  private async assertImmutableBinding(
    scope: ActivityFactScope,
    session?: ClientSession,
  ): Promise<void> {
    const row = await this.db
      .collection(LIFE_ACTIVITY_FACT_COLLECTIONS.bindings)
      .findOne(
        {
          ...pickScope(scope),
          bindingRevision: scope.bindingRevision,
          tokenHash: bindingTokenHash(scope.bindingToken),
        },
        { session },
      );
    if (!row) throw fail("CURRENT_ACTIVITY_SCOPE_NOT_VERIFIED");
  }

  private async verifyCurrentScope(
    scope: ActivityFactScope,
    session?: ClientSession,
  ): Promise<void> {
    if (!(await this.scopeVerifier.verifyCurrentScope(scope, session)))
      throw fail("CURRENT_ACTIVITY_SCOPE_NOT_VERIFIED");
  }

  private async assertScope(
    input: ActivityFactScope & {
      authorityEpoch: number;
      privacyRevision: number;
    },
    session?: ClientSession,
  ) {
    const control = await this.db
      .collection(LIFE_ACTIVITY_FACT_COLLECTIONS.controls)
      .findOne(pickScope(input), { session });
    if (
      !control ||
      control.revoked === true ||
      Number(control.authorityEpoch) !== input.authorityEpoch ||
      Number(control.privacyRevision) !== input.privacyRevision
    )
      throw fail("FACT_AUTHORITY_SCOPE_STALE_OR_REVOKED");
  }
  private sign(claims: unknown) {
    const body = Buffer.from(JSON.stringify(claims)).toString("base64url");
    return `${body}.${createHmac("sha256", this.tokenSecret).update(body).digest("base64url")}`;
  }
  verifySnapshotToken(token: string): unknown {
    const [body, signature, extra] = token.split(".");
    if (!body || !signature || extra) throw fail("INVALID_FACT_TOKEN");
    const expected = createHmac("sha256", this.tokenSecret)
        .update(body)
        .digest(),
      got = Buffer.from(signature, "base64url");
    if (got.length !== expected.length || !timingSafeEqual(got, expected))
      throw fail("INVALID_FACT_TOKEN");
    return JSON.parse(Buffer.from(body, "base64url").toString());
  }
}

function pickScope(input: ActivityFactScope) {
  return {
    realmId: input.realmId,
    worldId: input.worldId,
    ownerId: input.ownerId,
    actorId: input.actorId,
  };
}
function pickNaturalKey(input: CommitActivityOutcome) {
  return {
    realmId: input.realmId,
    worldId: input.worldId,
    actorId: input.actorId,
    activityId: input.activityId,
    generation: input.generation,
    attemptNumber: input.attemptNumber,
  };
}
function bindingTokenHash(token: string) {
  return createHash("sha256").update(token).digest("hex");
}
function revisionFingerprint(
  input: ActivityFactScope & {
    sourceEventId: string;
    state: "corrected" | "invalidated";
    summary?: string;
    authorityEpoch: number;
    privacyRevision: number;
    at: number;
  },
) {
  const { bindingToken: _secret, ...safe } = input;
  return createHash("sha256").update(JSON.stringify(safe)).digest("hex");
}
function commitFingerprint(input: CommitActivityOutcome) {
  const { executionKey: _secret, ...safe } = input;
  return createHash("sha256").update(JSON.stringify(safe)).digest("hex");
}
function outcomePatch(input: CommitActivityOutcome) {
  const set: Record<string, unknown> = { updatedAt: input.occurredAt };
  const unset: Record<string, string> = {
    leaseExpiresAt: "",
    currentAttemptToken: "",
  };
  if (input.outcome === "completed")
    Object.assign(set, {
      status: "completed",
      completedAt: input.occurredAt,
      result: input.summary,
    });
  else
    Object.assign(set, {
      status: "planned",
      ...(input.progress ? { progress: input.progress } : {}),
      ...(input.nextAttemptAt ? { nextAttemptAt: input.nextAttemptAt } : {}),
      ...(input.outcome === "not_achieved"
        ? { autoRetryDisabled: true, needsAttentionAt: input.occurredAt }
        : {}),
    });
  return { $set: set, $unset: unset };
}
function validateCommit(input: CommitActivityOutcome) {
  if (
    !input.summary.trim() ||
    input.summary.length > 500 ||
    input.generation < 1 ||
    input.attemptNumber < 1
  )
    throw fail("INVALID_ACTIVITY_FACT_COMMIT");
  if (
    (input.outcome === "partial" || input.outcome === "rescheduled") &&
    input.nextAttemptAt !== undefined &&
    input.nextAttemptAt <= input.occurredAt
  )
    throw fail("INVALID_ACTIVITY_RETRY_TIME");
}
function fail(code: string) {
  return Object.assign(new Error(code), { code });
}
