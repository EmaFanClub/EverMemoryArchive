import { randomUUID } from "node:crypto";

/** Persisted limits evaluated atomically by the shared admission store. */
export interface ModelExecutionPolicy {
  manualPaused: boolean;
  policyVersion: number;
  maxConcurrent: number;
  windowMs: number;
  maxAttemptsPerWindow: number;
  leaseMs: number;
  consecutiveFailureThreshold: number;
  failureRateThreshold: number;
  failureRateMinimumAttempts: number;
  circuitCooldownMs: number;
}

export interface ModelExecutionTokenReservation {
  exitId: string;
  naturalKey: string;
  kind: string;
  maximumAttempts: number;
  maximumInputTokens: number;
  maximumOutputTokens: number;
  reservedInputTokens: number;
  reservedOutputTokens: number;
}
export interface ModelExecutionUsage {
  inputTokens?: number;
  outputTokens?: number;
}
export interface ModelExecutionAttemptRecord {
  attemptId: string;
  at: number;
  ok?: boolean;
  settledAt?: number;
  admission?: ModelExecutionTokenReservation;
  usage?: ModelExecutionUsage;
}
export interface ModelExecutionLease {
  attemptId: string;
  expiresAt: number;
}
export interface ModelExecutionState {
  attempts: ModelExecutionAttemptRecord[];
  leases: ModelExecutionLease[];
  consecutiveFailures: number;
  circuitOpenedAt?: number;
  circuitOpenUntil?: number;
  circuitReason?: string;
}
export interface ModelExecutionConfig extends Partial<ModelExecutionPolicy> {
  /** Legacy state is accepted during the idempotent migration only. */
  state?: Partial<ModelExecutionState>;
}
export interface ModelExecutionSnapshot {
  policy: ModelExecutionPolicy;
  state: ModelExecutionState;
  /** Mongo-authoritative observation time; optional for compatible stores. */
  serverNow?: number;
}

export interface ModelExecutionAdmissionStore {
  initializeModelExecution(
    config: ModelExecutionConfig,
  ): Promise<ModelExecutionSnapshot>;
  getModelExecution(): Promise<ModelExecutionSnapshot>;
  updateModelExecutionPolicy(
    patch: Partial<ModelExecutionPolicy>,
  ): Promise<ModelExecutionSnapshot>;
  tryAcquireModelExecution(
    attemptId: string,
    now: number,
    reservation?: ModelExecutionTokenReservation,
  ): Promise<boolean>;
  renewModelExecution(attemptId: string, now: number): Promise<boolean>;
  settleModelExecution(
    attemptId: string,
    ok: boolean,
    now: number,
    usage?: ModelExecutionUsage,
  ): Promise<void>;
  releaseModelExecution(attemptId: string): Promise<void>;
}

export const DEFAULT_MODEL_EXECUTION_POLICY: ModelExecutionPolicy = {
  manualPaused: false,
  policyVersion: 1,
  maxConcurrent: 4,
  windowMs: 60_000,
  maxAttemptsPerWindow: 60,
  leaseMs: 300_000,
  consecutiveFailureThreshold: 8,
  failureRateThreshold: 0.5,
  failureRateMinimumAttempts: 20,
  circuitCooldownMs: 300_000,
};
export type ModelExecutionGuardErrorCode =
  | "MODEL_EXECUTION_PAUSED"
  | "MODEL_EXECUTION_CIRCUIT_OPEN"
  | "MODEL_EXECUTION_BUDGET_EXHAUSTED"
  | "MODEL_EXECUTION_STATE_UNAVAILABLE";
export class ModelExecutionGuardError extends Error {
  readonly retryable = false;
  constructor(
    readonly code: ModelExecutionGuardErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "ModelExecutionGuardError";
  }
}
export function isModelExecutionGuardError(
  error: unknown,
): error is ModelExecutionGuardError {
  return (
    error instanceof ModelExecutionGuardError ||
    (error instanceof Error && error.name === "ModelExecutionGuardError")
  );
}

type Now = () => number;
type Sleep = (ms: number) => Promise<void>;
export class ModelExecutionGuard {
  private static shared = new ModelExecutionGuard();
  static get global() {
    return this.shared;
  }
  static setGlobalForTests(guard: ModelExecutionGuard) {
    this.shared = guard;
  }
  private store?: ModelExecutionAdmissionStore;
  constructor(
    private readonly now: Now = Date.now,
    private readonly sleep: Sleep = (ms) =>
      new Promise((r) => setTimeout(r, ms)),
  ) {}
  configure(store: ModelExecutionAdmissionStore): void {
    this.store = store;
  }

