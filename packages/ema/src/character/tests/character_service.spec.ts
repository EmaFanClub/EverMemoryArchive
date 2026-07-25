import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { connect } from "@lancedb/lancedb";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createMongo, DBService } from "../../db";
import type { Mongo } from "../../db";
import type { Server } from "../../server";
import { CharacterCompiler, CharacterService, detectExplicitDisembodiment } from "..";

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

describe("embodiment compatibility", () => {
  test("does not misclassify corrective negations as disembodied", () => {
    expect(detectExplicitDisembodiment("我不是没有身体，而是有真实身体。")).toBe(false);
    expect(detectExplicitDisembodiment("我不是纯数字生命，我有身体。")).toBe(false);
    expect(detectExplicitDisembodiment("I am not disembodied; I have a body.")).toBe(false);
    expect(detectExplicitDisembodiment("I am not without a body.")).toBe(false);
    expect(detectExplicitDisembodiment("我是纯数字意识。")).toBe(true);
    expect(
      detectExplicitDisembodiment("我不是没有身体，但我是纯数字意识。"),
    ).toBe(true);
    expect(
      detectExplicitDisembodiment("我并非无形；准确说，我没有肉身。"),
    ).toBe(true);
    expect(
      detectExplicitDisembodiment(
        "I am not disembodied, but I am a bodiless digital consciousness.",
      ),
    ).toBe(true);
    expect(
      detectExplicitDisembodiment("I am not without a body; I am disembodied."),
    ).toBe(true);
  });

  test("compiles embodied defaults without claiming a real-world human", () => {
    const revision = new CharacterCompiler().compile({
      actorId: 7,
      role: { name: "Atori", prompt: "喜欢摄影" },
    });

    expect(revision.schemaVersion).toBe(2);
    expect(revision.blueprint.embodiment).toMatchObject({
      mode: "embodied",
      worldScope: "life_world",
      realWorldHumanClaim: "not_claimed",
      unobservedDetailPolicy: "unknown_not_absent",
    });
    expect(revision.blueprint.affordances?.sensoryAccess).toContain(
      "delivered_media",
    );
  });

  test("preserves an explicitly disembodied role instead of applying the embodied default", () => {
    const revision = new CharacterCompiler().compile({
      actorId: 8,
      role: { name: "星尘", prompt: "我是明确设定为非具身的纯数字意识。" },
    });

    expect(revision.blueprint.embodiment?.mode).toBe("disembodied");
    const prompt = service.formatIdentityPrompt(revision);
    expect(prompt).toContain("明确设定为非具身");
    expect(prompt).toContain("不得用项目具身默认");
    expect(prompt).not.toContain("你是自己生活世界中的具身主体");
  });

  test("infers explicit disembodiment for a legacy blueprint without rewriting it", async () => {
    const roleId = await dbService.roleDB.upsertRole({
      name: "Legacy Spirit",
      prompt: "旧角色",
    });
    await dbService.actorDB.upsertActor({
      id: 10,
      roleId,
      enabled: true,
      activeCharacterRevisionId: "legacy-spirit-v1",
    });
    const compiled = new CharacterCompiler().compile({
      actorId: 10,
      role: { id: roleId, name: "Legacy Spirit", prompt: "旧角色" },
    });
    const legacy = {
      ...compiled,
      revisionId: "legacy-spirit-v1",
      schemaVersion: 1,
      blueprint: {
        ...compiled.blueprint,
        identity: {
          ...compiled.blueprint.identity,
          nature: "pure digital consciousness",
          selfDefinition: "I am a disembodied consciousness.",
        },
      },
    };
    delete legacy.blueprint.embodiment;
    delete legacy.blueprint.affordances;
    await dbService.characterDB.createRevision(legacy);

    const effective = await service.getEffectiveBlueprint(10);

    expect(effective.blueprint.embodiment?.mode).toBe("disembodied");
    expect(
      (await dbService.characterDB.getRevision(10, "legacy-spirit-v1"))
        ?.blueprint.embodiment,
    ).toBeUndefined();
  });

  test("normalizes a legacy blueprint in memory without rewriting storage", async () => {
    const roleId = await dbService.roleDB.upsertRole({
      name: "Legacy",
      prompt: "旧角色",
    });
    await dbService.actorDB.upsertActor({
      id: 9,
      roleId,
      enabled: true,
      activeCharacterRevisionId: "legacy-v1",
    });
    const compiled = new CharacterCompiler().compile({
      actorId: 9,
      role: { id: roleId, name: "Legacy", prompt: "旧角色" },
    });
    const legacy = {
      ...compiled,
      revisionId: "legacy-v1",
      schemaVersion: 1,
      blueprint: { ...compiled.blueprint },
    };
    delete legacy.blueprint.embodiment;
    delete legacy.blueprint.affordances;
    await dbService.characterDB.createRevision(legacy);

    const effective = await service.getEffectiveBlueprint(9);

    expect(effective.blueprint.embodiment?.mode).toBe("embodied");
    expect(effective.blueprint.affordances?.remotePhysicalCopresence).toBe(
      "unavailable",
    );
    expect(
      (await dbService.characterDB.getRevision(9, "legacy-v1"))?.blueprint
        .embodiment,
    ).toBeUndefined();
    expect(service.formatIdentityPrompt(effective)).toContain(
      "未提供、未检索到或未观测到的信息保持未知",
    );
  });

  test("preserves explicit disembodiment in new and final prompts", () => {
    const revision = new CharacterCompiler().compile({
      actorId: 10,
      role: { name: "云", prompt: "我是纯数字意识，明确没有实体身体。" },
    });
    expect(revision.blueprint.embodiment?.mode).toBe("disembodied");
    const prompt = service.formatIdentityPrompt(revision);
    expect(prompt).toContain("具身状态：明确设定为非具身");
    expect(prompt).toContain("不得用项目具身默认");
    expect(prompt).not.toContain("你是自己生活世界中的具身主体");
  });

  test("infers explicit disembodiment from legacy identity fields", async () => {
    const roleId = await dbService.roleDB.upsertRole({
      name: "Legacy Cloud",
      prompt: "旧角色",
    });
    await dbService.actorDB.upsertActor({
      id: 11,
      roleId,
      enabled: true,
      activeCharacterRevisionId: "legacy-cloud",
    });
    const legacy = new CharacterCompiler().compile({
      actorId: 11,
      role: { id: roleId, name: "Legacy Cloud", prompt: "旧角色" },
    });
    legacy.revisionId = "legacy-cloud";
    legacy.schemaVersion = 1;
    legacy.blueprint.identity.nature = "disembodied digital consciousness";
    legacy.blueprint.identity.selfDefinition =
      "I am a bodiless digital consciousness.";
    delete legacy.blueprint.embodiment;
    await dbService.characterDB.createRevision(legacy);
    const effective = await service.getEffectiveBlueprint(11);
    expect(effective.blueprint.embodiment?.mode).toBe("disembodied");
    expect(service.formatIdentityPrompt(effective)).toContain(
      "明确设定为非具身",
    );
  });
});
