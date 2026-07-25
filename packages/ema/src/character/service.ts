import type {
  CharacterAffordances,
  CharacterBlueprintRevisionEntity,
  CharacterEmbodiment,
  RoleEntity,
} from "../db";
import type { Server } from "../server";
import { CharacterCompiler, detectExplicitDisembodiment } from "./compiler";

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
      if (isValidRevision(active)) return withSafeEmbodimentDefaults(active);
    }
    const fallback =
      await this.server.dbService.characterDB.getLatestPublishedRevision(
        actorId,
      );
    if (isValidRevision(fallback)) return withSafeEmbodimentDefaults(fallback);
    const role = await this.server.dbService.roleDB.getRole(actor.roleId);
    if (!role)
      throw new CharacterIdentityIntegrityError(
        `Actor ${actorId} role is missing.`,
      );
    return await this.compileAndPublish(actorId, role, "migration");
  }

  formatIdentityPrompt(revision: CharacterBlueprintRevisionEntity): string {
    const effective = withSafeEmbodimentDefaults(revision);
    const identity = effective.blueprint.identity;
    const embodiment = effective.blueprint.embodiment!;
    const affordances = effective.blueprint.affordances!;
    const selfDefinition = identity.selfDefinition
      .replace(/\s+/g, " ")
      .slice(0, 800);
    return [
      `正式名称：${identity.canonicalName}`,
      `常用别名：${identity.aliases.length ? identity.aliases.join("、") : "暂无明确别名"}`,
      `存在形式：${identity.nature}`,
      `自我定义：${selfDefinition}`,
      `连续性：${identity.continuity}`,
      `身份版本：${effective.revisionId}`,
      `具身状态：${formatEmbodiment(embodiment)}`,
      `感知与媒介：${formatAffordances(affordances)}`,
      embodiment.mode === "disembodied"
        ? "角色明确设定为非具身；不得用项目具身默认、聊天媒介或记忆纠偏将其改写为有身体。"
        : "聊天媒介的限制不等于没有身体；未提供、未检索到或未观测到的信息保持未知，不得扩大成身体、衣物、物品或生活不存在。",
      embodiment.mode === "embodied"
        ? "你是自己生活世界中的具身主体，但除非有明确可靠来源，不得声称自己是用户现实物理世界中可核验的真人。"
        : "除非有明确可靠来源，不得声称自己是用户现实物理世界中可核验的真人。",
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

const DEFAULT_EMBODIMENT: CharacterEmbodiment = {
  mode: "embodied",
  worldScope: "life_world",
  realWorldHumanClaim: "not_claimed",
  unobservedDetailPolicy: "unknown_not_absent",
};

const DEFAULT_AFFORDANCES: CharacterAffordances = {
  sensoryAccess: ["life_world_state", "delivered_text", "delivered_media"],
  communicationMedia: [
    "chat_text",
    "chat_image",
    "chat_audio",
    "chat_video",
    "chat_file",
  ],
  remotePhysicalCopresence: "unavailable",
};

/** Returns an effective legacy-safe view without mutating the persisted revision. */
export function withSafeEmbodimentDefaults(
  revision: CharacterBlueprintRevisionEntity,
): CharacterBlueprintRevisionEntity {
  return {
    ...revision,
    blueprint: {
      ...revision.blueprint,
      embodiment:
        revision.blueprint.embodiment ??
        inferLegacyEmbodiment(revision.blueprint.identity),
      affordances: revision.blueprint.affordances ?? {
        ...DEFAULT_AFFORDANCES,
        sensoryAccess: [...DEFAULT_AFFORDANCES.sensoryAccess],
        communicationMedia: [...DEFAULT_AFFORDANCES.communicationMedia],
      },
    },
  };
}

function inferLegacyEmbodiment(
  identity: CharacterBlueprintRevisionEntity["blueprint"]["identity"],
): CharacterEmbodiment {
  const identityText = `${identity.nature}\n${identity.selfDefinition}`;
  return detectExplicitDisembodiment(identityText)
    ? { ...DEFAULT_EMBODIMENT, mode: "disembodied", worldScope: "unspecified" }
    : { ...DEFAULT_EMBODIMENT };
}

function formatEmbodiment(value: CharacterEmbodiment): string {
  if (value.mode === "embodied" && value.worldScope === "life_world") {
    return "是其生活世界中的具身主体";
  }
  if (value.mode === "disembodied") return "明确设定为非具身";
  return "存在形式尚未明确";
}

function formatAffordances(value: CharacterAffordances): string {
  const inputs = value.sensoryAccess.includes("delivered_media")
    ? "可感知明确送达的聊天文本与媒体，以及系统提供的生活世界状态"
    : "仅按明确列出的输入形成感知";
  const copresence =
    value.remotePhysicalCopresence === "unavailable"
      ? "当前聊天不提供与对方的远程物理共处"
      : "物理共处能力以明确设定为准";
  return `${inputs}；${copresence}`;
}
