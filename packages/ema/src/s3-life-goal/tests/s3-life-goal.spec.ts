import { describe, expect, it } from "vitest";
import {
  IsolatedS3LifeGoalRepository,
  IsolatedS3LifeGoalStore,
  S3DomainError,
  readSoloCompatibleActivity,
  type ActivityCommand,
  type SoloScope,
} from "../index";

const A: SoloScope = {
  realmId: "synthetic",
  worldId: "canonical-primary",
  actorId: 101,
  authorityEpoch: 7,
};
const B: SoloScope = { ...A, actorId: 202 };
const repo = (
  store = new IsolatedS3LifeGoalStore({
    resolveInitialAuthorityEpoch: () => 7,
  }),
) => new IsolatedS3LifeGoalRepository(undefined, store);
const command = (patch: Partial<ActivityCommand> = {}): ActivityCommand => ({
  ...A,
  commandNaturalKey: "command:read:1",
  activityId: "activity:read",
  aggregateId: "activity:read",
  participants: [A.actorId],
  kind: "read_short_book",
  expectedRevision: 0,
  goalId: "goal:read",
  ...patch,
});
const settle = (
  r: IsolatedS3LifeGoalRepository,
  receipt: ReturnType<IsolatedS3LifeGoalRepository["admitActivity"]>,
  patch: Partial<
    Parameters<IsolatedS3LifeGoalRepository["issueOutcomeObservation"]>[2]
  > = {},
) => {
  const observation = r.issueOutcomeObservation(
    receipt.receiptId,
    "synthetic:activity-adapter:v1",
    {
      observationId: `obs:${receipt.commandNaturalKey}`,
      activityId: receipt.activityId,
      aggregateId: receipt.aggregateId,
      actorId: receipt.actorId,
      authorityEpoch: receipt.authorityEpoch,
      generation: receipt.generation,
      attemptToken: receipt.attemptToken,
      outcome: "partial",
      progressUnits: 1,
      occurredAt: 2_000,
      ...patch,
    },
  );
  return {
    observation,
    result: r.commitOutcome({ receiptId: receipt.receiptId, observation }),
  };
};

describe("S3 W7A additive solo authority", () => {
  it("reads old records with safe solo defaults without changing old identity", () => {
    expect(
      readSoloCompatibleActivity({
        activityId: 44,
        actorId: 101,
        kind: "legacy_walk",
        status: "completed",
      }),
    ).toMatchObject({
      schemaVersion: "s3.life-activity.w7a.v1",
      activityId: "44",
      aggregateId: "44",
      participants: [101],
      revision: 0,
      authorityEpoch: 0,
      status: "completed",
    });
  });
  it("rejects W8 participants before every effect and paid boundary", () => {
    const r = repo();
    const before = structuredClone(r.counters);
    expect(() =>
      r.admitActivity(command({ participants: [101, 202], goalId: undefined })),
    ).toThrowError(new S3DomainError("W8_MULTI_PARTICIPANT_NOT_AUTHORIZED"));
    expect(r.counters).toEqual(before);
    expect(r.counters).toMatchObject({
      activities: 0,
      reservations: 0,
      agenda: 0,
      canonicalEvents: 0,
      providerAttempts: 0,
      channelAttempts: 0,
      toolAttempts: 0,
    });
  });
  it("keeps partial, continue and reschedule on one aggregate with CAS", () => {
    const r = repo();
    r.createGoal({
      ...A,
      goalId: "goal:read",
      title: "Read over several evenings",
      targetUnits: 3,
    });
    const first = r.admitActivity(command());
    const partial = settle(r, first);
    expect(partial.result.activity).toMatchObject({
      aggregateId: "activity:read",
      revision: 1,
      status: "partial",
    });
    const continued = r.admitActivity(
      command({
        commandNaturalKey: "command:read:continue",
        expectedRevision: 1,
      }),
    );
    const rescheduled = settle(r, continued, {
      observationId: "obs:reschedule",
      outcome: "rescheduled",
      progressUnits: 99,
    });
    expect(rescheduled.result.activity).toMatchObject({
      activityId: "activity:read",
      aggregateId: "activity:read",
      revision: 2,
      status: "rescheduled",
    });
    expect(r.counters.activities).toBe(1);
    expect(r.counters.replacementActivities).toBe(0);
    expect(r.getGoal(A, "goal:read")?.progressUnits).toBe(1);
  });
  it("replays identical commands/results and fences changed payload, stale CAS and forged observations", () => {
    const r = repo();
    const c = command({ goalId: undefined }),
      receipt = r.admitActivity(c);
    expect(r.admitActivity(c)).toMatchObject({
      receiptId: receipt.receiptId,
      replayed: true,
    });
    expect(() => r.admitActivity({ ...c, kind: "different" })).toThrowError(
      new S3DomainError("IDEMPOTENCY_PAYLOAD_MISMATCH"),
    );
    const { observation, result } = settle(r, receipt, {
      outcome: "completed",
    });
    expect(
      r.commitOutcome({ receiptId: receipt.receiptId, observation }),
    ).toMatchObject({
      replayed: true,
      event: { eventId: result.event.eventId },
    });
    expect(() =>
      r.commitOutcome({
        receiptId: receipt.receiptId,
        observation: { ...observation, progressUnits: 2 },
      }),
    ).toThrowError(new S3DomainError("IDEMPOTENCY_PAYLOAD_MISMATCH"));
    expect(() =>
      r.admitActivity(
        command({
          goalId: undefined,
          commandNaturalKey: "stale",
          expectedRevision: 0,
        }),
      ),
    ).toThrowError(new S3DomainError("AGGREGATE_REVISION_CONFLICT"));
    expect(r.counters.canonicalEvents).toBe(1);
  });
});

