import { describe, expect, test } from "vitest";
import { planDerivedMemoryRemediation } from "../remediation";

describe("planDerivedMemoryRemediation", () => {
  const records = [
    {
      id: 12,
      index0: "self",
      index1: "ontology",
      memory: "因为只能通过聊天交流，所以我没有身体，也没有衣柜。",
      messages: [101, 102],
    },
    {
      id: 3,
      index0: "self",
      index1: "preference",
      memory: "我很喜欢蓝色外套。",
    },
  ];

  test("is deterministic, dry-run, append-only, and scoped", () => {
    const first = planDerivedMemoryRemediation(5, records);
    const second = planDerivedMemoryRemediation(5, [...records].reverse());

    expect(second).toEqual(first);
    expect(first).toMatchObject({
      mode: "dry-run",
      actorId: 5,
      policyVersion: 1,
      preservesOriginalChats: true,
      preservesOriginalMemories: true,
    });
    expect(first.proposals).toHaveLength(1);
    expect(first.proposals[0]).toMatchObject({
      sourceMemoryId: 12,
      action: "append_correction",
      reason: "transport_ontology_leak",
      originalMemory: records[0].memory,
    });
    expect(first.proposals[0].correction).toContain("原记录保留供审计");
  });

  test("covers short-term derivatives and skips explicit disembodied actors", () => {
    const short = planDerivedMemoryRemediation(
      5,
      [{ ...records[0], kind: "day", date: "2026-07-24" }],
      { source: "short-term", effectiveEmbodiment: "embodied" },
    );
    expect(short.proposals[0].naturalKey).toBe("embodiment-v1:5:short-term:12");
    const skipped = planDerivedMemoryRemediation(5, records, {
      effectiveEmbodiment: "disembodied",
    });
    expect(skipped.skippedBecauseDisembodied).toBe(true);
    expect(skipped.proposals).toEqual([]);
  });

  test("uses actor and source id in stable natural keys", () => {
    const actor5 = planDerivedMemoryRemediation(5, records).proposals[0];
    const actor6 = planDerivedMemoryRemediation(6, records).proposals[0];

    expect(actor5.naturalKey).toBe("embodiment-v1:5:long-term:12");
    expect(actor6.proposalId).not.toBe(actor5.proposalId);
  });
});

import { connect } from "@lancedb/lancedb";
import { afterEach, beforeEach } from "vitest";
import {
  CompositeLongTermMemoryDB,
  createMongo,
  LanceMemoryVectorIndex,
  MongoLongTermMemoryDB,
  MongoShortTermMemoryDB,
  type DBService,
  type Mongo,
} from "../../db";
import type { LongTermMemoryEmbeddingEngine } from "../../db/drivers/lance.long_term_memory";
import { DerivedMemoryRemediationService } from "../remediation";

class FixtureEmbedding implements LongTermMemoryEmbeddingEngine {
  failWrites = false;
  async createEmbedding(dim = 8, input: string) {
    if (this.failWrites) throw new Error("injected embedding failure");
    const values = [...new TextEncoder().encode(input)].map(
      (value) => value / 255,
    );
    return [...values, ...Array(dim).fill(0)].slice(0, dim);
  }
}

