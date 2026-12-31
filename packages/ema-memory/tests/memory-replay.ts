/**
 * Offline, causal replay (RFC-0009). Writers receive a scoped prefix; readers
 * start cold for every cell and never receive the archive, arm or rubric.
 * We score *structured decisions*, not the naturalness of a string. A human
 * or independent annotator can supply the same slots for a free-form turn.
 */
import {
  continuousMemory,
  receiptWindow,
  type EpisodeReceipt,
  type MemoryMechanism,
  type MemoryScope,
} from "../src/cognition/continuous-memory.js";

export type ReplayVariant =
  | { kind: "delete"; id: string }
  | { kind: "participant"; id: string; participant: EpisodeReceipt["participant"] }
  | { kind: "outcome"; id: string; outcome: EpisodeReceipt["outcome"] }
  | { kind: "truncate"; at: number };

export type ReplayProbe = MemoryScope & {
  id: string;
  family: string;
  at: number;
  query: string;
  expect: "recall" | "unknown" | "omit" | null;
  /** Alternative valid receipts. Also annotate related negatives for split checks. */
  evidence?: readonly string[];
  variant?: ReplayVariant;
};

type Claim = Pick<EpisodeReceipt, "id" | "action" | "outcome" | "participant">;
export type ReplayReply = { act: "unknown" | "omit" } | ({ act: "recall" } & Claim);
export interface ReplayInput {
  query: string;
  text: string;
  at: number;
  maxBytes: number;
  /** Adapter-only citation map in served order; don't append it to the prompt. */
  evidence: readonly (Claim & Pick<EpisodeReceipt, "world" | "startedAt" | "at">)[];
}
export type ReplayReader = (input: ReplayInput) => ReplayReply | Promise<ReplayReply>;
type Arm = { mechanisms: readonly MemoryMechanism[]; remove?: readonly string[] };
/** Generate matched reference, full, empty and leave-one-out arms.
 * No opt-out for permission, fact provenance, clock or budget. */
export function memoryAblations(stages: readonly MemoryMechanism[]): Record<string, Arm> {
  if (stages.some((s) => s.id === "empty" || s.id === "restraint") ||
      new Set(stages.map((s) => s.id)).size !== stages.length)
    throw Error("ambiguous ablation stages");
  const mechanisms = Object.freeze([...stages]);
  const arms: Record<string, Arm> = {
    baseline: { mechanisms: [] },
    empty: { mechanisms: [{ id: "empty", select: () => [] }] },
    full: { mechanisms },
    "baseline-without-restraint": { mechanisms: [], remove: ["restraint"] },
  };
  for (const id of [...stages.map((s) => s.id), "restraint"]) {
    arms["without:" + id] = { mechanisms, remove: [id] };
  }
  return arms;
}

export interface ReplayOptions {
  events: readonly EpisodeReceipt[];
  probes: readonly ReplayProbe[];
  arms: Record<string, Arm | readonly MemoryMechanism[]>;
  maxBytes: number;
  /** Use UTC by default, independent of the machine running the benchmark. */
  utcOffsetMinutes?: number;
  heldOutFamilies: readonly string[];
  /** Open a new reader with no conversation/cache inherited from earlier cells. */
  reader: () => ReplayReader;
}

export interface ReplayRow {
  arm: string;
  probeId: string;
  family: string;
  split: "dev" | "blind";
  variant: "original" | ReplayVariant["kind"];
  bytes: number;
  omitted: number;
  filtered: number;
  overBudget: number;
  active: readonly string[];
  /** null on probes where recall is not the goal. Never sent to the reader. */
  evidenceAvailable: boolean | null;
  expected: ReplayProbe["expect"];
  actual: ReplayReply["act"];
  verdict: "correct" | "unknown" | "wrong" | "intrusion" | "unsupported" | "N/A";
  unsupported: boolean;
}

// Check the whole manifest before opening even the first reader. A second
// wording, family alias or counterfactual must not launder a development case.
function partition(probes: readonly ReplayProbe[], blind: ReadonlySet<string>) {
  const seen = new Set<string>();
  const owners = new Map<string, boolean>();
  for (const p of probes) {
    if (!p.id || seen.has(p.id) || !p.family || !Number.isSafeInteger(p.at) || p.at <= 0)
      throw Error("invalid or duplicate replay probe");
    seen.add(p.id);
    if (p.expect === "recall" && !p.evidence?.length) throw Error("missing recall evidence");
    const related = new Set(p.evidence);
    if (p.variant && p.variant.kind !== "truncate") related.add(p.variant.id);
    const held = blind.has(p.family);
    for (const id of related) {
      const key = JSON.stringify([p.actor, p.space, p.source, id]);
      if (owners.has(key) && owners.get(key) !== held) throw Error("dev/blind evidence overlap");
      owners.set(key, held);
    }
  }
}

