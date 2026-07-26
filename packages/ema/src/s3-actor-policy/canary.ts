import {
  IsolatedS3LifeGoalRepository,
  IsolatedS3LifeGoalStore,
  type ActivityOutcome,
  type GoalCore,
} from "../s3-life-goal";
import type {
  ActorPolicyCanaryCounters,
  ActorPolicyIntent,
  ActorPolicyAllowedSet,
  S3ActorActionEnvelope,
  S3ActorPolicyOutcome,
  S3ActorPolicyReceipt,
} from "./contracts";
import {
  admitActorIntent,
  compileActorActionEnvelope,
  toActivityCommand,
} from "./policy";

/** Isolated orchestration only: delegates all Activity authority, fencing and replay to s3-life-goal. */
export class IsolatedS3ActorPolicyCanary {
  readonly repository: IsolatedS3LifeGoalRepository;
  #actorPolicySelections = 0;
  #kernelVetoes = 0;
  #envelopes = 0;
  #tracedAcceptedActions = 0;
  readonly #tracesByReceipt = new Map<string, S3ActorActionEnvelope>();

  constructor(
    repository = new IsolatedS3LifeGoalRepository(
      undefined,
      new IsolatedS3LifeGoalStore({ resolveInitialAuthorityEpoch: () => 7 }),
    ),
  ) {
    this.repository = repository;
  }

  createIntrinsicGoal(
    input: Parameters<IsolatedS3LifeGoalRepository["createGoal"]>[0] & {
      source: "actor_intrinsic";
      ownerCentered: false;
    },
  ): GoalCore {
    const { source: _source, ownerCentered: _ownerCentered, ...goal } = input;
    return this.repository.createGoal(goal);
  }

  get counters(): ActorPolicyCanaryCounters {
    return {
      ...structuredClone(this.repository.counters),
      actorPolicySelections: this.#actorPolicySelections,
      kernelVetoes: this.#kernelVetoes,
      envelopes: this.#envelopes,
      tracedAcceptedActions: this.#tracedAcceptedActions,
    };
  }

  admit(
    intent: ActorPolicyIntent,
    set: ActorPolicyAllowedSet,
    now: number,
  ):
    | { disposition: "accepted" | "replayed"; receipt: S3ActorPolicyReceipt }
    | {
        disposition: "vetoed" | "rest" | "declined" | "no_action";
        reason: string;
      } {
    this.#actorPolicySelections++;
    const admission = admitActorIntent(intent, set, now);
    if (admission.disposition !== "accepted") {
      if (admission.disposition === "vetoed") this.#kernelVetoes++;
      return admission;
    }
    const envelope = compileActorActionEnvelope(intent, admission, set);
    const activityReceipt = this.repository.admitActivity(
      toActivityCommand(envelope),
    );
    if (!activityReceipt) {
      return { disposition: "vetoed", reason: "AUTHORITY_EPOCH_STALE" };
    }
    if (!activityReceipt.replayed) {
      this.#envelopes++;
      this.#tracedAcceptedActions++;
      this.#tracesByReceipt.set(activityReceipt.receiptId, envelope);
    }
    return {
      disposition: activityReceipt.replayed ? "replayed" : "accepted",
      receipt: {
        schemaVersion: "s3.actor-policy-receipt.v1",
        envelope,
        activityReceipt,
        replayed: activityReceipt.replayed,
      },
    };
  }

  settle(
    receipt: S3ActorPolicyReceipt,
    input: {
      observationId: string;
      outcome: ActivityOutcome;
      progressUnits: number;
      occurredAt: number;
    },
  ): S3ActorPolicyOutcome {
    const bound = this.#tracesByReceipt.get(receipt.activityReceipt.receiptId);
    if (!bound || bound.payloadHash !== receipt.envelope.payloadHash)
      throw new Error("S3_CAUSAL_TRACE_MISSING");
    const r = receipt.activityReceipt;
    const observation = this.repository.issueOutcomeObservation(
      r.receiptId,
      "synthetic:activity-adapter:v1",
      {
        observationId: input.observationId,
        activityId: r.activityId,
        aggregateId: r.aggregateId,
        actorId: r.actorId,
        authorityEpoch: r.authorityEpoch,
        generation: r.generation,
        attemptToken: r.attemptToken,
        outcome: input.outcome,
        progressUnits: input.progressUnits,
        occurredAt: input.occurredAt,
      },
    );
    const settled = this.repository.commitOutcome({
      receiptId: r.receiptId,
      observation,
    });
    return {
      schemaVersion: "s3.actor-policy-outcome.v1",
      outcome: settled.event.outcome,
      event: settled.event,
      activity: settled.activity,
      goal: settled.goal,
      observation,
      receiptId: r.receiptId,
      causalTrace: bound.causalTrace,
      replayed: settled.replayed,
    };
  }
}
