import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { connect } from "@lancedb/lancedb";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createMongo, DBService } from "../../db";
import type { Mongo } from "../../db";
import type { Server } from "../../server";
import { CharacterCompiler, CharacterService } from "..";

let mongo: Mongo;
let dir: string;
let dbService: DBService;
let service: CharacterService;

beforeEach(async () => {
  mongo = await createMongo("", "test", "memory");
  await mongo.connect();
  dir = await mkdtemp(join(tmpdir(), "ema-char-"));
  dbService = DBService.createSync(
    {
      write: async () => {},
      read: async () => "",
      exists: async () => false,
    } as never,
    mongo,
    await connect(dir),
  );
  await dbService.createIndices();
  service = new CharacterService({ dbService } as Server);
});

afterEach(async () => {
  await dbService.lancedb.close();
  await mongo.close();
  await rm(dir, { recursive: true, force: true });
});

describe("CharacterService", () => {
  test("migrates a legacy role idempotently and survives service recreation", async () => {
    const roleId = await dbService.roleDB.upsertRole({
      name: "Atori",
      prompt: "机器人少女，好奇心旺盛",
    });
    await dbService.actorDB.upsertActor({ id: 1, roleId, enabled: true });

    const first = await service.getEffectiveBlueprint(1);
    const second = await new CharacterService({
      dbService,
    } as Server).getEffectiveBlueprint(1);

    expect(second.revisionId).toBe(first.revisionId);
    expect(second.blueprint.identity.canonicalName).toBe("Atori");
    expect(await dbService.characterDB.listRevisions(1)).toHaveLength(1);
    expect(
      (await dbService.actorDB.getActor(1))?.activeCharacterRevisionId,
    ).toBe(first.revisionId);
  });

  test("publishes a new revision and falls back when active is invalid", async () => {
    const roleId = await dbService.roleDB.upsertRole({
      name: "Atori",
      prompt: "初始设定",
    });
    await dbService.actorDB.upsertActor({ id: 1, roleId, enabled: true });
    const first = await service.getEffectiveBlueprint(1);
    const second = await service.compileAndPublish(
      1,
      { id: roleId, name: "Atori", prompt: "更新后的明确设定" },
      "user",
    );
    await dbService.characterDB.invalidateRevision(1, second.revisionId);

    const effective = await service.getEffectiveBlueprint(1);
    expect(effective.revisionId).toBe(first.revisionId);
    expect(await dbService.characterDB.listRevisions(1)).toHaveLength(2);
  });

  test("keeps unspecified facts unknown and extracts only explicit interest seeds", () => {
    const revision = new CharacterCompiler().compile({
      actorId: 1,
      role: { name: "小雨", prompt: "慢热，喜欢摄影" },
    });
    expect(revision.blueprint.identity.nature).toBe("unknown");
    expect(revision.blueprint.identity.canonicalBackground).toEqual([]);
    expect(
      revision.blueprint.lifeSeed.interests.map((item) => item.topic),
    ).toEqual(["摄影"]);
    expect(revision.blueprint.dialogue.questionRate).toBeLessThan(0.35);
  });

  test("creates a safe minimal identity for a blank role book", () => {
    const revision = new CharacterCompiler().compile({
      actorId: 1,
      role: { name: "新角色", prompt: "" },
    });
    expect(revision.blueprint.identity.selfDefinition).toContain("尚未明确");
    expect(revision.blueprint.identity.canonicalName).toBe("新角色");
  });
});
