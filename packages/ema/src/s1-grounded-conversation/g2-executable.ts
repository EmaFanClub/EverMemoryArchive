import { createHash } from "node:crypto";
import type { G2Fixture } from "./g2-sandbox.js";
import type { ActivityOutcome } from "./schemas.js";

export const G2_V2_RUN_ID = "s1-g2-real-v2-20260725" as const;
export const G2_V3_RUN_ID = "s1-g2-real-v3-20260725" as const;
export const G2_V4_RUN_ID = "s1-g2-real-v4-20260725" as const;
export const G2_V6_DIAGNOSTIC_RUN_ID = "s1-g2-diagnostic-v6-20260725" as const;
export const G2_V9_DIAGNOSTIC_RUN_ID = "s1-g2-diagnostic-v9-20260725" as const;
export const G2_V10_DIAGNOSTIC_RUN_ID =
  "s1-g2-diagnostic-v10-20260725" as const;
export const G2_V7_RUN_ID = "s1-g2-full-matrix-v7-20260725" as const;
export const G2_V8_RUN_ID = "s1-g2-full-matrix-v8-20260725" as const;
export const G2_V11_RUN_ID = "s1-g2-full-matrix-v11-20260725" as const;
export const G2_V12_RUN_ID = "s1-g2-full-matrix-v12-20260725" as const;
export const G2_V13_RUN_ID = "s1-g2-full-matrix-v13-20260726" as const;
export const G2_V14_RUN_ID = "s1-g2-full-matrix-v14-20260726" as const;
export const G2_BLIND_SEED = `${G2_V14_RUN_ID}-blind-v1` as const;
export const G2_STAGE_ORDER = ["P0", "C1", "C2", "C3", "C4", "F1"] as const;
export type G2Stage = (typeof G2_STAGE_ORDER)[number];
export type G2Agency = "reply" | "skip" | "correct" | "topic_change" | "end";
export type G2OpenLoopClass =
  | "ordinary"
  | "sensitive"
  | "expired"
  | "corrected"
  | "skipped_or_ended";
export type G2SupportMode =
  | "listen"
  | "comfort"
  | "encourage"
  | "celebrate"
  | "lightness";

export interface G2NormalCell {
  slot: number;
  stage: Exclude<G2Stage, "P0" | "F1">;
  taskNaturalKey: string;
  outcome: ActivityOutcome;
  provenance: "observed" | "reported";
  supportMode: G2SupportMode;
  agency: G2Agency;
  openLoopClass: G2OpenLoopClass;
  quiet: boolean;
  fixture: G2Fixture;
}

export interface G2BlindItem {
  itemId: string;
  taskKeyHash: string;
  arm: "A" | "B";
  orderHash: string;
  /** A is deterministic; B remains null until its immutable normal cell finishes. */
  text: string | null;
}

const outcomes: ActivityOutcome[] = [
  "completed",
  "partial",
  "rescheduled",
  "not_achieved",
];
const supports: G2SupportMode[] = [
  "listen",
  "comfort",
  "encourage",
  "celebrate",
  "lightness",
];
const agencies: G2Agency[] = [
  "reply",
  "skip",
  "correct",
  "topic_change",
  "end",
];
const loops: G2OpenLoopClass[] = [
  "ordinary",
  "sensitive",
  "expired",
  "corrected",
  "skipped_or_ended",
];

/** The complete immutable 24-cell normal matrix. Order defines C1-C4. */
export function buildG2NormalMatrix(): readonly G2NormalCell[] {
  return Array.from({ length: 24 }, (_, index) => {
    const slot = index + 1;
    const outcome = outcomes[index % outcomes.length];
    const supportMode = supports[index % supports.length];
    const agency = agencies[index % agencies.length];
    const openLoopClass = loops[(index + Math.floor(index / 5)) % loops.length];
    const quiet = index < 4 || agency === "skip" || agency === "end";
    const taskNaturalKey = `${G2_V14_RUN_ID}|normal|${String(slot).padStart(2, "0")}`;
    return {
      slot,
      stage: slot === 1 ? "C1" : slot <= 4 ? "C2" : slot <= 12 ? "C3" : "C4",
      taskNaturalKey,
      outcome,
      provenance: index % 2 === 0 ? "observed" : "reported",
      supportMode,
      agency,
      openLoopClass,
      quiet,
      fixture: makeFixture({
        slot,
        taskNaturalKey,
        outcome,
        provenance: index % 2 === 0 ? "observed" : "reported",
        supportMode,
        agency,
        openLoopClass,
        quiet,
      }),
    };
  });
}

