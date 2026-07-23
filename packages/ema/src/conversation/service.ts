import type { ConversationAttention, ConversationRealismState } from "../db";
import type { ActorChatInput } from "../actor";
import type { Server } from "../server";

export const FOCUS_BASE_INTERVAL_MS = 5 * 60_000;
export const FOCUS_MAX_INTERVAL_MS = 4 * 60 * 60_000;

/** Maintains bounded conversation psychology and adaptive attention. */
export class ConversationContinuityService {
  constructor(private readonly server: Server) {}

  async recordUserMessage(input: ActorChatInput) {
    const conversation =
      await this.server.dbService.conversationDB.getConversation(
        input.conversationId,
      );
    if (!conversation) return;
    const text = input.inputs
      .filter(
        (item): item is Extract<typeof item, { type: "text" }> =>
          item.type === "text",
      )
      .map((item) => item.text)
      .join(" ")
      .trim();
    const state = updateStateFromUserText(
      conversation.realismState,
      text,
      input.msgId,
      input.time ?? Date.now(),
    );
    const attention = defaultAttention(conversation.attention);
    attention.consecutiveUnansweredFocuses = 0;
    attention.lastUserMessageAt = input.time ?? Date.now();
    attention.nextReviewAt =
      attention.lastUserMessageAt + FOCUS_BASE_INTERVAL_MS;
    await Promise.all([
      this.server.dbService.conversationDB.updateConversationRealismState(
        input.conversationId,
        state,
      ),
      this.server.dbService.conversationDB.updateConversationAttention(
        input.conversationId,
        attention,
      ),
    ]);
  }

  async recordActorThink(
    conversationId: number,
    think: string,
    at = Date.now(),
  ) {
    if (!think.trim()) return;
    const conversation =
      await this.server.dbService.conversationDB.getConversation(
        conversationId,
      );
    if (!conversation) return;
    const state = conversation.realismState ?? emptyState();
    state.actorAttitude = think.replace(/\s+/g, " ").slice(0, 300);
    state.lastMeaningfulTurnAt = at;
    await this.server.dbService.conversationDB.updateConversationRealismState(
      conversationId,
      state,
    );
  }

  async recordFocusHeartbeat(conversationId: number, at = Date.now()) {
    const conversation =
      await this.server.dbService.conversationDB.getConversation(
        conversationId,
      );
    if (!conversation) return FOCUS_BASE_INTERVAL_MS;
    const attention = defaultAttention(conversation.attention);
    attention.consecutiveUnansweredFocuses = Math.min(
      8,
      attention.consecutiveUnansweredFocuses + 1,
    );
    attention.lastFocusAt = at;
    const interval = focusInterval(attention.consecutiveUnansweredFocuses);
    attention.nextReviewAt = at + interval;
    await this.server.dbService.conversationDB.updateConversationAttention(
      conversationId,
      attention,
    );
    return interval;
  }

  async formatPromptContext(conversationId: number) {
    const conversation =
      await this.server.dbService.conversationDB.getConversation(
        conversationId,
      );
    const state = conversation?.realismState;
    if (!state)
      return "暂无持久会话状态。先根据当前消息保守判断，不要编造用户意图。";
    return [
      `当前话题：${state.currentTopic || "尚未明确"}`,
      `用户意图：${state.userIntent || "尚未明确"}`,
      `情绪气氛：${state.emotionalTone || "中性"}`,
      `我的持续态度：${state.actorAttitude || "尚未形成"}`,
      `关系语境：${state.relationshipContext || "暂无"}`,
      `开放事项：${
        state.openLoops
          .filter((item) => item.status === "open")
          .map((item) => item.topic)
          .join("；") || "暂无"
      }`,
      `期望节奏：${state.desiredPace}`,
      `优先沟通行为：${state.preferredActs.join(" + ") || "acknowledge"}`,
      "先选择符合意图的沟通行为，再决定措辞；不要用能力展示替代情感回应。",
    ].join("\n");
  }
}

export function focusInterval(unanswered: number) {
  return Math.min(
    FOCUS_MAX_INTERVAL_MS,
    FOCUS_BASE_INTERVAL_MS * 2 ** Math.max(0, unanswered - 1),
  );
}

function emptyState(): ConversationRealismState {
  return {
    schemaVersion: 1,
    currentTopic: "",
    userIntent: "",
    emotionalTone: "中性",
    actorAttitude: "",
    relationshipContext: "",
    openLoops: [],
    unansweredQuestions: [],
    recentMisunderstandings: [],
    desiredPace: "light",
    preferredActs: ["acknowledge"],
    sourceMessageIds: [],
  };
}

function defaultAttention(
  value?: ConversationAttention,
): ConversationAttention {
  return (
    value ?? {
      schemaVersion: 1,
      urgency: 0.4,
      openness: 0.5,
      userResponseLikelihood: 0.5,
      consecutiveUnansweredFocuses: 0,
      stopConditions: ["对方明确表示忙或不想聊", "继续联系只会重复或施压"],
    }
  );
}

function updateStateFromUserText(
  previous: ConversationRealismState | undefined,
  text: string,
  msgId: number,
  at: number,
) {
  const state = previous ? structuredClone(previous) : emptyState();
  state.currentTopic = text.slice(0, 120);
  state.sourceMessageIds = [...state.sourceMessageIds, msgId].slice(-20);
  state.lastMeaningfulTurnAt = at;
  state.openLoops = state.openLoops
    .filter((item) => item.status === "open")
    .slice(-5);
  if (
    /(?:忘了我|忘记我|把我忘了|把我忘记|还记得我|我们是什么关系)/.test(text)
  ) {
    state.userIntent = "确认关系和记忆连续性";
    state.emotionalTone = "需要被接住的不安或试探";
    state.relationshipContext = "此刻重点是关系确认，不是能力展示";
    state.preferredActs = ["emotionally_validate", "acknowledge"];
  } else if (/[?？]$/.test(text)) {
    state.userIntent = "提问或寻求判断";
    state.preferredActs = ["answer", "clarify"];
  } else if (/(难过|伤心|累死|崩溃|害怕|担心)/.test(text)) {
    state.userIntent = "分享情绪，是否需要建议尚未明确";
    state.emotionalTone = "负向或疲惫";
    state.preferredActs = ["emotionally_validate", "acknowledge"];
  } else {
    state.userIntent = "继续当前日常交流";
    state.emotionalTone = "中性或轻松";
    state.preferredActs = ["acknowledge", "share"];
  }
  return state;
}
