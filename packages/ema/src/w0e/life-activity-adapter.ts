import { createHash } from "node:crypto";
import type { EventDraft, MutationPlan, VisibilityDescriptor } from "./types";
export type LifeAttemptDraft =
  | { outcome: "completed"; result: string; evidence: unknown[] }
  | {
      outcome: "partial";
      progress: string;
      retryAt?: number;
      evidence: unknown[];
    }
  | {
      outcome: "blocked";
      reason: string;
      retryAt: number;
      evidence?: unknown[];
    }
  | {
      outcome: "failed";
      error: string;
      retryable: boolean;
      evidence?: unknown[];
    };
export interface LifeActivityValue {
  id: number;
  status: "planned" | "running" | "completed" | "cancelled";
  activityGeneration?: number;
  progress?: string;
  nextAttemptAt?: number;
  autoRetryDisabled?: boolean;
  needsAttentionAt?: number;
  [key: string]: unknown;
}
export interface LifeAttemptContext {
  generation: number;
  attemptNumber: number;
  attemptToken: string;
  now: number;
  retryExhausted: boolean;
  maxRetryAt: number;
  visibility: VisibilityDescriptor;
}
export function adaptLifeActivityResult(
  activity: LifeActivityValue,
  draft: LifeAttemptDraft,
  context: LifeAttemptContext,
): MutationPlan {
  if (activity.status !== "running")
    throw new Error("LifeActivity must be fenced running");
  const generation = activity.activityGeneration ?? 1;
  if (generation !== context.generation)
    throw new Error("LifeActivity generation fence lost");
  const tokenHash = createHash("sha256")
    .update(context.attemptToken)
    .digest("hex");
  const base = {
    activityId: activity.id,
    generation,
    attemptNumber: context.attemptNumber,
    sourceAttemptTokenHash: tokenHash,
  };
  const next = { ...activity };
  const events: EventDraft[] = [];
  const push = (eventType: string, body: unknown) =>
    events.push({ eventType, body, visibility: context.visibility });
  if (draft.outcome === "completed") {
    next.status = "completed";
    push("life_activity.completed.v1", {
      ...base,
      result: draft.result,
      evidence: draft.evidence,
      postRevision: "commit-assigned",
    });
  } else if (draft.outcome === "partial") {
    next.status = "planned";
    next.progress = draft.progress;
    push("life_activity.partial_progress.v1", {
      ...base,
      progress: draft.progress,
      evidence: draft.evidence,
      postRevision: "commit-assigned",
    });
    if (draft.retryAt !== undefined) {
      const retryAt = Math.min(draft.retryAt, context.maxRetryAt);
      next.nextAttemptAt = retryAt;
      push("life_activity.rescheduled.v1", {
        ...base,
        reason: "partial_progress",
        retryAt,
        postRevision: "commit-assigned",
      });
    }
  } else if (
    draft.outcome === "blocked" ||
    (draft.outcome === "failed" && draft.retryable && !context.retryExhausted)
  ) {
    const proposed =
      draft.outcome === "blocked" ? draft.retryAt : context.now + 1;
    const retryAt = Math.min(proposed, context.maxRetryAt);
    next.status = "planned";
    next.nextAttemptAt = retryAt;
    push("life_activity.rescheduled.v1", {
      ...base,
      reason: draft.outcome === "blocked" ? draft.reason : draft.error,
      retryAt,
      postRevision: "commit-assigned",
    });
  } else {
    next.status = "planned";
    next.autoRetryDisabled = true;
    next.needsAttentionAt = context.now;
    push("life_activity.not_achieved.v1", {
      ...base,
      reason: draft.outcome === "failed" ? draft.error : "retry_exhausted",
      postRevision: "commit-assigned",
    });
  }
  return {
    aggregateRef: { type: "life_activity", id: String(activity.id) },
    nextValue: next,
    events,
  };
}
export function readLegacyActivity(
  value: LifeActivityValue,
): LifeActivityValue & { activityGeneration: number } {
  return { ...value, activityGeneration: value.activityGeneration ?? 1 };
}