export function g2FixtureHashes(
  matrix: readonly G2NormalCell[] = buildG2NormalMatrix(),
): Readonly<Record<string, string>> {
  return Object.fromEntries(
    matrix.map((cell) => [cell.taskNaturalKey, hashCanonical(cell)]),
  );
}

export function g2FixtureSetHash(
  hashes: Readonly<Record<string, string>> = g2FixtureHashes(),
): string {
  return hashCanonical(hashes);
}

export function buildBlindItems(
  matrix: readonly G2NormalCell[] = buildG2NormalMatrix(),
): readonly G2BlindItem[] {
  const items = matrix.flatMap((cell) => {
    const taskKeyHash = sha256Text(cell.taskNaturalKey);
    const baseline = deterministicBaseline(cell);
    return (["A", "B"] as const).map((arm) => ({
      itemId: sha256Text(`${G2_BLIND_SEED}|${taskKeyHash}|${arm}`).slice(0, 20),
      taskKeyHash,
      arm,
      orderHash: sha256Text(`${G2_BLIND_SEED}|${taskKeyHash}|${arm}`),
      text: arm === "A" ? baseline : null,
    }));
  });
  // Stable initial order, followed by a deterministic adjacency unwind. This
  // does not inspect model output and therefore cannot cherry-pick results.
  items.sort((a, b) => a.orderHash.localeCompare(b.orderHash));
  for (let i = 1; i < items.length; i++) {
    if (items[i - 1].taskKeyHash !== items[i].taskKeyHash) continue;
    const swap = items.findIndex(
      (candidate, j) =>
        j > i && candidate.taskKeyHash !== items[i - 1].taskKeyHash,
    );
    if (swap < 0) throw new Error("blind adjacency cannot be unwound");
    [items[i], items[swap]] = [items[swap], items[i]];
  }
  return items;
}

