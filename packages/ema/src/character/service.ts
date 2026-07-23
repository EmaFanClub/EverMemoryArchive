import type { CharacterBlueprintRevisionEntity, RoleEntity } from "../db";
import type { Server } from "../server";
import { CharacterCompiler } from "./compiler";

export class CharacterIdentityIntegrityError extends Error {}

/** Loads, validates, migrates, and publishes actor character revisions. */
export class CharacterService {
  constructor(
    private readonly server: Server,
    private readonly compiler = new CharacterCompiler(),
  ) {}

  async compileAndPublish(
    actorId: number,
    role: RoleEntity,
    source: CharacterBlueprintRevisionEntity["source"] = "compiler",
  ) {
    const actor = await this.server.dbService.actorDB.getActor(actorId, {
      includeDeleted: true,
    });
    if (!actor)
      throw new CharacterIdentityIntegrityError(`Actor ${actorId} not found.`);
    const revision = this.compiler.compile({
      actorId,
      role,
      source,
      previousRevisionId: actor.activeCharacterRevisionId,
    });
    await this.server.dbService.characterDB.createRevision(revision);
    if (actor.activeCharacterRevisionId !== revision.revisionId) {
      await this.server.dbService.actorDB.upsertActor({
        ...actor,
        activeCharacterRevisionId: revision.revisionId,
      });
    }
    return revision;
  }

  async getEffectiveBlueprint(actorId: number) {
    const actor = await this.server.dbService.actorDB.getActor(actorId, {
      includeDeleted: true,
    });
    if (!actor)
      throw new CharacterIdentityIntegrityError(`Actor ${actorId} not found.`);
    if (!this.server.dbService.characterDB) {
      const role = await this.server.dbService.roleDB.getRole(actor.roleId);
      if (!role)
        throw new CharacterIdentityIntegrityError(
          `Actor ${actorId} role is missing.`,
        );
      return this.compiler.compile({ actorId, role, source: "migration" });
    }
    if (actor.activeCharacterRevisionId) {
      const active = await this.server.dbService.characterDB.getRevision(
        actorId,
        actor.activeCharacterRevisionId,
      );
      if (isValidRevision(active)) return active;
    }
    const fallback =
      await this.server.dbService.characterDB.getLatestPublishedRevision(
        actorId,
      );
    if (isValidRevision(fallback)) return fallback;
    const role = await this.server.dbService.roleDB.getRole(actor.roleId);
    if (!role)
      throw new CharacterIdentityIntegrityError(
        `Actor ${actorId} role is missing.`,
      );
    return await this.compileAndPublish(actorId, role, "migration");
  }

  formatIdentityPrompt(revision: CharacterBlueprintRevisionEntity): string {
    const identity = revision.blueprint.identity;
    const selfDefinition = identity.selfDefinition
      .replace(/\s+/g, " ")
      .slice(0, 800);
    return [
      `正式名称：${identity.canonicalName}`,
      `常用别名：${identity.aliases.length ? identity.aliases.join("、") : "暂无明确别名"}`,
      `存在形式：${identity.nature}`,
      `自我定义：${selfDefinition}`,
      `连续性：${identity.continuity}`,
      `身份版本：${revision.revisionId}`,
      "以上是固定身份事实，不依赖记忆检索；普通对话、临时情绪和他人猜测不能改写它们。",
    ].join("\n");
  }

  formatDialoguePrompt(revision: CharacterBlueprintRevisionEntity): string {
    const value = revision.blueprint.dialogue;
    return `表达倾向（0~1）：详略 ${value.verbosity}，直接 ${value.directness}，玩笑 ${value.playfulness}，情绪外显 ${value.emotionalExpressiveness}，追问 ${value.questionRate}，主动 ${value.initiative}。这些是倾向而非机械配额；不要靠重复口癖表演人设。`;
  }
}

function isValidRevision(
  value: CharacterBlueprintRevisionEntity | null,
): value is CharacterBlueprintRevisionEntity {
  return Boolean(
    value &&
    value.status === "published" &&
    value.revisionId.trim() &&
    value.blueprint.identity.canonicalName.trim() &&
    value.blueprint.identity.selfDefinition.trim(),
  );
}
