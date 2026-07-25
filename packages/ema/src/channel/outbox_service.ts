import type { ActorChatResponse } from "../actor";
import type {
  OutboxDB,
  OutboxEntity,
  OutboxEnqueue,
  OutboxStatus,
} from "../db";

export interface DeliveryAttemptResult {
  disposition:
    | "delivered"
    | "accepted"
    | "retryable"
    | "auth_failed"
    | "unknown";
  bridgeMessageId?: string;
  code?: string;
  error?: string;
}
export interface OutboxReadDTO {
  schemaVersion: 1;
  id: string;
  actorId: number;
  conversationId: number;
  correlationId: string;
  connector: string;
  kind: "reply" | "proactive";
  state: OutboxStatus;
  attempts: { used: number; maximum: number };
  timing: {
    createdAt: number;
    updatedAt: number;
    availableAt: number;
    completedAt?: number;
    leaseUntil?: number;
  };
  delivery: {
    bridgeAccepted: boolean;
    delivered: boolean;
    unknown: boolean;
    bridgeMessageId?: string;
  };
  attention: { required: boolean; errorCode?: string; error?: string };
}
export class OutboxService {
  constructor(
    private readonly db: OutboxDB,
    private readonly ownerId: string,
  ) {}
  enqueue(input: OutboxEnqueue, now?: number) {
    return this.db.enqueue(input, now);
  }
  enqueueResponse(
    response: ActorChatResponse,
    input: {
      realm: "default" | "sandbox";
      connector: string;
      kind?: "reply" | "proactive";
      correlationId?: string;
    },
    now?: number,
  ) {
    return this.enqueue(
      {
        actorId: response.actorId,
        conversationId: response.conversationId,
        realm: input.realm,
        connector: input.connector,
        idempotencyKey: `${input.realm}|${input.connector}|${response.conversationId}|actor-msg:${response.msgId}`,
        correlationId: input.correlationId ?? `actor-msg:${response.msgId}`,
        kind: input.kind ?? "reply",
        payload: response,
      },
      now,
    );
  }
  async processOne(
    send: (
      entity: OutboxEntity,
      signal: AbortSignal,
    ) => Promise<DeliveryAttemptResult>,
    options: {
      now?: number;
      leaseMs?: number;
      retryDelayMs?: number;
      outboxId?: string;
      clock?: () => number;
      heartbeatMs?: number;
    } = {},
  ) {
    const clock = options.clock ?? Date.now;
    const claimNow = options.now ?? clock();
    const leaseMs = options.leaseMs ?? 60_000;
    const claim = await this.db.claim(
      this.ownerId,
      claimNow,
      leaseMs,
      options.outboxId,
    );
    if (!claim) return null;
    const abort = new AbortController();
    let fenceLost = false;
    let renewing = false;
    const heartbeatMs = Math.max(
      10,
      Math.min(
        options.heartbeatMs ?? Math.floor(leaseMs / 3),
        Math.max(10, leaseMs - 1),
      ),
    );
    const heartbeat = setInterval(() => {
      if (renewing || fenceLost) return;
      renewing = true;
      void this.db
        .renew(claim.entity.outboxId, claim.token, clock(), leaseMs)
        .then((renewed) => {
          if (!renewed) {
            fenceLost = true;
            abort.abort(new Error("OUTBOX_LEASE_LOST"));
          }
        })
        .catch(() => {
          fenceLost = true;
          abort.abort(new Error("OUTBOX_LEASE_RENEW_FAILED"));
        })
        .finally(() => {
          renewing = false;
        });
    }, heartbeatMs);
    let result: DeliveryAttemptResult;
    try {
      result = await send(claim.entity, abort.signal);
    } catch (error) {
      result = {
        disposition: "unknown",
        code: abort.signal.aborted
          ? "LEASE_LOST_DELIVERY_UNKNOWN"
          : "TRANSPORT_THROW",
        error: error instanceof Error ? error.message : String(error),
      };
    } finally {
      clearInterval(heartbeat);
      while (renewing) await new Promise((resolve) => setTimeout(resolve, 0));
    }
    if (fenceLost)
      throw new Error("OUTBOX_FENCE_REJECTED: lease lost during send");
    const mapped =
      result.disposition === "delivered"
        ? "delivered"
        : result.disposition === "accepted"
          ? "accepted_by_bridge"
          : result.disposition === "retryable"
            ? "failed_retryable"
            : result.disposition === "auth_failed"
              ? "needs_attention"
              : "delivery_unknown";
    const settledAt = clock();
    const settled = await this.db.settle(
      claim.entity.outboxId,
      claim.token,
      {
        status: mapped,
        retryAt:
          mapped === "failed_retryable"
            ? settledAt + (options.retryDelayMs ?? 30_000)
            : undefined,
        bridgeMessageId: result.bridgeMessageId,
        errorCode: result.code,
        error: result.error,
      },
      settledAt,
    );
    if (!settled) throw new Error("OUTBOX_FENCE_REJECTED");
    return { ...claim.entity, status: mapped } as OutboxEntity;
  }

  async list(input: Parameters<OutboxDB["list"]>[0]) {
    return (await this.db.list(input)).map(toOutboxReadDTO);
  }
  recover(limit = 20, now = Date.now()) {
    return this.db.recoverExpired(Math.min(Math.max(limit, 0), 100), now);
  }
  cancelRevoked(actorId: number, connector: string, now?: number) {
    return this.db.cancelByConnector(
      actorId,
      connector,
      "Connector authorization was revoked.",
      now,
    );
  }
}
export function toOutboxReadDTO(e: OutboxEntity): OutboxReadDTO {
  return {
    schemaVersion: 1,
    id: e.outboxId,
    actorId: e.actorId,
    conversationId: e.conversationId,
    correlationId: e.correlationId,
    connector: e.connector,
    kind: e.kind,
    state: e.status,
    attempts: { used: e.attemptCount, maximum: e.maxAttempts },
    timing: {
      createdAt: e.createdAt,
      updatedAt: e.updatedAt,
      availableAt: e.availableAt,
      ...(e.completedAt ? { completedAt: e.completedAt } : {}),
      ...(e.leaseUntil ? { leaseUntil: e.leaseUntil } : {}),
    },
    delivery: {
      bridgeAccepted: ["accepted_by_bridge", "delivered"].includes(e.status),
      delivered: e.status === "delivered",
      unknown: e.status === "delivery_unknown",
      ...(e.bridgeMessageId ? { bridgeMessageId: e.bridgeMessageId } : {}),
    },
    attention: {
      required: e.status === "needs_attention",
      ...(e.lastErrorCode ? { errorCode: e.lastErrorCode } : {}),
      ...(e.lastError ? { error: e.lastError } : {}),
    },
  };
}