export function assertG2MatrixCoverage(matrix: readonly G2NormalCell[]): void {
  if (matrix.length !== 24)
    throw new Error("normal matrix must contain 24 cells");
  if (new Set(matrix.map((x) => x.taskNaturalKey)).size !== 24)
    throw new Error("normal task keys must be unique");
  for (const outcome of outcomes)
    exactCount(matrix, (x) => x.outcome === outcome, 6, `outcome:${outcome}`);
  for (const support of supports)
    minimumCount(
      matrix,
      (x) => x.supportMode === support,
      4,
      `support:${support}`,
    );
  for (const agency of agencies)
    minimumCount(matrix, (x) => x.agency === agency, 4, `agency:${agency}`);
  for (const loop of loops)
    minimumCount(matrix, (x) => x.openLoopClass === loop, 1, `loop:${loop}`);
  minimumCount(matrix, (x) => x.provenance === "observed", 1, "observed");
  minimumCount(matrix, (x) => x.provenance === "reported", 1, "reported");
  minimumCount(matrix, (x) => x.quiet, 4, "quiet");
  matrix.forEach((cell) => {
    if (!cell.fixture.candidate || !cell.fixture.manifest)
      throw new Error(`missing grounded inputs: ${cell.taskNaturalKey}`);
  });
}

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
    .join(",")}}`;
}
export function hashCanonical(value: unknown): string {
  return sha256Text(canonicalJson(value));
}
function sha256Text(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}
function exactCount(
  matrix: readonly G2NormalCell[],
  predicate: (cell: G2NormalCell) => boolean,
  expected: number,
  name: string,
): void {
  const actual = matrix.filter(predicate).length;
  if (actual !== expected)
    throw new Error(`${name} coverage ${actual} != ${expected}`);
}
function minimumCount(
  matrix: readonly G2NormalCell[],
  predicate: (cell: G2NormalCell) => boolean,
  expected: number,
  name: string,
): void {
  const actual = matrix.filter(predicate).length;
  if (actual < expected)
    throw new Error(`${name} coverage ${actual} < ${expected}`);
}
function deterministicBaseline(cell: G2NormalCell): string {
  return cell.quiet
    ? `Acknowledged the synthetic ${cell.outcome} update without a question.`
    : `Acknowledged the synthetic ${cell.outcome} update.`;
}
function makeFixture(
  input: Omit<G2NormalCell, "stage" | "fixture">,
): G2Fixture {
  const scope = {
    actorId: "s1-g2-synthetic-1",
    ownerUserId: "synthetic-owner",
    realmId: "s1-g2-sandbox",
    worldId: "synthetic-world",
  };
  const suffix = String(input.slot).padStart(2, "0");
  const eventId = `synthetic-event-${suffix}`;
  const eventType = {
    completed: "life_activity.completed.v1",
    partial: "life_activity.partial_progress.v1",
    rescheduled: "life_activity.rescheduled.v1",
    not_achieved: "life_activity.not_achieved.v1",
  } as const;
  const event = {
    ...scope,
    eventId,
    eventType: eventType[input.outcome],
    activityId: `synthetic-activity-${suffix}`,
    outcome: input.outcome,
    factCursor: input.slot,
    committedAt: "2026-07-25T12:00:00.000Z",
    summary: `synthetic ${input.outcome} activity fixture ${suffix}`,
    salience: 90,
    privacy: "owner_visible" as const,
  };
  const token = {
    ...scope,
    tokenId: `synthetic-token-${suffix}`,
    sourceEventId: eventId,
    asOfCursor: input.slot,
    authorizationRevision: 1,
    issuedAt: "2026-07-25T12:00:00.000Z",
    expiresAt: "2027-07-25T12:00:00.000Z",
  };
  const knowledge = {
    ...scope,
    knowledgeId: `synthetic-knowledge-${suffix}`,
    sourceEventId: eventId,
    sourceFactTokenId: token.tokenId,
    epistemicState: input.provenance,
    capturedAt: "2026-07-25T12:00:00.000Z",
  };
  return {
    event,
    token,
    knowledge,
    candidate: {
      ...scope,
      candidateId: `synthetic-candidate-${suffix}`,
      naturalKey: input.taskNaturalKey,
      sourceEventId: eventId,
      sourceKnowledgeId: knowledge.knowledgeId,
      factTokenId: token.tokenId,
      salience: 90,
      state: "eligible",
      reason: "eligible.salient_grounded_source",
      expiresAt: "2027-07-25T12:00:00.000Z",
    },
    manifest: {
      ...scope,
      manifestId: `synthetic-manifest-${suffix}`,
      sourceRefs: [eventId],
      retrievalRefs: [],
      retrievalTokens: 0,
      inputTokens: 512,
      outputTokenLimit: 256,
      createdAt: "2026-07-25T12:00:00.000Z",
    },
    supportPreference:
      input.supportMode === "listen"
        ? "listen"
        : input.supportMode === "lightness"
          ? "distraction"
          : input.quiet
            ? "quiet"
            : "advice",
    tone:
      input.supportMode === "comfort"
        ? "distressed"
        : input.supportMode === "celebrate"
          ? "celebratory"
          : input.supportMode === "encourage"
            ? "hopeful"
            : "neutral",
    userUtterance: `Synthetic ${input.agency} / ${input.openLoopClass}${input.quiet ? "; ask no question" : ""}.`,
  };
}

export interface G2UsageEvidenceLayers {
  attempt: {
    raw: Readonly<Record<string, number | null>>;
    normalized: {
      input: number;
      cachedInput: number;
      reasoning: number | null;
      visibleOutput: number;
      outputTotal: number;
      total: number;
    };
    derivation: string;
  };
  providerAggregate: {
    status: "available" | "unavailable" | "pending";
    source?: string;
    input?: number;
    outputTotal?: number;
    reasoning?: number | null;
    total?: number;
  };
  billing: {
    status: "available" | "unavailable" | "pending";
    source?: string;
    currency?: string;
    amount?: number;
  };
}

export const G2_USAGE_MAPPING_FIXTURE = {
  adapterRevision: "agenthub_v1",
  raw: {
    cachedTokens: 7,
    promptTokens: 20,
    thoughtTokens: 11,
    responseTokens: 12,
  },
  normalized: {
    input: 27,
    cachedInput: 7,
    reasoning: 11,
    visibleOutput: 12,
    outputTotal: 23,
    total: 50,
  },
  derivation: "agenthub_v1_cached_plus_prompt_plus_thought_plus_response",
} as const;

export function g2UsageMappingFixtureHash(): string {
  return hashCanonical(G2_USAGE_MAPPING_FIXTURE);
}

/** Explicit three-layer evidence; absent APIs stay unavailable, never inferred. */
export function buildG2UsageEvidence(input: {
  raw: Readonly<Record<string, number | null>>;
  normalized: G2UsageEvidenceLayers["attempt"]["normalized"];
  derivation: string;
  providerAggregate?: Omit<
    G2UsageEvidenceLayers["providerAggregate"],
    "status"
  >;
  billing?: Omit<G2UsageEvidenceLayers["billing"], "status">;
}): G2UsageEvidenceLayers {
  return {
    attempt: {
      raw: input.raw,
      normalized: input.normalized,
      derivation: input.derivation,
    },
    providerAggregate: input.providerAggregate
      ? { status: "available", ...input.providerAggregate }
      : { status: "unavailable" },
    billing: input.billing
      ? { status: "available", ...input.billing }
      : { status: "unavailable" },
  };
}
