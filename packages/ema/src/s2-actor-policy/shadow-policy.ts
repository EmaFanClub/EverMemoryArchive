import { createHash } from "node:crypto";
import { canonicalJson, computeAllowedSet } from "./affordance-engine";
import type {
  AllowedSet,
  AttemptKind,
  ShadowPath,
  ShadowTrace,
  SyntheticProposal,
  TrustedAffordanceSnapshot,
} from "./contracts";

export const ZERO_ATTEMPT_CAPS: Readonly<Record<AttemptKind, 0>> =
  Object.freeze({
    text: 0,
    embedding: 0,
    classifier: 0,
    evaluator: 0,
    tool: 0,
    channel: 0,
  });

export class ZeroAttemptAdmissionGate {
  readonly caps = ZERO_ATTEMPT_CAPS;
  readonly attempts: Readonly<Record<AttemptKind, 0>> = ZERO_ATTEMPT_CAPS;
  dispatch(_kind: AttemptKind): never {
    throw new Error("S2_ZERO_ATTEMPT_CAP");
  }
}

export interface ShadowEvidenceStore {
  append(trace: ShadowTrace): void;
  list(): readonly ShadowTrace[];
}

/** Explicitly isolated in-memory evidence; it has no production repository dependency. */
export class InMemoryShadowEvidenceStore implements ShadowEvidenceStore {
  readonly #traces: ShadowTrace[] = [];
  append(trace: ShadowTrace): void {
    this.#traces.push(structuredClone(trace));
  }
  list(): readonly ShadowTrace[] {
    return this.#traces.map((trace) => structuredClone(trace));
  }
}

const traceId = (value: unknown): string =>
  `shadow_${createHash("sha256").update(canonicalJson(value)).digest("hex").slice(0, 32)}`;
const boundedMotivation = (value: string | undefined): string | undefined =>
  value === undefined ? undefined : value.slice(0, 280);

export interface RunShadowInput {
  allowedSet: AllowedSet;
  proposal: SyntheticProposal;
  path: ShadowPath;
  createdAt: number;
  currentFactSnapshotToken: string;
  currentAuthorityEpoch: number;
  currentPolicyRevision: string;
}

/** Records only an audit proposal and never chooses a replacement opportunity. */
export function runShadowProposal(
  input: RunShadowInput,
  store: ShadowEvidenceStore,
): ShadowTrace {
  const { allowedSet: set, proposal } = input;
  const stale =
    input.currentFactSnapshotToken !== set.factSnapshotToken ||
    input.currentAuthorityEpoch !== set.authorityEpoch ||
    input.currentPolicyRevision !== set.policyRevision ||
    input.createdAt >= set.expiresAt;
  const selected = proposal.opportunityId
    ? set.opportunities.find(
        (item) => item.opportunityId === proposal.opportunityId,
      )
    : undefined;
  const explicitNoAction = set.opportunities.find(
    (item) => item.intentType === "no_action",
  );
  const noAction =
    proposal.choice === "no_action" || selected?.intentType === "no_action";
  const admittedOpportunity = noAction ? explicitNoAction : selected;
  const admission = stale
    ? "rejected_stale"
    : noAction
      ? "no_action"
      : selected
        ? "legal"
        : "rejected_outside_set";
  const motivation = boundedMotivation(proposal.motivation);
  const identity = {
    actorId: set.actorId,
    worldId: set.worldId,
    factSnapshotToken: set.factSnapshotToken,
    authorityEpoch: set.authorityEpoch,
    policyRevision: set.policyRevision,
    allowedSetHash: set.allowedSetHash,
    opportunityId:
      admission === "legal" || admission === "no_action"
        ? (admittedOpportunity?.opportunityId ?? null)
        : null,
    proposalAdapterId: proposal.proposalAdapterId,
    attemptId: proposal.attemptId,
    createdAt: input.createdAt,
    path: input.path,
    admission,
  };
  const trace: ShadowTrace = Object.freeze({
    schemaVersion: "s2.shadow-trace.v1",
    shadowTraceId: traceId(identity),
    actorId: set.actorId,
    worldId: set.worldId,
    factSnapshotToken: set.factSnapshotToken,
    authorityEpoch: set.authorityEpoch,
    policyRevision: set.policyRevision,
    allowedSetHash: set.allowedSetHash,
    opportunityId:
      admission === "legal" || admission === "no_action"
        ? (admittedOpportunity?.opportunityId ?? null)
        : null,
    intentType:
      admission === "legal"
        ? selected!.intentType
        : admission === "no_action"
          ? "no_action"
          : null,
    proposalAdapterId: proposal.proposalAdapterId,
    attemptId: proposal.attemptId,
    createdAt: input.createdAt,
    path: input.path,
    admission,
    ...(motivation === undefined ? {} : { motivation }),
    ...(admission !== "legal"
      ? {}
      : {
          proposal: {
            opportunityId: selected!.opportunityId,
            intentType: selected!.intentType,
            parameters: structuredClone(selected!.parameters),
            targetRefs: structuredClone(selected!.targetRefs),
            ...(motivation === undefined ? {} : { motivation }),
          },
        }),
  });
  store.append(trace);
  return trace;
}

export interface FrozenFixtureCommand {
  path: ShadowPath;
  snapshot: TrustedAffordanceSnapshot;
  proposal: SyntheticProposal;
  createdAt: number;
}

/** One bounded evaluation: no retry, successor, provider callback or effect adapter exists. */
export function runFrozenFixtureCommand(
  command: FrozenFixtureCommand,
  store: ShadowEvidenceStore,
): ShadowTrace {
  const set = computeAllowedSet(command.snapshot);
  return runShadowProposal(
    {
      allowedSet: set,
      proposal: command.proposal,
      path: command.path,
      createdAt: command.createdAt,
      currentFactSnapshotToken: command.snapshot.factSnapshotToken,
      currentAuthorityEpoch: command.snapshot.authorityEpoch,
      currentPolicyRevision: set.policyRevision,
    },
    store,
  );
}