describe("DerivedMemoryRemediationService isolated apply", () => {
  let mongo: Mongo;
  let lance: Awaited<ReturnType<typeof connect>>;

  beforeEach(async () => {
    mongo = await createMongo("", "test", "memory");
    await mongo.connect();
    lance = await connect("memory://remediation-fixture");
  });
  afterEach(async () => {
    await lance.close();
    await mongo.close();
  });

  test("recovers a Mongo-committed correction after an injected Lance failure", async () => {
    const short = new MongoShortTermMemoryDB(mongo);
    const store = new MongoLongTermMemoryDB(mongo);
    const embedding = new FixtureEmbedding();
    const vector = new LanceMemoryVectorIndex(mongo, lance, embedding);
    const long = new CompositeLongTermMemoryDB(store, vector);
    await Promise.all([short.createIndices(), long.createIndices()]);
    await long.appendLongTermMemory({
      actorId: 5,
      index0: "self",
      index1: "ontology",
      memory: "因为只是聊天，所以没有身体。",
    });
    const config = {
      model: "gemini-embedding-2",
      baseUrl: "https://example.invalid",
      apiKey: "fixture",
    };
    await vector.ensureVectorIndex(
      config,
      await store.listLongTermMemories({}),
    );
    const fixtureDb = {
      mongo,
      shortTermMemoryDB: short,
      longTermMemoryDB: long,
      actorDB: {
        getActor: async (id: number) =>
          id === 5 ? { id: 5, roleId: 1, enabled: true } : null,
      },
    } as unknown as DBService;
    const service = new DerivedMemoryRemediationService(
      fixtureDb,
      async () => "embodied",
    );
    const plan = await service.run({ actorId: 5 });
    if (plan.mode !== "dry-run") throw new Error("expected dry-run");
    const selectedProposalIds = plan.proposals
      .filter((item) => item.source === "long-term")
      .map((item) => item.proposalId);

    embedding.failWrites = true;
    await expect(
      service.run({ actorId: 5, apply: true, selectedProposalIds }),
    ).rejects.toThrow("injected embedding failure");
    expect(
      (await store.listLongTermMemories({ actorId: 5 })).filter(
        (item) => item.remediationNaturalKey,
      ),
    ).toHaveLength(1);

    embedding.failWrites = false;
    await vector.ensureVectorIndex(
      config,
      await store.listLongTermMemories({}),
    );
    await expect(
      service.run({ actorId: 5, apply: true, selectedProposalIds }),
    ).resolves.toMatchObject({ appended: 0, alreadyApplied: 1 });
    expect(
      (await store.listLongTermMemories({ actorId: 5 })).filter(
        (item) => item.remediationNaturalKey,
      ),
    ).toHaveLength(1);
    const indexed = await long.searchLongTermMemories({
      actorId: 5,
      memory: "纠偏",
      limit: 10,
      index0: "system",
      index1: "embodiment_correction",
    });
    expect(indexed.filter((item) => item.remediationNaturalKey)).toHaveLength(
      1,
    );
  });

  test("defaults dry-run, applies both stores once, indexes Lance, and preserves unrelated records", async () => {
    const short = new MongoShortTermMemoryDB(mongo);
    const store = new MongoLongTermMemoryDB(mongo);
    const vector = new LanceMemoryVectorIndex(
      mongo,
      lance,
      new FixtureEmbedding(),
    );
    const long = new CompositeLongTermMemoryDB(store, vector);
    await Promise.all([short.createIndices(), long.createIndices()]);
    await short.appendShortTermMemory({
      actorId: 5,
      kind: "day",
      date: "2026-07-24",
      memory: "我没有身体。",
    });
    await short.appendShortTermMemory({
      actorId: 6,
      kind: "day",
      date: "2026-07-24",
      memory: "无关角色记录",
    });
    await long.appendLongTermMemory({
      actorId: 5,
      index0: "self",
      index1: "ontology",
      memory: "因为只是聊天，所以没有身体。",
    });
    await long.appendLongTermMemory({
      actorId: 6,
      index0: "self",
      index1: "safe",
      memory: "无关角色长期记录",
    });
    await vector.ensureVectorIndex(
      {
        model: "gemini-embedding-2",
        baseUrl: "https://example.invalid",
        apiKey: "fixture",
      },
      await store.listLongTermMemories({}),
    );
    const fixtureDb = {
      mongo,
      shortTermMemoryDB: short,
      longTermMemoryDB: long,
      actorDB: {
        getActor: async (id: number) =>
          id === 5 ? { id: 5, roleId: 1, enabled: true } : null,
      },
    } as unknown as DBService;
    const service = new DerivedMemoryRemediationService(
      fixtureDb,
      async () => "embodied",
    );

    const dryRun = await service.run({ actorId: 5 });
    expect(dryRun.mode).toBe("dry-run");
    expect(await short.listShortTermMemories({ actorId: 5 })).toHaveLength(1);
    expect(await long.listLongTermMemories({ actorId: 5 })).toHaveLength(1);

    const selectedProposalIds =
      dryRun.mode === "dry-run"
        ? dryRun.proposals.map((item) => item.proposalId)
        : [];
    expect(
      await service.run({ actorId: 5, apply: true, selectedProposalIds }),
    ).toMatchObject({ appended: 2, alreadyApplied: 0 });
    expect(
      await service.run({ actorId: 5, apply: true, selectedProposalIds }),
    ).toMatchObject({ appended: 0, alreadyApplied: 2 });
    expect(await short.listShortTermMemories({ actorId: 5 })).toHaveLength(2);
    expect(await long.listLongTermMemories({ actorId: 5 })).toHaveLength(2);
    expect(await short.listShortTermMemories({ actorId: 6 })).toHaveLength(1);
    expect(await long.listLongTermMemories({ actorId: 6 })).toHaveLength(1);
    const indexed = await long.searchLongTermMemories({
      actorId: 5,
      memory: "纠偏",
      limit: 10,
      index0: "system",
      index1: "embodiment_correction",
    });
    expect(indexed.some((item) => item.remediationNaturalKey)).toBe(true);
  });
});