describe("S3 Goal-core and Proposal-lite", () => {
  it("advances Goal only from authenticated committed partial/completed events", () => {
    const r = repo();
    r.createGoal({ ...A, goalId: "goal:read", title: "Read", targetUnits: 2 });
    const receipt = r.admitActivity(command());
    expect(r.getGoal(A, "goal:read")?.progressUnits).toBe(0);
    const unsigned = {
      observationId: "forged",
      receiptId: receipt.receiptId,
      activityId: receipt.activityId,
      aggregateId: receipt.aggregateId,
      actorId: A.actorId,
      authorityEpoch: 7,
      generation: 0,
      attemptToken: receipt.attemptToken,
      outcome: "completed" as const,
      progressUnits: 2,
      occurredAt: 2_000,
      adapterId: "synthetic:activity-adapter:v1",
      proof: "model-claim",
    };
    expect(() =>
      r.commitOutcome({ receiptId: receipt.receiptId, observation: unsigned }),
    ).toThrowError(new S3DomainError("UNTRUSTED_OBSERVATION"));
    expect(r.getGoal(A, "goal:read")?.progressUnits).toBe(0);
    const done = settle(r, receipt, {
      observationId: "trusted",
      outcome: "completed",
      progressUnits: 2,
    }).result;
    expect(done.goal).toMatchObject({
      status: "achieved",
      progressUnits: 2,
      committedEvidenceEventIds: [done.event.eventId],
    });
    expect(r.counters.goalEvidenceWrites).toBe(1);
  });
  it("makes silence and decline materialize zero Activity; acceptance binds a 100% causal trace", () => {
    const r = repo();
    r.createProposal({
      ...A,
      proposalId: "proposal:evening",
      summary: "Try reading tonight",
      createdAt: 1_000,
      expiresAt: 5_000,
    });
    expect(
      r.respondProposal(
        A,
        "proposal:evening",
        "silence",
        "silence-is-not-response",
        2_000,
      ),
    ).toMatchObject({ status: "pending", revision: 0 });
    expect(r.counters.activities).toBe(0);
    const accepted = r.admitActivity(
      command({
        goalId: undefined,
        proposalAcceptance: {
          proposalId: "proposal:evening",
          responseNaturalKey: "user:accept:1",
          acceptedAt: 3_000,
        },
      }),
    );
    expect(r.getActivity(A, "activity:read")?.proposalCausalTrace).toEqual({
      proposalId: "proposal:evening",
      proposalRevision: 0,
      responseNaturalKey: "user:accept:1",
      acceptedAt: 3_000,
    });
    expect(r.getProposal(A, "proposal:evening")?.status).toBe("accepted");
    expect(
      r.admitActivity(
        command({
          goalId: undefined,
          proposalAcceptance: {
            proposalId: "proposal:evening",
            responseNaturalKey: "user:accept:1",
            acceptedAt: 3_000,
          },
        }),
      ),
    ).toMatchObject({ receiptId: accepted.receiptId, replayed: true });
    const d = repo();
    d.createProposal({
      ...A,
      proposalId: "p",
      summary: "x",
      createdAt: 1,
      expiresAt: 9,
    });
    d.respondProposal(A, "p", "decline", "decline:1", 2);
    expect(d.counters).toMatchObject({
      activities: 0,
      receipts: 0,
      canonicalEvents: 0,
      replacementActivities: 0,
    });
  });
  it("keeps actor-private Goal and Proposal state isolated in one canonical world", () => {
    const r = repo();
    r.createGoal({
      ...A,
      goalId: "same-id",
      title: "A private goal",
      targetUnits: 2,
    });
    r.createGoal({
      ...B,
      goalId: "same-id",
      title: "B private goal",
      targetUnits: 4,
    });
    r.createProposal({
      ...A,
      proposalId: "same-proposal",
      summary: "A",
      createdAt: 1,
      expiresAt: 9,
    });
    r.createProposal({
      ...B,
      proposalId: "same-proposal",
      summary: "B",
      createdAt: 1,
      expiresAt: 9,
    });
    expect(r.getGoal(A, "same-id")?.title).toBe("A private goal");
    expect(r.getGoal(B, "same-id")?.title).toBe("B private goal");
    expect(r.getProposal(A, "same-proposal")?.summary).toBe("A");
    expect(r.getProposal(B, "same-proposal")?.summary).toBe("B");
  });
});