  async execute<T>(
    request: (signal: AbortSignal) => Promise<T>,
    callerSignal?: AbortSignal,
    reservation?: ModelExecutionTokenReservation,
    readUsage?: (result: T) => ModelExecutionUsage | undefined,
  ): Promise<T> {
    const attemptId = randomUUID();
    const leaseMs = await this.acquire(attemptId, reservation);
    const heartbeatMs = Math.max(1, Math.floor(leaseMs / 3));
    // The absolute provider deadline spans heartbeat cycles, but remains before
    // the lease renewed at the preceding heartbeat (8/3 lease periods).
    const providerTimeoutMs = Math.max(1, Math.floor(leaseMs * 2.5));
    const controller = new AbortController();
    const abortFromCaller = () => controller.abort(callerSignal?.reason);
    callerSignal?.addEventListener("abort", abortFromCaller, { once: true });
    if (callerSignal?.aborted) abortFromCaller();

    let heartbeat: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    let settled = false;
    let controlError: Error | undefined;
    let rejectControl!: (error: Error) => void;
    const control = new Promise<never>((_, reject) => {
      rejectControl = reject;
    });
    const abortAttempt = (error: Error) => {
      if (stopped || controlError) return;
      controlError = error;
      controller.abort(error);
      rejectControl(error);
    };
    const renew = async () => {
      if (stopped) return;
      try {
        if (
          !(await this.requireStore().renewModelExecution(
            attemptId,
            this.now(),
          ))
        ) {
          throw new Error(
            "model execution lease renewal was fenced or expired",
          );
        }
      } catch (error) {
        abortAttempt(unavailable(error));
        return;
      }
      if (!stopped) heartbeat = setTimeout(renew, heartbeatMs);
    };
    heartbeat = setTimeout(renew, heartbeatMs);
    const timeout = setTimeout(
      () => abortAttempt(new ModelExecutionTimeoutError(providerTimeoutMs)),
      providerTimeoutMs,
    );

    try {
      let result: T;
      try {
        const provider = request(controller.signal);
        try {
          result = await Promise.race([provider, control]);
        } catch (error) {
          // Capacity is retained until the signal-aware provider callback has
          // actually unwound; this is not a detached Promise.race timeout.
          if (controlError) await provider.catch(() => undefined);
          throw error;
        }
      } catch (providerError) {
        try {
          await this.requireStore().settleModelExecution(
            attemptId,
            false,
            this.now(),
          );
          settled = true;
        } catch (settleError) {
          throw unavailable(settleError);
        }
        throw providerError;
      }
      try {
        await this.requireStore().settleModelExecution(
          attemptId,
          true,
          this.now(),
          readUsage?.(result),
        );
        settled = true;
      } catch (settleError) {
        throw unavailable(settleError);
      }
      return result;
    } finally {
      stopped = true;
      clearTimeout(timeout);
      if (heartbeat) clearTimeout(heartbeat);
      callerSignal?.removeEventListener("abort", abortFromCaller);
      if (!settled)
        await this.requireStore()
          .releaseModelExecution(attemptId)
          .catch(() => undefined);
    }
  }
  async snapshot(): Promise<ModelExecutionSnapshot> {
    return this.requireStore().getModelExecution();
  }
  private async acquire(
    attemptId: string,
    reservation?: ModelExecutionTokenReservation,
  ): Promise<number> {
    const store = this.requireStore();
    for (;;) {
      try {
        if (
          await store.tryAcquireModelExecution(
            attemptId,
            this.now(),
            reservation,
          )
        ) {
          const snapshot = await store.getModelExecution();
          if (
            !snapshot.state.leases.some(
              (lease) => lease.attemptId === attemptId,
            )
          ) {
            await store.releaseModelExecution(attemptId).catch(() => undefined);
            throw new Error(
              "acquired model execution lease could not be observed",
            );
          }
          return snapshot.policy.leaseMs;
        }
      } catch (e) {
        throw unavailable(e);
      }
      let snapshot: ModelExecutionSnapshot;
      try {
        snapshot = await store.getModelExecution();
      } catch (e) {
        throw unavailable(e);
      }
      const { policy, state } = snapshot;
      const now = snapshot.serverNow ?? this.now();
      if (reservation && lifetimeReservationExhausted(state, reservation))
        throw new ModelExecutionGuardError(
          "MODEL_EXECUTION_BUDGET_EXHAUSTED",
          "The model exit natural-key lifetime budget is exhausted.",
        );
      if (policy.manualPaused)
        throw new ModelExecutionGuardError(
          "MODEL_EXECUTION_PAUSED",
          "Global model execution is manually paused.",
        );
      if ((state.circuitOpenUntil ?? 0) > now)
        throw new ModelExecutionGuardError(
          "MODEL_EXECUTION_CIRCUIT_OPEN",
          `Global model circuit is open until ${new Date(state.circuitOpenUntil!).toISOString()}.`,
        );
      if (
        state.attempts.filter((a) => a.at > now - policy.windowMs).length >=
        policy.maxAttemptsPerWindow
      )
        throw new ModelExecutionGuardError(
          "MODEL_EXECUTION_BUDGET_EXHAUSTED",
          "The global model provider-attempt budget is exhausted.",
        );
      await this.sleep(
        Math.min(50, Math.max(5, Math.floor(policy.leaseMs / 20))),
      );
    }
  }
  private requireStore(): ModelExecutionAdmissionStore {
    if (!this.store)
      throw new ModelExecutionGuardError(
        "MODEL_EXECUTION_STATE_UNAVAILABLE",
        "Persistent model execution admission is unavailable; provider access is fail-closed.",
      );
    return this.store;
  }
}

