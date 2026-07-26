import { payloadHash } from "./canonicalize";
import type { FactTokenCodec } from "./fact-token";
import type {
  InMemoryMutationRepository,
  TransactionCapabilityProbe,
} from "./repository";
import type {
  MutationCommand,
  MutationPlan,
  MutationResponse,
  OperationStatusDTO,
  TrustedContext,
} from "./types";
import { MutationError } from "./types";
export interface KernelPolicy {
  maxAttempts: number;
  lifetimeMs: number;
  leaseMs: number;
  retryDelayMs: number;
  maxProviderAttempts: number;
  maxInputTokens: number;
  maxOutputTokens: number;
  maxRetrievalTokens: number;
  maxContextItems: number;
  privacyRevision: number;
  supportedEpochs: Record<string, number>;
}
export const zeroOperation = (): OperationStatusDTO => ({
  domainFact: "not_committed",
  narrativeArtifact: "not_generated",
  outboxResponsibility: "not_enqueued",
  platformDelivery: "not_requested",
});
function hasJointShape(value: unknown, key = ""): boolean {
  if (Array.isArray(value)) {
    if (/participants|actorIds|subjects/i.test(key) && value.length > 1)
      return true;
    return value.some((v) => hasJointShape(v, key));
  }
  if (value && typeof value === "object")
    return Object.entries(value as Record<string, unknown>).some(
      ([k, v]) =>
        (/participants|jointPolicy|coActors|actorIds|subjects/i.test(k) &&
          (Array.isArray(v) ? v.length > 1 : v !== undefined)) ||
        hasJointShape(v, k),
    );
  return false;
}
export function assertW8(command: MutationCommand): void {
  const actorTargets = command.targetRefs.filter((ref) =>
    /actor|participant|subject/i.test(ref.type),
  );
  if (
    command.actorIds.length !== 1 ||
    !Number.isInteger(command.actorIds[0]) ||
    actorTargets.length > 1 ||
    actorTargets.some((ref) => ref.id !== String(command.actorIds[0])) ||
    hasJointShape(command.payload) ||
    hasJointShape(command.targetRefs)
  )
    throw new MutationError(
      "MULTI_PARTICIPANT_NOT_AVAILABLE",
      "S1 accepts exactly one participant",
      false,
      command.requestId,
    );
}
export class MutationApplicationService {
  constructor(
    private repo: InMemoryMutationRepository,
    private probe: TransactionCapabilityProbe,
    private tokens: FactTokenCodec,
    private policy: KernelPolicy,
    private now: () => number = Date.now,
  ) {}
  private operation(
    domainFact: OperationStatusDTO["domainFact"],
    outbox: OperationStatusDTO["outboxResponsibility"] = "not_enqueued",
  ): OperationStatusDTO {
    return { ...zeroOperation(), domainFact, outboxResponsibility: outbox };
  }
  async submit(
    context: TrustedContext,
    command: MutationCommand,
    execute: (
      fence: () => Promise<void>,
      signal?: AbortSignal,
    ) => Promise<MutationPlan>,
  ): Promise<MutationResponse> {
    assertW8(command);
    if (command.schemaVersion !== "s1.w0e.command.v1")
      throw new MutationError(
        "INVALID_COMMAND",
        "Unsupported command schema",
        false,
        command.requestId,
      );
    const now = this.now(),
      observation = await this.probe.observe(now);
    if (
      !observation.supported ||
      !observation.majorityAcknowledged ||
      observation.expiresAt <= now
    )
      throw new MutationError(
        "TRANSACTION_CAPABILITY_UNAVAILABLE",
        "Transaction capability is not proven",
        false,
        command.requestId,
      );
    const cap = this.repo.getCapability(command.capabilityId);
    if (!cap || cap.revoked)
      throw new MutationError(
        "CAPABILITY_REVOKED",
        "Capability unavailable",
        false,
        command.requestId,
      );
    if (
      cap.realmId !== command.realmId ||
      cap.worldId !== command.worldId ||
      cap.actorId !== command.actorIds[0] ||
      cap.factClass !== command.authority.factClass
    )
      throw new MutationError(
        "SCOPE_MISMATCH",
        "Capability scope mismatch",
        false,
        command.requestId,
      );
    if (cap.epoch !== command.authority.epoch)
      throw new MutationError(
        "AUTHORITY_EPOCH_STALE",
        "Capability epoch mismatch",
        false,
        command.requestId,
      );
    const authority = this.repo.getAuthority(command.authority.factClass);
    if (
      !authority ||
      authority.epoch !== command.authority.epoch ||
      (this.policy.supportedEpochs[command.authority.factClass] ?? -1) <
        authority.epoch
    )
      throw new MutationError(
        "AUTHORITY_EPOCH_STALE",
        "Unsupported authority epoch",
        false,
        command.requestId,
      );
    const hash = payloadHash(context, command);
    const admitted = await this.repo.admit(
      command,
      hash,
      now,
      this.policy.maxAttempts,
      this.policy.lifetimeMs,
    );
    if (!admitted.created && admitted.receipt.state === "committed")
      return {
        disposition: "replayed",
        result: admitted.receipt.canonicalResult as never,
      };
    if (!admitted.created && admitted.receipt.state === "result_unknown")
      return {
        disposition: "result_unknown",
        result: admitted.receipt.canonicalResult as never,
        operation: this.operation("result_unknown"),
      };
    if (!admitted.created && admitted.receipt.state === "rejected")
      return {
        disposition: "rejected",
        result: admitted.receipt.canonicalResult as never,
      };
    if (
      !admitted.created &&
      (admitted.receipt.state === "accepted" ||
        admitted.receipt.state === "executing")
    )
      return {
        disposition: "executing",
        operation: this.operation("not_committed"),
      };
    const claimed = await this.repo.claim(
      command,
      this.now(),
      this.policy.leaseMs,
    );
    if (claimed.state === "committed")
      return {
        disposition: "replayed",
        result: claimed.canonicalResult as never,
      };
    if (claimed.state === "rejected")
      return {
        disposition: "rejected",
        result: claimed.canonicalResult as never,
      };
    if (claimed.state === "result_unknown")
      return {
        disposition: "result_unknown",
        result: claimed.canonicalResult as never,
        operation: this.operation("result_unknown"),
      };
    if (claimed.state === "needs_attention")
      return {
        disposition: "needs_attention",
        operation: this.operation("needs_attention"),
      };
    if (claimed.state === "failed_retryable")
      return {
        disposition: "failed_retryable",
        operation: this.operation("failed_retryable"),
      };
    if (
      claimed.state === "executing" &&
      claimed.currentAttemptToken === undefined
    )
      return {
        disposition: "executing",
        operation: this.operation("not_committed"),
      };
    const token = claimed.currentAttemptToken!;
    const controller = new AbortController();
    let heartbeatFailure: unknown;
    const fence = async () => {
      if (heartbeatFailure) throw heartbeatFailure;
      await this.repo.assertFence(command, token, this.now(), cap.revision);
    };
    await fence();
    // Renew well before expiry. The timer is always disposed and unref'd, so a
    // stopped service/request cannot leave an immortal worker behind.
    const heartbeatEvery = Math.max(1, Math.floor(this.policy.leaseMs / 3));
    const heartbeat = setInterval(() => {
      void this.repo
        .heartbeat(command, token, this.now(), this.policy.leaseMs)
        .catch((error) => {
          heartbeatFailure = error;
          controller.abort(error);
        });
    }, heartbeatEvery);
    heartbeat.unref?.();
    let plan: MutationPlan;
    try {
      plan = await execute(fence, controller.signal);
      if (plan.events.length === 0)
        throw new MutationError(
          "INVALID_OUTCOME",
          "A committed mutation must emit a canonical event",
        );
      await fence();
    } catch (error) {
      if (
        error instanceof MutationError &&
        error.reasonCode === "RESULT_UNKNOWN"
      ) {
        await this.repo.settleUnknown(command, token, this.now());
        return {
          disposition: "result_unknown",
          result: this.repo.getReceipt(command)!.canonicalResult as never,
          operation: this.operation("result_unknown"),
        };
      }
      if (error instanceof MutationError && !error.retryable) {
        const result = await this.repo.reject(
          command,
          token,
          this.now(),
          error.reasonCode,
        );
        return { disposition: "rejected", result };
      }
      await this.repo.failRetryable(
        command,
        token,
        this.now(),
        this.now() + this.policy.retryDelayMs,
      );
      const r = this.repo.getReceipt(command)!;
      return r.state === "needs_attention"
        ? {
            disposition: "needs_attention",
            operation: this.operation("needs_attention"),
          }
        : {
            disposition: "failed_retryable",
            operation: this.operation("failed_retryable"),
          };
    } finally {
      clearInterval(heartbeat);
      controller.abort("operation-settled");
    }
    try {
      const result = await this.repo.commit(
        command,
        token,
        cap.revision,
        plan,
        this.now(),
        this.tokens,
        this.policy.privacyRevision,
      );
      return { disposition: "committed", result };
    } catch (error) {
      if (
        error instanceof MutationError &&
        !error.retryable &&
        [
          "REVISION_CONFLICT",
          "VISIBILITY_SCOPE_MISMATCH",
          "INVALID_OUTCOME",
        ].includes(error.reasonCode)
      ) {
        const result = await this.repo.reject(
          command,
          token,
          this.now(),
          error.reasonCode,
        );
        return { disposition: "rejected", result };
      }
      throw error;
    }
  }
  static assertBudget(
    policy: KernelPolicy,
    usage: {
      providerAttempts: number;
      inputTokens: number;
      outputTokens: number;
      retrievalTokens: number;
      contextItems: number;
    },
  ): void {
    if (
      usage.providerAttempts > policy.maxProviderAttempts ||
      usage.inputTokens > policy.maxInputTokens ||
      usage.outputTokens > policy.maxOutputTokens ||
      usage.retrievalTokens > policy.maxRetrievalTokens ||
      usage.contextItems > policy.maxContextItems
    )
      throw new MutationError(
        "RETRY_EXHAUSTED",
        "Task lifetime budget exhausted",
      );
  }
}