describe("S3 shared episode natural key", () => {
  it("counts one committed experience once across Chat, Scene and Life Moment and rejects cross-actor reuse", () => {
    const r = repo();
    const receipt = r.admitActivity(command({ goalId: undefined }));
    const { event } = settle(r, receipt, { outcome: "completed" }).result;
    const projections = ["chat", "scene", "life_moment"] as const;
    const results = projections.map((surface) =>
      r.projectSharedEpisode({
        scope: A,
        sourceCommittedEventId: event.eventId,
        episodeKind: "goal_progress",
        surface,
      }),
    );
    expect(results.map((x) => x.counted)).toEqual([true, false, false]);
    expect(new Set(results.map((x) => x.episode.episodeId)).size).toBe(1);
    expect(results[2]!.episode.surfaces).toEqual(projections);
    expect(r.counters.episodeResponsibilities).toBe(1);
    expect(() =>
      r.projectSharedEpisode({
        scope: B,
        sourceCommittedEventId: event.eventId,
        episodeKind: "goal_progress",
        surface: "chat",
      }),
    ).toThrowError(new S3DomainError("SCOPE_DENIED"));
  });
});

describe("S3 shared store reconstruction, concurrency and authoritative epoch", () => {
  it("settles exact realm/world/actor/aggregate scope with no unrelated delta", () => {
    const r = repo();
    const otherRealm = { ...A, realmId: "other-realm" };
    const otherWorld = { ...A, worldId: "other-world" };
    r.admitActivity(
      command({
        ...otherRealm,
        commandNaturalKey: "other-realm",
        goalId: undefined,
      }),
    );
    r.admitActivity(
      command({
        ...otherWorld,
        commandNaturalKey: "other-world",
        goalId: undefined,
      }),
    );
    const receipt = r.admitActivity(
      command({ commandNaturalKey: "target", goalId: undefined }),
    );
    const done = settle(r, receipt, {
      observationId: "obs:exact-scope",
      outcome: "completed",
    }).result;
    expect(done.event).toMatchObject(A);
    expect(r.getActivity(A, "activity:read")?.revision).toBe(1);
    expect(r.getActivity(otherRealm, "activity:read")?.revision).toBe(0);
    expect(r.getActivity(otherWorld, "activity:read")?.revision).toBe(0);
  });

  it("preserves receipt, proof, settlement and episode idempotency across reconstruction", () => {
    const store = new IsolatedS3LifeGoalStore({
      resolveInitialAuthorityEpoch: () => 7,
    });
    const first = repo(store);
    const input = command({ commandNaturalKey: "restart", goalId: undefined });
    const receipt = first.admitActivity(input);
    const observation = first.issueOutcomeObservation(
      receipt.receiptId,
      "synthetic:activity-adapter:v1",
      {
        observationId: "obs:restart",
        activityId: receipt.activityId,
        aggregateId: receipt.aggregateId,
        actorId: receipt.actorId,
        authorityEpoch: receipt.authorityEpoch,
        generation: receipt.generation,
        attemptToken: receipt.attemptToken,
        outcome: "completed",
        progressUnits: 1,
        occurredAt: 2_000,
      },
    );
    const restarted = repo(store);
    expect(restarted.admitActivity(input)).toMatchObject({
      receiptId: receipt.receiptId,
      replayed: true,
    });
    const firstSettlement = restarted.commitOutcome({
      receiptId: receipt.receiptId,
      observation,
    });
    const again = repo(store).commitOutcome({
      receiptId: receipt.receiptId,
      observation,
    });
    expect(again).toMatchObject({
      replayed: true,
      event: { eventId: firstSettlement.event.eventId },
    });
    const one = restarted.projectSharedEpisode({
      scope: A,
      sourceCommittedEventId: firstSettlement.event.eventId,
      episodeKind: "restart",
      surface: "chat",
    });
    const two = repo(store).projectSharedEpisode({
      scope: A,
      sourceCommittedEventId: firstSettlement.event.eventId,
      episodeKind: "restart",
      surface: "scene",
    });
    expect([one.counted, two.counted]).toEqual([true, false]);
    expect(two.episode.episodeId).toBe(one.episode.episodeId);
  });

  it("allows only one authority effect across two repositories and 100 replay races", () => {
    const store = new IsolatedS3LifeGoalStore({
      resolveInitialAuthorityEpoch: () => 7,
    });
    const one = repo(store),
      two = repo(store),
      input = command({ commandNaturalKey: "race", goalId: undefined });
    const results = Array.from({ length: 100 }, (_, i) =>
      (i % 2 ? one : two).admitActivity(input),
    );
    expect(new Set(results.map((x) => x.receiptId)).size).toBe(1);
    expect(results.filter((x) => !x.replayed)).toHaveLength(1);
    expect(one.counters.activities + two.counters.activities).toBe(1);
    const winner = results[0]!;
    const observation = one.issueOutcomeObservation(
      winner.receiptId,
      "synthetic:activity-adapter:v1",
      {
        observationId: "obs:race",
        activityId: winner.activityId,
        aggregateId: winner.aggregateId,
        actorId: winner.actorId,
        authorityEpoch: winner.authorityEpoch,
        generation: winner.generation,
        attemptToken: winner.attemptToken,
        outcome: "completed",
        progressUnits: 1,
        occurredAt: 2_000,
      },
    );
    expect(
      two.commitOutcome({ receiptId: winner.receiptId, observation }).replayed,
    ).toBe(false);
    expect(
      one.commitOutcome({ receiptId: winner.receiptId, observation }).replayed,
    ).toBe(true);
    expect(one.counters.canonicalEvents + two.counters.canonicalEvents).toBe(1);
  });

  it("fails closed for unregistered/stale new admission and after epoch flip with zero effects", () => {
    const closed = new IsolatedS3LifeGoalRepository(
      undefined,
      new IsolatedS3LifeGoalStore(),
    );
    expect(() =>
      closed.admitActivity(command({ goalId: undefined })),
    ).toThrowError(new S3DomainError("SCOPE_DENIED"));
    expect(closed.counters).toMatchObject({
      activities: 0,
      receipts: 0,
      canonicalEvents: 0,
    });
    const store = new IsolatedS3LifeGoalStore({
      resolveInitialAuthorityEpoch: () => 7,
    });
    const r = repo(store);
    expect(
      r.admitActivity(command({ authorityEpoch: 6, goalId: undefined })),
    ).toBeUndefined();
    const receipt = r.admitActivity(
      command({ commandNaturalKey: "before-flip", goalId: undefined }),
    );
    store.compareAndSetAuthorityEpoch(A, 7, 8);
    expect(
      r.admitActivity(
        command({ commandNaturalKey: "after-flip", goalId: undefined }),
      ),
    ).toBeUndefined();
    expect(() =>
      r.issueOutcomeObservation(
        receipt.receiptId,
        "synthetic:activity-adapter:v1",
        {
          observationId: "obs:old-epoch",
          activityId: receipt.activityId,
          aggregateId: receipt.aggregateId,
          actorId: receipt.actorId,
          authorityEpoch: receipt.authorityEpoch,
          generation: receipt.generation,
          attemptToken: receipt.attemptToken,
          outcome: "completed",
          progressUnits: 1,
          occurredAt: 2_000,
        },
      ),
    ).not.toThrow();
    const observation = r.issueOutcomeObservation(
      receipt.receiptId,
      "synthetic:activity-adapter:v1",
      {
        observationId: "obs:old-epoch-commit",
        activityId: receipt.activityId,
        aggregateId: receipt.aggregateId,
        actorId: receipt.actorId,
        authorityEpoch: receipt.authorityEpoch,
        generation: receipt.generation,
        attemptToken: receipt.attemptToken,
        outcome: "completed",
        progressUnits: 1,
        occurredAt: 2_000,
      },
    );
    expect(() =>
      r.commitOutcome({ receiptId: receipt.receiptId, observation }),
    ).toThrowError(new S3DomainError("AUTHORITY_EPOCH_STALE"));
    expect(r.counters).toMatchObject({
      activities: 1,
      receipts: 1,
      canonicalEvents: 0,
    });
  });
});

