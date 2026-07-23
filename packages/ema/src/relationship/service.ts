import type {
  RelationshipEventEntity,
  RelationshipEventType,
  RelationshipStateEntity,
} from "../db";
import type { ActorChatInput } from "../actor";
import type { Server } from "../server";

/** Captures only explicit, high-confidence relationship evidence. */
export class RelationshipService {
  constructor(private readonly server: Server) {}

  personIdFor(input: ActorChatInput): string {
    const channel = input.speaker.session.split("-")[0] || "unknown";
    return `external:${channel}:${input.speaker.uid}`;
  }

  async captureExplicitEvents(actorId: number, input: ActorChatInput) {
    const text = input.inputs
      .filter(
        (item): item is Extract<typeof item, { type: "text" }> =>
          item.type === "text",
      )
      .map((item) => item.text)
      .join(" ")
      .trim();
    if (!text) return [];
    const matches = detectEvents(text);
    if (!matches.length) return [];
    const personId = this.personIdFor(input);
    const state =
      (await this.server.dbService.relationshipDB.getRelationshipState(
        actorId,
        personId,
      )) ?? defaultState(actorId, personId, input.time ?? Date.now());
    const ids: number[] = [];
    for (const [index, match] of matches.entries()) {
      const entity: RelationshipEventEntity = {
        actorId,
        personId,
        conversationId: input.conversationId,
        type: match.type,
        summary: match.summary,
        emotionalMeaning: match.emotionalMeaning,
        actorInterpretation:
          "这是对方明确表达的关系信息，应以之后的明确纠正为准",
        confidence: match.confidence,
        occurredAt: input.time ?? Date.now(),
        sourceMessageIds: [input.msgId],
        idempotencyKey: `explicit-v1:${input.conversationId}:${input.msgId}:${match.type}:${index}`,
        schemaVersion: 1,
      };
      ids.push(
        await this.server.dbService.relationshipDB.appendRelationshipEvent(
          entity,
        ),
      );
      applyEventToState(state, entity);
    }
    state.updatedAt = input.time ?? Date.now();
    await this.server.dbService.relationshipDB.upsertRelationshipState(state);
    return ids;
  }

  async formatPromptContext(
    actorId: number,
    input: { uid: string; session: string },
  ) {
    const channel = input.session.split("-")[0] || "unknown";
    const personId = `external:${channel}:${input.uid}`;
    const state =
      await this.server.dbService.relationshipDB.getRelationshipState(
        actorId,
        personId,
      );
    if (!state)
      return "暂无可确认的结构化关系状态；不要擅自提升亲密程度或编造共同过去。";
    const events =
      await this.server.dbService.relationshipDB.listRelationshipEvents({
        actorId,
        personId,
        limit: 5,
      });
    return [
      `熟悉 ${state.familiarity.toFixed(2)}，信任 ${state.trust.toFixed(2)}，亲近 ${state.emotionalCloseness.toFixed(2)}，互动自然度 ${state.interactionEase.toFixed(2)}`,
      state.preferredTone.length
        ? `明确称呼/语气：${state.preferredTone.join("、")}`
        : "暂无明确称呼偏好",
      state.openPromises.length
        ? `未完成承诺：${
            state.openPromises
              .filter((item) => item.status === "open")
              .map((item) => item.summary)
              .join("；") || "暂无"
          }`
        : "未完成承诺：暂无",
      "近期高置信关系事件：",
      ...(events.length
        ? events.map(
            (event) =>
              `- [${event.type}/置信 ${event.confidence}] ${event.summary}（msg:${event.sourceMessageIds.join(",")}）`,
          )
        : ["- 暂无"]),
    ].join("\n");
  }
}

function defaultState(
  actorId: number,
  personId: string,
  at: number,
): RelationshipStateEntity {
  return {
    actorId,
    personId,
    schemaVersion: 1,
    familiarity: 0.15,
    trust: 0.2,
    emotionalCloseness: 0.1,
    interactionEase: 0.2,
    preferredTone: [],
    sensitiveTopics: [],
    sharedHabits: [],
    openPromises: [],
    updatedAt: at,
  };
}

function detectEvents(
  text: string,
): Array<{
  type: RelationshipEventType;
  summary: string;
  emotionalMeaning: string;
  confidence: number;
}> {
  const result: Array<{
    type: RelationshipEventType;
    summary: string;
    emotionalMeaning: string;
    confidence: number;
  }> = [];
  const address = text.match(
    /(?:叫我|称呼我|以后叫我)\s*[“"']?([^，。！？!?\s]{1,20})/,
  );
  if (address)
    result.push({
      type: "preferred_address",
      summary: `对方希望被称为“${address[1]}”`,
      emotionalMeaning: "明确称呼偏好",
      confidence: 0.98,
    });
  if (/(?:你记错了|不是这样|我说的是|纠正一下|其实是)/.test(text))
    result.push({
      type: "correction",
      summary: `对方明确纠正：${text.slice(0, 180)}`,
      emotionalMeaning: "旧判断需要以后续明确事实修正",
      confidence: 0.9,
    });
  if (/(?:我答应你|我保证|我会记得|说好了|约好了)/.test(text))
    result.push({
      type: "promise",
      summary: text.slice(0, 180),
      emotionalMeaning: "形成了需要后续履行的明确承诺",
      confidence: 0.88,
    });
  if (/(?:不要再|别再|我不喜欢你|不许|请不要)/.test(text))
    result.push({
      type: "boundary",
      summary: text.slice(0, 180),
      emotionalMeaning: "对方明确表达了互动边界",
      confidence: 0.9,
    });
  if (
    /(?:别忘了我|不要忘记我|以为你会把我忘了|我们是朋友|你对我很重要)/.test(
      text,
    )
  )
    result.push({
      type: "relationship_confirmation",
      summary: text.slice(0, 180),
      emotionalMeaning: "对方正在确认关系连续性或重要性",
      confidence: 0.92,
    });
  return result;
}

function applyEventToState(
  state: RelationshipStateEntity,
  event: RelationshipEventEntity,
) {
  state.familiarity = clamp(state.familiarity + 0.02);
  if (event.type === "relationship_confirmation") {
    state.trust = clamp(state.trust + 0.015);
    state.emotionalCloseness = clamp(state.emotionalCloseness + 0.01);
  }
  if (event.type === "boundary") {
    state.sensitiveTopics = [
      ...new Set([...state.sensitiveTopics, event.summary]),
    ].slice(-10);
  }
  if (event.type === "preferred_address") {
    state.preferredTone = [
      ...new Set([...state.preferredTone, event.summary]),
    ].slice(-10);
  }
  if (event.type === "promise") {
    state.openPromises = [
      ...state.openPromises,
      {
        summary: event.summary,
        sourceMessageId: event.sourceMessageIds[0]!,
        status: "open" as const,
      },
    ].slice(-20);
  }
}

const clamp = (value: number) => Math.max(0, Math.min(1, value));
