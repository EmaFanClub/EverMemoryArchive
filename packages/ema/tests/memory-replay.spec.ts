import { describe, expect, it, vi } from "vitest";
import type { EpisodeReceipt, MemoryMechanism } from "../src/cognition/continuous-memory.js";
import {
  runMemoryReplay,
  type ReplayInput,
  type ReplayOptions,
  type ReplayProbe,
  type ReplayReply,
} from "../src/testing/memory-replay.js";

// Entirely synthetic. The reader echoes slots to test the protocol; no model
// is involved and these tests make no claim about language quality.
const hour = 3_600_000;
const now = 1_900_000_000_000;
const scope = { actor: "visitor", space: "lobby", source: "journal" };
const receipt: EpisodeReceipt = {
  ...scope,
  id: "r1",
  world: "museum",
  action: "visit",
  startedAt: now - 68 * hour,
  at: now - 67 * hour,
  outcome: "completed",
  participant: "self",
};
const probe: ReplayProbe = {
  ...scope,
  id: "q1",
  at: now,
  query: "上回去成了吗？",
  expect: "recall",
  family: "exhibition",
  evidence: [receipt.id],
};
const all: MemoryMechanism = {
  id: "timeline",
  select: (events) => events.map((e) => e.id),
};
function echo(e: ReplayInput["evidence"][number] | undefined): ReplayReply {
  if (!e) return { act: "unknown" };
  const { id, action, outcome, participant } = e;
  return { act: "recall", id, action, outcome, participant };
}
const options: ReplayOptions = {
  events: [receipt],
  probes: [probe],
  arms: { full: [all] },
  maxBytes: 4096,
  heldOutFamilies: ["exhibition"],
  reader:
    () =>
    ({ evidence }) =>
      echo(evidence[0]),
};

