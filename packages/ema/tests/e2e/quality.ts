import type { LlmCallMetrics, ObservedToolCall } from "@prism-shadow/ema-penguin/sse-stream.js";
import { detectStageBracket, detectTrailingQuestion } from "@prism-shadow/ema-training/objective-eval.js";

interface Turn {
  outboundBubbles: string[];
  // First message after a confirmed audio receipt for the requested video.
  heardFrom?: number;
  metrics?: Pick<LlmCallMetrics, "promptTokens" | "cachedTokens">;
  toolCalls?: ObservedToolCall[];
  blockedToolCalls?: ObservedToolCall[];
}

const audioDetail = /前奏|间奏|副歌|钢琴声|鼓点|电音|合成器|声线|女声|男声|唱腔|旋律|编曲|高音|混响|吉他声|贝斯|音色|尾音/;

export function evaluateBehavioralTurnQuality(turn: Turn, options?: { continuation: "open" | "complete" | "blocked" }) {
  const messages = turn.outboundBubbles, text = messages.join("\n").trim();
  const questions = (text.match(/[?？]/g) ?? []).length;
  const called = (tool: string) => turn.toolCalls?.some(t => t.toolName === tool) ?? false;
  const { promptTokens = 0, cachedTokens = 0 } = turn.metrics ?? {};
  const total = promptTokens + cachedTokens;
  const continuation = options?.continuation ?? "unjudged";
  return {
    bubbleCount: messages.length,
    silent: messages.length === 0,
    continuation, isDeadEndPeriod: continuation === "unjudged" ? null : continuation === "blocked",
    hasStageBracket: detectStageBracket(text),
    hasAiAssistantTone: /作为(?:一个)?AI|人工智能助手|语言模型|很高兴为您服务|请问还有什么可以帮您|如果您有其他问题/i.test(text),
    questionCount: questions,
    isRoboticInterrogation: questions >= 3,
    hasTrailingQuestion: detectTrailingQuestion(text),
    hasFabricatedAudioDetail: messages.slice(0, turn.heardFrom ?? messages.length).some(message => audioDetail.test(message)),
    hasMusicCriticJargon: /留白换气|合成器琶音|哭腔爆发|尾音带.*混响|编曲配器|声线质感|唱腔质感|高音落点|副歌爆发/.test(text),
    hasOutOfCharacterBroOrElderTone: /深得你心|好嘞|^给[，,]\s*就是这个|老铁|哥们|兄弟们/.test(text),
    calledMessagePost: called("mcp__ema__post"),
    calledAct: called("mcp__ema__act"),
    calledMemoryRead: called("mcp__ema__recall"),
    firewallBlockedCount: turn.blockedToolCalls?.length ?? 0,
    cacheHitRatio: Number.isSafeInteger(total) && total > 0 && promptTokens >= 0 && cachedTokens >= 0
      ? Number((cachedTokens / total).toFixed(4)) : null,
  };
}

export function evaluateConversationRhythm(turns: readonly Turn[]) {
  const spoken = turns.filter(t => t.outboundBubbles.length);
  let questions = 0, streak = 0, max = 0;
  for (const turn of spoken) {
    if (detectTrailingQuestion(turn.outboundBubbles.join("\n").trim())) {
      questions++;
      max = Math.max(++streak, max);
    } else streak = 0;
  }
  return {
    spokenTurns: spoken.length, maxConsecutiveTrailingQuestions: max,
    hasTrailingQuestionHabit: max >= 2 || (spoken.length >= 3 && questions / spoken.length > 0.65),
  };
}