export class ModelExecutionTimeoutError extends Error {
  readonly retryable = false;
  constructor(readonly timeoutMs: number) {
    super(`Model provider attempt timed out after ${timeoutMs}ms.`);
    this.name = "AbortError";
  }
}

function unavailable(error: unknown) {
  return new ModelExecutionGuardError(
    "MODEL_EXECUTION_STATE_UNAVAILABLE",
    `Persistent model execution admission is unavailable; provider access is fail-closed: ${error instanceof Error ? error.message : String(error)}`,
  );
}
export function normalizeModelExecutionPolicy(
  config: ModelExecutionConfig,
): ModelExecutionPolicy {
  const n = (v: number | undefined, d: number, min: number, max: number) =>
    v !== undefined && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : d;
  return {
    manualPaused: config.manualPaused ?? false,
    policyVersion: Math.floor(
      n(config.policyVersion, 1, 1, Number.MAX_SAFE_INTEGER),
    ),
    maxConcurrent: Math.floor(n(config.maxConcurrent, 4, 1, 64)),
    windowMs: Math.floor(n(config.windowMs, 60_000, 10, 86_400_000)),
    maxAttemptsPerWindow: Math.floor(
      n(config.maxAttemptsPerWindow, 60, 1, 100_000),
    ),
    leaseMs: Math.floor(n(config.leaseMs, 300_000, 10, 86_400_000)),
    consecutiveFailureThreshold: Math.floor(
      n(config.consecutiveFailureThreshold, 8, 1, 10_000),
    ),
    failureRateThreshold: n(config.failureRateThreshold, 0.5, 0.01, 1),
    failureRateMinimumAttempts: Math.floor(
      n(config.failureRateMinimumAttempts, 20, 1, 100_000),
    ),
    circuitCooldownMs: Math.floor(
      n(config.circuitCooldownMs, 300_000, 10, 86_400_000),
    ),
  };
}

function lifetimeReservationExhausted(
  state: ModelExecutionState,
  reservation: ModelExecutionTokenReservation,
): boolean {
  const attempts = state.attempts.filter(
    (attempt) =>
      attempt.admission?.exitId === reservation.exitId &&
      attempt.admission.naturalKey === reservation.naturalKey,
  );
  if (attempts.some((attempt) => attempt.admission?.kind !== reservation.kind))
    return true;
  const consumed = (direction: "input" | "output") =>
    attempts.reduce((sum, attempt) => {
      const actual =
        direction === "input"
          ? attempt.usage?.inputTokens
          : attempt.usage?.outputTokens;
      const reserved =
        direction === "input"
          ? attempt.admission?.reservedInputTokens
          : attempt.admission?.reservedOutputTokens;
      return sum + (actual ?? reserved ?? 0);
    }, 0);
  return (
    attempts.length >= reservation.maximumAttempts ||
    consumed("input") + reservation.reservedInputTokens >
      reservation.maximumInputTokens ||
    consumed("output") + reservation.reservedOutputTokens >
      reservation.maximumOutputTokens
  );
}