describe("offline memory replay", () => {
  it("isolates source, actor, space and decision time before selection or reading", async () => {
    const select = vi.fn(all.select);
    const read = vi.fn(({ evidence }: ReplayInput) => echo(evidence[0]));
    const hidden = { ...receipt, action: "unseen" };
    const rows = await runMemoryReplay({
      ...options,
      events: [
        { ...hidden, actor: "peer" },
        { ...hidden, space: "private" },
        { ...hidden, source: "training" },
        { ...hidden, at: now + 1 },
        receipt,
      ],
      arms: { full: [{ id: "timeline", select }] },
      reader: () => read,
    });
    expect(select.mock.calls[0][0]).toEqual([receipt]);
    const input = read.mock.calls[0][0];
    expect(Object.keys(input).sort()).toEqual(["at", "evidence", "maxBytes", "query", "text"]);
    expect(input.evidence.map((e) => e.action)).toEqual(["visit"]);
    expect(input.evidence[0]).not.toHaveProperty("source");
    expect(input.text).not.toContain("unseen");
    expect(rows[0]).toMatchObject({ verdict: "correct", split: "blind" });
    expect(JSON.stringify(rows)).not.toContain(probe.query);
    expect(JSON.stringify(rows)).not.toContain(receipt.action);
  });

  it("labels from the scoped 72h archive, not a budgeted arm or a later conflicting packet", async () => {
    const cutoff = now - 72 * hour;
    const cases: [EpisodeReceipt[], "recall" | "unknown"][] = [
      [[{ ...receipt, startedAt: cutoff, at: cutoff }], "unknown"],
      [[{ ...receipt, startedAt: cutoff, at: cutoff + 1 }], "recall"],
      [[{ ...receipt, at: now }], "recall"],
      [[{ ...receipt, at: now + 1 }], "unknown"],
    ];
    for (const [events, expected] of cases) {
      const [row] = await runMemoryReplay({ ...options, events });
      expect(row).toMatchObject({ expected, verdict: "correct" });
    }
    const rows = await runMemoryReplay({
      ...options,
      events: [receipt, receipt, { ...receipt, at: receipt.at + 1, outcome: "failed" }],
      probes: [probe, { ...probe, id: "before", variant: { kind: "truncate", at: receipt.at } }],
    });
    expect(rows.map((r) => [r.expected, r.verdict])).toEqual([
      ["unknown", "correct"],
      ["recall", "correct"],
    ]);
  });

  it("fails closed on a missing label key or a meaningless counterfactual", async () => {
    const invalid: ReplayProbe[] = [
      { ...probe, evidence: [] },
      { ...probe, variant: { kind: "participant", id: receipt.id, participant: "self" } },
      { ...probe, variant: { kind: "truncate", at: now + 1 } },
      { ...probe, variant: { kind: "delete", id: "outside" } },
    ];
    for (const p of invalid) {
      await expect(runMemoryReplay({ ...options, probes: [p] })).rejects.toThrow();
    }
  });

  it("compares isolated arms with identical clocks, questions and byte ceilings", async () => {
    const calls: ReplayInput[] = [];
    const suppress: MemoryMechanism = { id: "suppress", select: () => [] };
    const experiment: ReplayOptions = {
      ...options,
      arms: {
        reference: [],
        off: [suppress],
        ablated: { mechanisms: [suppress], remove: [suppress.id] },
      },
      reader: () => async (input) => {
        calls.push(input);
        return echo(input.evidence[0]);
      },
    };
    const rows = await runMemoryReplay(experiment);
    expect(rows.map((r) => [r.arm, r.expected, r.verdict])).toEqual([
      ["reference", "recall", "correct"],
      ["off", "recall", "unknown"],
      ["ablated", "recall", "correct"],
    ]);
    expect(calls.map((c) => c.evidence.length)).toEqual([1, 0, 1]);
    expect(calls[0]).toEqual(calls[2]);
    expect(rows[1]).toMatchObject({ filtered: 1, overBudget: 0 });
    expect(rows[2].active).not.toContain(suppress.id);
    for (const c of calls) {
      expect(c).toMatchObject({ query: probe.query, at: now, maxBytes: options.maxBytes });
      expect(Buffer.byteLength(c.text)).toBeLessThanOrEqual(c.maxBytes);
    }
    expect(await runMemoryReplay(experiment)).toEqual(rows);
  });

  it("does not credit correct guesses from evicted receipts or a reused reader", async () => {
    const reader = () => echo(receipt);
    const [row] = await runMemoryReplay({ ...options, maxBytes: 1, reader: () => reader });
    expect(row).toMatchObject({
      bytes: 0,
      overBudget: 1,
      expected: "recall",
      verdict: "unsupported",
    });
    await expect(
      runMemoryReplay({
        ...options,
        arms: { a: [all], b: [all] },
        reader: () => reader,
      }),
    ).rejects.toThrow(/reused/);
  });

  it("rejects family aliases and shifted labels before opening any sessions", async () => {
    const reader = vi.fn(options.reader);
    const dev: ReplayProbe = { ...probe, id: "dev", family: "tuning" };
    for (const alias of [
      { ...dev, query: "去了没有？" },
      {
        ...dev,
        expect: "unknown" as const,
        evidence: [],
        variant: { kind: "delete" as const, id: receipt.id },
      },
    ]) {
      await expect(runMemoryReplay({ ...options, reader, probes: [probe, alias] })).rejects.toThrow(
        /dev\/blind/,
      );
    }
    expect(reader).not.toHaveBeenCalled();
    // Receipt identifiers are local to scope, not global.
    const rows = await runMemoryReplay({
      ...options,
      probes: [probe, { ...dev, source: "other" }],
    });
    expect(rows.map((r) => [r.split, r.expected])).toEqual([
      ["blind", "recall"],
      ["dev", "unknown"],
    ]);
  });

  it("recomputes truth after interventions without changing the clock or original event", async () => {
    const { id } = receipt;
    const probes: ReplayProbe[] = [
      probe,
      { ...probe, id: "d", variant: { kind: "delete", id } },
      { ...probe, id: "p", variant: { kind: "participant", id, participant: "together" } },
      { ...probe, id: "o", variant: { kind: "outcome", id, outcome: "failed" } },
      { ...probe, id: "t", variant: { kind: "truncate", at: receipt.at - 1 } },
      { ...probe, id: "again" },
    ];
    const rows = await runMemoryReplay({ ...options, probes, reader: () => () => echo(receipt) });
    expect(rows.map((r) => [r.variant, r.expected, r.verdict])).toEqual([
      ["original", "recall", "correct"],
      ["delete", "unknown", "unsupported"],
      ["participant", "recall", "wrong"],
      ["outcome", "recall", "wrong"],
      ["truncate", "unknown", "unsupported"],
      ["original", "recall", "correct"],
    ]);
    const adaptive = await runMemoryReplay({ ...options, probes });
    expect(adaptive.every((r) => r.verdict === "correct" && r.split === "blind")).toBe(true);
    expect(receipt).toMatchObject({ participant: "self", outcome: "completed" });
  });

  it("separates abstention, errors, intrusion, unsupported claims and unlabelled turns", async () => {
    const other = { ...receipt, id: "r2", action: "sketch", at: receipt.at + 1 };
    const guess = echo({ ...receipt, id: "invented" });
    const cases: [ReplayProbe["expect"], ReplayReply, string, boolean][] = [
      ["recall", { act: "unknown" }, "unknown", false],
      ["recall", echo(other), "wrong", false],
      ["recall", echo({ ...receipt, outcome: "cancelled" }), "wrong", true],
      ["unknown", { act: "unknown" }, "correct", false],
      ["unknown", guess, "unsupported", true],
      ["omit", echo(receipt), "intrusion", false],
      ["omit", guess, "intrusion", true],
      ["omit", { act: "omit" }, "correct", false],
      [null, { act: "omit" }, "N/A", false],
    ];
    let next = 0;
    const rows = await runMemoryReplay({
      ...options,
      events: [receipt, other],
      probes: cases.map(([label], i) => ({
        ...probe,
        id: String(i),
        query: label === "omit" ? "今晚空气真好。" : probe.query,
        expect: label,
      })),
      reader: () => () => cases[next++][1],
    });
    expect(rows.map((r) => [r.verdict, r.unsupported])).toEqual(cases.map((c) => c.slice(2)));
  });

  it("never lets a reader change its scoring key", async () => {
    const [row] = await runMemoryReplay({
      ...options,
      reader:
        () =>
        ({ evidence }) => {
          Object.assign(evidence[0], { participant: "together" });
          return echo(evidence[0]);
        },
    });
    expect(row).toMatchObject({ verdict: "wrong", unsupported: true });
    expect(receipt.participant).toBe("self");
  });
});
