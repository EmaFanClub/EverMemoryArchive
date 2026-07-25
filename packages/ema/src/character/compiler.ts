import { createHash } from "node:crypto";
import type {
  CharacterBlueprint,
  CharacterBlueprintRevisionEntity,
  CharacterInterestSeed,
  DialogueStyle,
  RoleEntity,
} from "../db";

const DEFAULT_DIALOGUE_STYLE: DialogueStyle = {
  verbosity: 0.45,
  directness: 0.6,
  playfulness: 0.35,
  emotionalExpressiveness: 0.5,
  questionRate: 0.35,
  initiative: 0.45,
  messageSplitPreference: 0.4,
  vocabularyHints: [],
  signaturePatterns: [],
  avoidedPatterns: ["客服式确认", "重复总结", "为了表现人设而重复口癖"],
  dialogueExamples: [],
};

/** Deterministically compiles explicit role data into a runtime blueprint. */
export class CharacterCompiler {
  compile(input: {
    actorId: number;
    role: RoleEntity;
    source?: CharacterBlueprintRevisionEntity["source"];
    previousRevisionId?: string;
  }): CharacterBlueprintRevisionEntity {
    const name = input.role.name.trim();
    const explicitRoleBook = input.role.prompt.trim();
    if (!name)
      throw new Error("Character identity requires a non-empty role name.");
    const roleBook =
      explicitRoleBook || `我是${name}。除此之外的身份、过去和偏好尚未明确。`;
    const embodimentMode = detectExplicitDisembodiment(roleBook)
      ? "disembodied"
      : "embodied";
    const blueprint: CharacterBlueprint = {
      identity: {
        canonicalName: name,
        aliases: [],
        nature: "unknown",
        selfDefinition: roleBook,
        immutableFacts: [
          {
            subject: name,
            predicate: "canonical_name",
            value: name,
            status: "explicit",
            confidence: 1,
            sourceIds: [`role:${input.role.id ?? "legacy"}`],
            immutable: true,
          },
        ],
        canonicalBackground: [],
        identityBoundaries: [
          "没有明确来源的年龄、家庭、过去经历和关系保持未知",
          "运行后的关系与生活经历不能覆盖核心身份",
        ],
        continuity: "original",
      },
      dialogue: extractDialogueStyle(roleBook),
      lifeSeed: { interests: extractInterestSeeds(roleBook) },
      embodiment: {
        mode: embodimentMode,
        worldScope: "life_world",
        realWorldHumanClaim: "not_claimed",
        unobservedDetailPolicy: "unknown_not_absent",
      },
      affordances: {
        sensoryAccess: [
          "life_world_state",
          "delivered_text",
          "delivered_media",
        ],
        communicationMedia: [
          "chat_text",
          "chat_image",
          "chat_audio",
          "chat_video",
          "chat_file",
        ],
        remotePhysicalCopresence: "unavailable",
      },
      provenance: [
        {
          sourceType:
            input.source === "training"
              ? "training"
              : input.source === "migration"
                ? "migration"
                : "role",
          sourceId: `role:${input.role.id ?? "legacy"}:${input.role.updatedAt ?? 0}`,
        },
      ],
    };
    const revisionId = `char-${createHash("sha256")
      .update(
        JSON.stringify({ actorId: input.actorId, name, roleBook, blueprint }),
      )
      .digest("hex")
      .slice(0, 16)}`;
    return {
      actorId: input.actorId,
      revisionId,
      schemaVersion: 2,
      status: "published",
      blueprint,
      source: input.source ?? "compiler",
      ...(input.previousRevisionId
        ? { supersedesRevisionId: input.previousRevisionId }
        : {}),
    };
  }
}

function extractDialogueStyle(text: string): DialogueStyle {
  const style = { ...DEFAULT_DIALOGUE_STYLE };
  if (/慢热|寡言|安静|内向/.test(text)) {
    style.questionRate = 0.22;
    style.initiative = 0.3;
    style.verbosity = 0.35;
  }
  if (/活泼|开朗|好奇心旺盛|爱吐槽/.test(text)) {
    style.playfulness = 0.68;
    style.initiative = 0.62;
    style.emotionalExpressiveness = 0.65;
  }
  if (/直接|直率|坦率/.test(text)) style.directness = 0.78;
  return style;
}

function extractInterestSeeds(text: string): CharacterInterestSeed[] {
  const known = [
    "摄影",
    "阅读",
    "绘画",
    "烘焙",
    "音乐",
    "游戏",
    "散步",
    "花艺",
    "占卜",
  ];
  return known
    .filter((topic) => text.includes(topic))
    .map((topic) => ({
      topic,
      source: "explicit" as const,
      affinity: 0.65,
      competence: 0.2,
      curiosity: 0.7,
      currentGoal: `在${topic}上形成一个具体的新进展`,
      confidence: 0.9,
    }));
}

/** Explicit negation wins over the project embodied default. */
export function detectExplicitDisembodiment(text: string): boolean {
  let normalized = text.replace(/\s+/g, " ").trim();
  // Remove only the locally negated candidate, not the whole statement: a
  // later independent clause may still explicitly declare disembodiment.
  const negatedCandidates = [
    /(?:不是|并非|绝非)(?:一个|一种)?(?:没有身体|没有肉身|无身体|无形|非具身|纯(?:粹)?(?:数字|虚拟|精神|意识|信息)(?:的)?(?:存在|生命|意识|角色|实体)?)/gi,
    /(?:not|isn['’]?t|am not|is not)\s+(?:disembodied|incorporeal|bodiless|without (?:a )?(?:physical )?body|pure(?:ly)? (?:digital|virtual) (?:being|entity|consciousness))/gi,
  ];
  for (const pattern of negatedCandidates) normalized = normalized.replace(pattern, " ");
  return [
    /(?:明确(?:设定|定义)?为|是|属于|作为)?(?:无形|非具身|无具身|无身体|没有身体|没有肉身|不存在实体身体|纯(?:粹)?(?:数字|虚拟|精神|意识|信息))(?:的)?(?:存在|生命|意识|角色|实体)?/i,
    /(?:disembodied|incorporeal|bodiless|without (?:a )?(?:physical )?body|pure(?:ly)? (?:digital|virtual) (?:being|entity|consciousness))/i,
  ].some((pattern) => pattern.test(normalized));
}
