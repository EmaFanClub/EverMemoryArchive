import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type {
  ActionEnvelope,
  CommitReceipt,
  ExecutionObservation,
} from "./contracts";
import {
  ActionEnvelopeSchema,
  CommitReceiptSchema,
  canonicalJson,
} from "./contracts";

export type AdmissionResult =
  | { disposition: "accepted" | "replayed"; receipt: CommitReceipt }
  | {
      disposition: "rejected_payload";
      reasonCode: "IDEMPOTENCY_PAYLOAD_MISMATCH";
    };

/** Minimal isolated authority harness. It performs no provider or domain-effect calls. */
export class IsolatedReceiptRepository {
  readonly counters = {
    receiptAdmissions: 0,
    effectWrites: 0,
    replacementActions: 0,
    providerCalls: 0,
    authorityProofsIssued: 0,
    naturalKeyRereads: 0,
  };
  readonly #receipts = new Map<string, CommitReceipt>();
  readonly #effects = new Map<string, ExecutionObservation>();
  readonly #proofKey = randomBytes(32);
  readonly #allowlistedAdapters: ReadonlySet<string>;

  constructor(
    allowlistedAdapters: readonly string[] = ["kernel:v1", "tool:fixture:v1"],
  ) {
    this.#allowlistedAdapters = new Set(allowlistedAdapters);
  }

  admit(envelopeInput: ActionEnvelope): AdmissionResult {
    const envelope = ActionEnvelopeSchema.parse(envelopeInput);
    const existing = this.#receipts.get(envelope.idempotencyKey);
    if (existing)
      return existing.payloadHash === envelope.payloadHash
        ? { disposition: "replayed", receipt: existing }
        : {
            disposition: "rejected_payload",
            reasonCode: "IDEMPOTENCY_PAYLOAD_MISMATCH",
          };
    const receipt = CommitReceiptSchema.parse({
      schemaVersion: "rb2.commit-receipt.v1",
      actionId: envelope.actionId,
      idempotencyKey: envelope.idempotencyKey,
      payloadHash: envelope.payloadHash,
      primitivePlanHash: envelope.primitivePlanHash,
      expectedPrimitiveIds: envelope.expectedPrimitiveIds,
      expectedPrimitiveNaturalKeys: Object.fromEntries(
        envelope.primitivePlan.map((p) => [p.primitiveId, p.naturalKey]),
      ),
      state: "executing",
      authorityEpoch: envelope.authorityEpoch,
      generation: 0,
      attemptCount: 1,
      maxAttempts: envelope.attemptPolicy.maxAttempts,
      aggregateRevisionAtAdmission:
        envelope.expectedRevisions[0]?.revision ?? 0,
      attemptToken: `attempt:${envelope.actionId}:0`,
    });
    this.#receipts.set(envelope.idempotencyKey, receipt);
    this.counters.receiptAdmissions++;
    return { disposition: "accepted", receipt };
  }

  takeover(idempotencyKey: string): CommitReceipt {
    const old = this.#receipts.get(idempotencyKey);
    if (!old) throw new Error("receipt not found");
    const next = CommitReceiptSchema.parse({
      ...old,
      generation: old.generation + 1,
      attemptToken: `attempt:${old.actionId}:${old.generation + 1}`,
    });
    this.#receipts.set(idempotencyKey, next);
    return next;
  }

  issueObservation(
    receipt: CommitReceipt,
    adapterId: string,
    input: Omit<ExecutionObservation, "sourceAdapterId" | "sourceProof">,
  ): ExecutionObservation {
    if (
      !this.#allowlistedAdapters.has(adapterId) ||
      input.sourceKind === "model"
    )
      throw new Error("adapter is not authority-capable");
    const unsigned = { ...input, sourceAdapterId: adapterId };
    const sourceProof = this.#sign(unsigned);
    this.counters.authorityProofsIssued++;
    return { ...unsigned, sourceProof };
  }

  verifies(observation: ExecutionObservation): boolean {
    if (
      !observation.sourceAdapterId ||
      !observation.sourceProof ||
      !this.#allowlistedAdapters.has(observation.sourceAdapterId)
    )
      return false;
    const { sourceProof, ...unsigned } = observation;
    const expected = this.#sign(unsigned);
    return timingSafeEqual(Buffer.from(sourceProof), Buffer.from(expected));
  }

  recordEffect(observation: ExecutionObservation): void {
    if (!this.verifies(observation)) throw new Error("untrusted observation");
    if (!this.#effects.has(observation.sourceNaturalKey)) {
      this.#effects.set(observation.sourceNaturalKey, observation);
      this.counters.effectWrites++;
    }
  }

  rereadEffect(naturalKey: string): ExecutionObservation | undefined {
    this.counters.naturalKeyRereads++;
    return this.#effects.get(naturalKey);
  }

  resolveUnknown(receipt: CommitReceipt): ExecutionObservation[] | undefined {
    const observations = receipt.expectedPrimitiveIds.map((id) =>
      this.rereadEffect(receipt.expectedPrimitiveNaturalKeys[id]!),
    );
    return observations.every(Boolean)
      ? (observations as ExecutionObservation[])
      : undefined;
  }

  #sign(value: unknown): string {
    return createHmac("sha256", this.#proofKey)
      .update(canonicalJson(value))
      .digest("hex");
  }
}