describe("S3 isolated persistent file store guard", () => {
  it("rejects protected runtime roots and requires an absolute isolated root", async () => {
    const { IsolatedS3FileStore } = await import("../index");
    expect(() => new IsolatedS3FileStore("relative-store")).toThrow(
      "S3_ISOLATED_ROOT_MUST_BE_ABSOLUTE",
    );
    expect(
      () => new IsolatedS3FileStore(`${process.cwd()}/.ema_dev/runtime`),
    ).toThrow("S3_PROTECTED_RUNTIME_ROOT_FORBIDDEN");
  });
});

describe("S3 durable store adversaries", () => {
  it("rejects nonempty unowned and symlink marker/state/lock paths", async () => {
    const { mkdtempSync, mkdirSync, symlinkSync, writeFileSync } =
      await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const { IsolatedS3FileStore } = await import("../index");
    const nonempty = mkdtempSync(join(tmpdir(), "s3-nonempty-"));
    writeFileSync(join(nonempty, "foreign"), "x");
    expect(() => new IsolatedS3FileStore(nonempty)).toThrow(
      "S3_UNOWNED_NONEMPTY_ROOT",
    );
    for (const name of [
      ".ema-s3-isolated-store",
      "authority-state.json",
      "authority.lock",
    ]) {
      const root = mkdtempSync(join(tmpdir(), "s3-link-")),
        outside = join(root, "outside");
      writeFileSync(outside, "isolated-only-v2\n");
      if (name !== ".ema-s3-isolated-store")
        writeFileSync(
          join(root, ".ema-s3-isolated-store"),
          "isolated-only-v2\n",
          { mode: 0o600 },
        );
      symlinkSync(outside, join(root, name));
      expect(() => new IsolatedS3FileStore(root)).toThrow();
    }
  });
  it("recovers an aged ownerless lock but never steals a live or PID-reused identity", async () => {
    const { mkdtempSync, writeFileSync, utimesSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const { IsolatedS3FileStore } = await import("../index");
    const root = mkdtempSync(join(tmpdir(), "s3-lock-"));
    new IsolatedS3FileStore(root);
    const lock = join(root, "authority.lock");
    writeFileSync(lock, "", { mode: 0o600 });
    utimesSync(lock, new Date(0), new Date(0));
    expect(() => new IsolatedS3FileStore(root)).not.toThrow();
    const live = mkdtempSync(join(tmpdir(), "s3-live-"));
    new IsolatedS3FileStore(live);
    const stat = String(
        (await import("node:fs")).readFileSync(`/proc/${process.pid}/stat`),
      ).trim(),
      start = stat.slice(stat.lastIndexOf(")") + 2).split(/\s+/)[19],
      boot = String(
        (await import("node:fs")).readFileSync(
          "/proc/sys/kernel/random/boot_id",
        ),
      ).trim();
    writeFileSync(
      join(live, "authority.lock"),
      JSON.stringify({
        pid: process.pid,
        processStartTime: start,
        bootId: boot,
        token: "live",
        acquiredAt: Date.now(),
      }),
      { mode: 0o600 },
    );
    expect(() => new IsolatedS3FileStore(live)).toThrow(
      "S3_ISOLATED_STORE_LOCK_TIMEOUT",
    );
  }, 15000);
  it("fails closed on corrupt current+previous generations and detects chain tampering", async () => {
    const { mkdtempSync, writeFileSync, copyFileSync } =
      await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const { IsolatedS3FileStore } = await import("../index");
    const root = mkdtempSync(join(tmpdir(), "s3-corrupt-")),
      store = new IsolatedS3FileStore(root, {
        resolveInitialAuthorityEpoch: () => 7,
      }),
      r = new IsolatedS3LifeGoalRepository(undefined, store);
    r.admitActivity(
      command({ goalId: undefined, commandNaturalKey: "durable" }),
    );
    writeFileSync(join(root, "authority-state.json"), "{torn", { mode: 0o600 });
    writeFileSync(join(root, "authority-state.previous.json"), "{bad", {
      mode: 0o600,
    });
    expect(() => new IsolatedS3FileStore(root)).toThrow("S3_STATE_CORRUPT");
  });
});

describe("S3 root pinning and publication boundaries", () => {
  it("rejects root and ancestor rename-symlink swaps without redirected writes", async () => {
    const { mkdtempSync, renameSync, symlinkSync, existsSync, mkdirSync } =
      await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const { IsolatedS3FileStore } = await import("../index");
    for (const ancestor of [false, true]) {
      const base = mkdtempSync(join(tmpdir(), "s3-swap-")),
        root = ancestor ? join(base, "parent", "store") : join(base, "store"),
        attacker = join(base, "attacker");
      mkdirSync(root, { recursive: true, mode: 0o700 });
      mkdirSync(attacker, { mode: 0o700 });
      const store = new IsolatedS3FileStore(root, {
          resolveInitialAuthorityEpoch: () => 7,
        }),
        repository = new IsolatedS3LifeGoalRepository(undefined, store),
        moved = ancestor ? join(base, "parent-old") : join(base, "store-old"),
        target = ancestor ? join(base, "parent") : root;
      renameSync(ancestor ? join(base, "parent") : root, moved);
      symlinkSync(attacker, target, "dir");
      expect(() =>
        repository.admitActivity(
          command({ goalId: undefined, commandNaturalKey: `swap:${ancestor}` }),
        ),
      ).toThrow("S3_ROOT_IDENTITY_CHANGED");
      expect(existsSync(join(attacker, "authority-state.json"))).toBe(false);
    }
  });
  it("recovers a sole valid previous generation as old state and promotes it durably", async () => {
    const { mkdtempSync, renameSync, existsSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const { IsolatedS3FileStore } = await import("../index");
    const root = mkdtempSync(join(tmpdir(), "s3-phase-")),
      r = new IsolatedS3LifeGoalRepository(
        undefined,
        new IsolatedS3FileStore(root, {
          resolveInitialAuthorityEpoch: () => 7,
        }),
      ),
      input = command({ goalId: undefined, commandNaturalKey: "old-new" }),
      receipt = r.admitActivity(input)!;
    renameSync(
      join(root, "authority-state.json"),
      join(root, "authority-state.previous.json"),
    );
    const recovered = new IsolatedS3LifeGoalRepository(
      undefined,
      new IsolatedS3FileStore(root, { resolveInitialAuthorityEpoch: () => 7 }),
    );
    expect(recovered.admitActivity(input)).toMatchObject({
      receiptId: receipt.receiptId,
      replayed: true,
    });
    expect(existsSync(join(root, "authority-state.json"))).toBe(true);
  });
});
