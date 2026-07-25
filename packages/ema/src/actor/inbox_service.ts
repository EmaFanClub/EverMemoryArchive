import type {
  InboxDB,
  InboxEntity,
  InboxIngress,
  InboxOutcome,
  InboxStatus,
} from "../db";

export const DEFAULT_INBOX_RECOVERY_BUDGET = 20;
export interface InboxProcessResult {
  outcome: InboxOutcome;
}
export interface InboxHandlerContext {
  signal: AbortSignal;
  /** Extends and verifies the current claim immediately before a provider/tool/business commit. */
  assertLive(): Promise<void>;
}
export interface InboxReadDTO {
  schemaVersion: 1;
  id: string;
  actorId: number;
  conversationId: number;
  correlationId: string;
  state: InboxStatus;
  attempts: { used: number; maximum: number };
  timing: {
    receivedAt: number;
    updatedAt: number;
    availableAt: number;
    completedAt?: number;
    leaseUntil?: number;
  };
  attention: { required: boolean; since?: number; error?: string };
}

/** Application boundary shared by A3 ingress, the persistent actor consumer and A5 queries. */
export class InboxService {
  constructor(
    private readonly db: InboxDB,
    private readonly ownerId: string,
    private readonly wallNow: () => number = Date.now,
  ) {}
  ingest(input: InboxIngress, now?: number) {
    return this.db.ingest(input, now);
  }

  async processOne(
    actorId: number,
    handler: (
      entity: InboxEntity,
      context: InboxHandlerContext,
    ) => Promise<InboxProcessResult>,
    options: {
      awake: boolean;
      now?: number;
      leaseMs?: number;
      retryDelayMs?: number;
      inboxId?: string;
    } = { awake: true },
  ): Promise<InboxEntity | null> {
    const claimNow = options.now ?? this.wallNow();
    const leaseMs = options.leaseMs ?? 60_000;
    const claim = await this.db.claim(
      actorId,
      this.ownerId,
      claimNow,
      leaseMs,
      options.inboxId,
    );
    if (!claim) return null;
    if (!options.awake) {
      await this.db.deferUntilWake(
        claim.entity.inboxId,
        claim.token,
        this.wallNow(),
      );
      return claim.entity;
    }

    const abort = new AbortController();
    let fenceLost: Error | null = null;
    let renewing = false;
    const assertLive = async (): Promise<void> => {
      if (fenceLost) throw fenceLost;
      const live = await this.db.renew(
        claim.entity.inboxId,
        claim.token,
        this.wallNow(),
        leaseMs,
      );
      if (!live) {
        fenceLost = new Error(
          "INBOX_FENCE_REJECTED: claim lease/token is stale.",
        );
        abort.abort(fenceLost);
        throw fenceLost;
      }
    };
    const heartbeatMs = Math.max(1, Math.floor(leaseMs / 3));
    const heartbeat = setInterval(() => {
      if (renewing || fenceLost) return;
      renewing = true;
      void assertLive()
        .catch(() => undefined)
        .finally(() => {
          renewing = false;
        });
    }, heartbeatMs);
    heartbeat.unref?.();

    try {
      // Fence immediately before any expensive work. Handlers must call assertLive again
      // immediately before each durable side effect.
      await assertLive();
      const result = await handler(claim.entity, {
        signal: abort.signal,
        assertLive,
      });
      await assertLive();
      const settleNow = this.wallNow();
      if (
        !(await this.db.complete(
          claim.entity.inboxId,
          claim.token,
          result.outcome,
          settleNow,
        ))
      ) {
        throw new Error(
          "INBOX_FENCE_REJECTED: claim token is stale at settle.",
        );
      }
    } catch (error) {
      if (
        fenceLost ||
        (error instanceof Error &&
          error.message.startsWith("INBOX_FENCE_REJECTED"))
      ) {
        throw fenceLost ?? error;
      }
      const failedAt = this.wallNow();
      await this.db.fail(
        claim.entity.inboxId,
        claim.token,
        error instanceof Error ? error.message : String(error),
        failedAt + (options.retryDelayMs ?? 30_000),
        failedAt,
      );
    } finally {
      clearInterval(heartbeat);
      abort.abort();
    }
    return claim.entity;
  }

  async recover(
    actorId: number,
    awake: boolean,
    limit = DEFAULT_INBOX_RECOVERY_BUDGET,
    now = this.wallNow(),
  ): Promise<{ expiredRecovered: number; wakeReleased: number }> {
    const budget = Math.min(Math.max(limit, 0), DEFAULT_INBOX_RECOVERY_BUDGET);
    const expiredRecovered = await this.db.recoverExpired(actorId, budget, now);
    const wakeReleased = awake
      ? await this.db.releaseDeferred(
          actorId,
          Math.max(0, budget - expiredRecovered),
          now,
        )
      : 0;
    return { expiredRecovered, wakeReleased };
  }

  async list(input: {
    actorId: number;
    conversationId?: number;
    status?: InboxStatus;
    limit?: number;
  }): Promise<InboxReadDTO[]> {
    return (await this.db.list(input)).map(toInboxReadDTO);
  }
}

export function toInboxReadDTO(entity: InboxEntity): InboxReadDTO {
  return {
    schemaVersion: 1,
    id: entity.inboxId,
    actorId: entity.actorId,
    conversationId: entity.conversationId,
    correlationId: entity.correlationId,
    state: entity.status,
    attempts: { used: entity.attemptCount, maximum: entity.maxAttempts },
    timing: {
      receivedAt: entity.createdAt,
      updatedAt: entity.updatedAt,
      availableAt: entity.availableAt,
      ...(entity.completedAt !== undefined
        ? { completedAt: entity.completedAt }
        : {}),
      ...(entity.leaseUntil !== undefined
        ? { leaseUntil: entity.leaseUntil }
        : {}),
    },
    attention: {
      required: entity.status === "needs_attention",
      ...(entity.needsAttentionAt !== undefined
        ? { since: entity.needsAttentionAt }
        : {}),
      ...(entity.lastError ? { error: entity.lastError } : {}),
    },
  };
}