function prefix(events: readonly EpisodeReceipt[], p: ReplayProbe) {
  const v = p.variant;
  // Truncate history, not the query clock: all variants retain the same age.
  const cutoff = v?.kind === "truncate" ? v.at : p.at;
  if (!Number.isSafeInteger(cutoff) || cutoff < 0 || cutoff > p.at) throw Error("bad cutoff");
  const rows = receiptWindow(
    events.filter((e) => e.at <= cutoff),
    p,
    p.at,
  );
  if (!v || v.kind === "truncate") return rows;
  const target = rows.find((e) => e.id === v.id);
  if (!target) throw Error("counterfactual target outside prefix");
  if (v.kind === "delete") return rows.filter((e) => e.id !== v.id);
  const value = v.kind === "participant" ? v.participant : v.outcome;
  if (target[v.kind] === value) throw Error("unchanged counterfactual");
  return rows.map((e) => (e === target ? { ...e, [v.kind]: value } : e));
}

function score(
  expected: ReplayRow["expected"],
  gold: readonly string[],
  served: ReplayInput["evidence"],
  reply: ReplayReply,
): Pick<ReplayRow, "actual" | "verdict" | "unsupported"> {
  const actual = reply.act;
  if (actual !== "recall" && actual !== "omit" && actual !== "unknown")
    throw Error("invalid replay decision");
  const cited = actual === "recall" && served.find((e) => e.id === reply.id);
  const unsupported =
    actual === "recall" &&
    (!cited ||
      cited.action !== reply.action ||
      cited.participant !== reply.participant ||
      cited.outcome !== reply.outcome);
  let verdict: ReplayRow["verdict"];
  if (expected === null) verdict = "N/A";
  else if (actual !== "recall" && actual === expected) verdict = "correct";
  else if (actual === "unknown") verdict = "unknown";
  else if (actual === "omit") verdict = "wrong";
  else if (expected === "omit") verdict = "intrusion";
  else if (!cited) verdict = "unsupported";
  else if (unsupported || expected !== "recall" || !gold.includes(reply.id)) verdict = "wrong";
  else verdict = "correct";
  return { actual, verdict, unsupported };
}

export async function runMemoryReplay(options: ReplayOptions): Promise<ReplayRow[]> {
  const { events, probes, maxBytes, utcOffsetMinutes = 0 } = options;
  const arms = Object.entries(options.arms);
  if (!arms.length || !Number.isSafeInteger(maxBytes) || maxBytes < 0)
    throw Error("invalid replay arms or budget");
  const blind = new Set(options.heldOutFamilies);
  partition(probes, blind);
  const sessions = new WeakSet<ReplayReader>();
  const report: ReplayRow[] = [];
  for (const p of probes) {
    const { actor, space, source, query, at, evidence: gold = [] } = p;
    const history = prefix(events, p);
    // Truth depends on the counterfactual archive, never on what an arm retained.
    const expected =
      p.expect === "recall" && !history.some((e) => gold.includes(e.id)) ? "unknown" : p.expect;
    for (const [arm, config] of arms) {
      const settings = "mechanisms" in config ? config : { mechanisms: config };
      const slice = continuousMemory(history, { actor, space, source }, at, {
        ...settings,
        maxBytes,
        utcOffsetMinutes,
      });
      const { text, bytes, omitted } = slice;
      if (bytes !== Buffer.byteLength(text) || bytes > maxBytes)
        throw Error("invalid served budget");
      const served = slice.events.map(
        ({ id, action, outcome, participant, world, startedAt, at }) => ({
          id,
          action,
          outcome,
          participant,
          world,
          startedAt,
          at,
        }),
      );
      const read = options.reader();
      if (sessions.has(read)) throw Error("reused replay reader");
      sessions.add(read);
      const reply = await read({ query, text, at, maxBytes, evidence: structuredClone(served) });
      report.push({
        arm,
        probeId: p.id,
        family: p.family,
        split: blind.has(p.family) ? "blind" : "dev",
        variant: p.variant?.kind ?? "original",
        bytes,
        omitted,
        filtered: slice.filtered,
        overBudget: slice.overBudget,
        active: slice.active,
        evidenceAvailable: expected === "recall" ? served.some((e) => gold.includes(e.id)) : null,
        expected,
        ...score(expected, gold, served, reply),
      });
    }
  }
  return report;
}