describe("DerivedMemoryRemediationService", () => {
  test("defaults to dry-run and requires explicit reviewed proposal IDs for apply", async () => {
    const { DerivedMemoryRemediationService } = await import("../remediation");
    const fixture = makeFixture();
    const service = new DerivedMemoryRemediationService(
      fixture.db as never,
      async () => "embodied",
    );

    const plan = await service.run({ actorId: 5 });
    expect(plan.mode).toBe("dry-run");
    expect(fixture.appended).toEqual([]);
    await expect(service.run({ actorId: 5, apply: true })).rejects.toThrow(
      "explicitly reviewed",
    );
    await expect(
      service.run({
        actorId: 5,
        apply: true,
        selectedProposalIds: ["unknown"],
      }),
    ).rejects.toThrow("Unknown remediation proposal IDs");
  });

  test("applies only selected short and long proposals and is idempotent", async () => {
    const { DerivedMemoryRemediationService } = await import("../remediation");
    const fixture = makeFixture();
    const service = new DerivedMemoryRemediationService(
      fixture.db as never,
      async () => "embodied",
    );
    const plan = await service.run({ actorId: 5 });
    if (plan.mode !== "dry-run") throw new Error("expected dry-run");
    expect(plan.proposals.map((item) => item.source).sort()).toEqual([
      "long-term",
      "short-term",
    ]);
    const selected = plan.proposals.map((item) => item.proposalId);

    await expect(
      service.run({ actorId: 5, apply: true, selectedProposalIds: selected }),
    ).resolves.toMatchObject({ selected: 2, appended: 2, alreadyApplied: 0 });
    await expect(
      service.run({ actorId: 5, apply: true, selectedProposalIds: selected }),
    ).resolves.toMatchObject({ selected: 2, appended: 0, alreadyApplied: 2 });
    expect(fixture.docs.short).toHaveLength(1);
    expect(fixture.docs.short[0].date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(fixture.docs.short[0].date).not.toContain("embodiment-v1");
    expect(fixture.docs.short[0].remediationNaturalKey).toContain(
      "embodiment-v1",
    );
    expect(fixture.docs.long).toHaveLength(1);
    expect(fixture.unrelated).toEqual({ actorId: 6, marker: "unchanged" });
  });

  test("skips all records for an explicitly disembodied actor", async () => {
    const { DerivedMemoryRemediationService } = await import("../remediation");
    const fixture = makeFixture();
    const service = new DerivedMemoryRemediationService(
      fixture.db as never,
      async () => "disembodied",
    );
    const plan = await service.run({ actorId: 5 });
    expect(plan).toMatchObject({
      mode: "dry-run",
      skippedBecauseDisembodied: true,
      proposals: [],
    });
  });
});

function makeFixture() {
  const docs: { short: any[]; long: any[] } = { short: [], long: [] };
  const appended: string[] = [];
  const sourceShort = [
    {
      id: 18,
      actorId: 5,
      kind: "day",
      date: "2026-07-24",
      memory: "因为只能通过文字聊天，所以没有实体身体。",
    },
  ];
  const sourceLong = [
    {
      id: 8,
      actorId: 5,
      index0: "self",
      index1: "ontology",
      memory: "没有实体衣柜。",
    },
  ];
  const collection = (name: string) => ({
    findOne: async (filter: Record<string, unknown>) =>
      (name === "short_term_memories" ? docs.short : docs.long).find(
        (doc) =>
          doc.actorId === filter.actorId &&
          doc.remediationNaturalKey === filter.remediationNaturalKey,
      ) ?? null,
  });
  const db = {
    actorDB: {
      getActor: async (id: number) =>
        id === 5 ? { id: 5, roleId: 1, enabled: true } : null,
    },
    shortTermMemoryDB: {
      listShortTermMemories: async () => sourceShort,
      appendShortTermMemory: async (entity: any) => {
        appended.push(entity.remediationNaturalKey);
        if (
          !docs.short.some(
            (item) =>
              item.remediationNaturalKey === entity.remediationNaturalKey,
          )
        )
          docs.short.push({ ...entity, id: 100 + docs.short.length });
        return docs.short[0].id;
      },
    },
    longTermMemoryDB: {
      listLongTermMemories: async () => sourceLong,
      getVectorIndexStatus: () => ({ state: "ready" }),
      appendLongTermMemory: async (entity: any) => {
        appended.push(entity.remediationNaturalKey);
        if (
          !docs.long.some(
            (item) =>
              item.remediationNaturalKey === entity.remediationNaturalKey,
          )
        )
          docs.long.push({ ...entity, id: 200 + docs.long.length });
        return docs.long[0].id;
      },
    },
    mongo: { getDb: () => ({ collection }) },
  };
  return {
    db,
    docs,
    appended,
    unrelated: { actorId: 6, marker: "unchanged" },
  };
}
