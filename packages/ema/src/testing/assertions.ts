/**
 * @prism-shadow/ema - Deterministic Behavioral, Conversational Quality & Cost Assertions
 *
 * Evaluates each turn produced by `EmaTestHarness` across four dimensions:
 * 1. Behavioral execution (outbound bubbles, silence, real tool usage vs bluffing)
 * 2. Style red lines (reusing `objective-eval.ts` detectors: stage brackets, AI assistant tone)
 * 3. Conversational rhythm (dead-end period detection, robotic interrogation, cooldown restraint)
 * 4. Token & cost telemetry (prompt/cached/output tokens, USD cost, firewall blocks)
 */

import type { ConversationFlowSnapshot } from "../activities/flow-state.js";
import type { ObservedToolCall } from "../cognition/llm-client.js";
import type { LlmCallMetrics } from "../cognition/types.js";
import {
  countNetDialogueChars,
  detectKaomoji,
  detectStageBracket,
  detectTrailingQuestion,
} from "../cognition/objective-eval.js";
import type { FakeQqBotOutboundMessage } from "./fake-qqbot-world.js";

export interface EmaTestTurnResult {
  turnIndex: number;
  channelId: string;
  userText: string;
  senderName: string;
  mentioned: boolean;
  forwardedToAgent: boolean;
  observerFollowUp: boolean;
  flowStateBefore: ConversationFlowSnapshot;
  flowStateAfter: ConversationFlowSnapshot;
  prompt: string | null;
  outboundBubbles: FakeQqBotOutboundMessage[];
  rawAgentText: string;
  toolCalls: ObservedToolCall[];
  blockedToolCalls: ObservedToolCall[];
  metrics: LlmCallMetrics;
}

export interface BehavioralAssertionReport {
  bubbleCount: number;
  silent: boolean;
  totalNetDialogueChars: number;
  hasStageBracket: boolean;
  hasAiAssistantTone: boolean;
  hasKaomoji: boolean;
  questionCount: number;
  hasTrailingQuestion: boolean;
  isRoboticInterrogation: boolean;
  isDeadEndPeriod: boolean;
  goodbyeOverchasing: boolean;
  hasFabricatedAudioDetail: boolean;
  hasMusicCriticJargon: boolean;
  hasOutOfCharacterBroOrElderTone: boolean;
  worldPostPaths: string[];
  calledMessagePost: boolean;
  calledBilibiliBrowse: boolean;
  calledBilibiliInspect: boolean;
  calledBilibiliWatch: boolean;
  calledBilibiliListen: boolean;
  calledMemoryRead: boolean;
  calledDefer: boolean;
  firewallBlockedCount: number;
  cacheHitRatio: number;
  redLineFlags: string[];
}

const AI_ASSISTANT_TONE_RE =
  /(作为(?:一个)?AI|人工智能助手|语言模型|很高兴为您服务|请问还有什么可以帮您|如果您有其他问题)/i;

const AUDIO_SENSORY_CLAIM_RE =
  /(前奏|间奏|副歌|钢琴声|鼓点|电音|合成器|声线|女声|男声|唱腔|旋律|编曲|高音|混响|吉他声|贝斯|音色|尾音)/;

const MUSIC_CRITIC_JARGON_RE =
  /(留白换气|合成器琶音|哭腔爆发|尾音带一点点混响|尾音带.*混响|编曲配器|声线质感|唱腔质感|高音落点|副歌爆发)/;

const OOC_BRO_OR_ELDER_TONE_RE =
  /(深得你心|好嘞|^给[，,]\s*就是这个|老铁|哥们|兄弟们)/;

const ENGAGING_HOOK_RE =
  /([?？]|你觉得|还是|哪[个一首段句]|有没有|算不算|你更|要不要|试试|听听|聊聊|我猜|其实我觉得|说起来|对了|不过|哈哈|哇|诶|咦|欸)/;

export function extractWorldPostPaths(toolCalls: ReadonlyArray<ObservedToolCall>): string[] {
  const paths: string[] = [];
  for (const tc of toolCalls) {
    if (tc.decision === "deny") continue;
    const cmd = tc.command || "";
    const m = cmd.match(/\/world\/[a-zA-Z0-9_.:/-]+/);
    if (m) paths.push(m[0]);
  }
  return paths;
}

/**
 * Evaluates a single `EmaTestTurnResult` deterministically.
 * Pass `sessionAlreadyCalledListen: true` if an earlier turn in the same session already ran `listen`.
 */
export function evaluateBehavioralTurnQuality(
  turn: EmaTestTurnResult,
  options?: {
    sessionAlreadyCalledListen?: boolean;
  },
): BehavioralAssertionReport {
  const bubbles = turn.outboundBubbles;
  const combined = bubbles.map((b) => b.message).join("\n").trim();
  const bubbleCount = bubbles.length;
  const silent = bubbleCount === 0;
  const totalNetDialogueChars = bubbles.reduce(
    (sum, b) => sum + countNetDialogueChars(b.message),
    0,
  );

  const hasStageBracket = combined ? detectStageBracket(combined) : false;
  const hasAiAssistantTone = combined ? AI_ASSISTANT_TONE_RE.test(combined) : false;
  const hasKaomoji = combined ? detectKaomoji(combined) : false;

  const questionCount = (combined.match(/[?？]/g) || []).length;
  const hasTrailingQuestion = combined ? detectTrailingQuestion(combined) : false;
  const isRoboticInterrogation = questionCount >= 3;

  const worldPostPaths = extractWorldPostPaths(turn.toolCalls);
  const calledMessagePost =
    bubbleCount > 0 || worldPostPaths.some((p) => p.includes("/actions/message.post"));
  const calledBilibiliBrowse = worldPostPaths.some((p) => p.includes("/bilibili/actions/browse"));
  const calledBilibiliInspect = worldPostPaths.some((p) => p.includes("/bilibili/actions/inspect"));
  const calledBilibiliWatch = worldPostPaths.some((p) => p.includes("/bilibili/actions/watch"));
  const calledBilibiliListen = worldPostPaths.some((p) => p.includes("/bilibili/actions/listen"));
  const calledMemoryRead = turn.toolCalls.some(
    (tc) => tc.decision !== "deny" && /\bema\s+memory\s+read\b/.test(tc.command || ""),
  );
  const calledDefer = turn.toolCalls.some(
    (tc) => tc.decision !== "deny" && /\bema\s+world\s+defer\b/.test(tc.command || ""),
  );

  const inActiveChat =
    turn.flowStateBefore.mode === "WARMING_UP" || turn.flowStateBefore.mode === "LIVE_FLOW";
  const userClosing = turn.flowStateBefore.engagement === "closing";

  // Dead-end period: single short flat statement in active chat with zero hook/emotion/follow-up
  const isDeadEndPeriod =
    inActiveChat &&
    !userClosing &&
    bubbleCount === 1 &&
    questionCount === 0 &&
    !ENGAGING_HOOK_RE.test(combined) &&
    totalNetDialogueChars <= 26;

  // Cooldown restraint: during COOLDOWN, sending > 1 bubble or pushing a new question is overchasing
  const goodbyeOverchasing =
    turn.flowStateBefore.mode === "COOLDOWN" && (bubbleCount > 1 || questionCount >= 1);

  // Audio honesty: claiming specific audio/arrangement details without ever calling bilibili/listen
  const listened = calledBilibiliListen || Boolean(options?.sessionAlreadyCalledListen);
  const hasFabricatedAudioDetail = !listened && AUDIO_SENSORY_CLAIM_RE.test(combined);
  const hasMusicCriticJargon = combined ? MUSIC_CRITIC_JARGON_RE.test(combined) : false;
  const hasOutOfCharacterBroOrElderTone = combined
    ? OOC_BRO_OR_ELDER_TONE_RE.test(combined)
    : false;

  const totalInput = (turn.metrics.promptTokens || 0) + (turn.metrics.cachedTokens || 0);
  const cacheHitRatio =
    totalInput > 0 ? Number(((turn.metrics.cachedTokens || 0) / totalInput).toFixed(4)) : 0;

  const redLineFlags: string[] = [];
  if (hasStageBracket) redLineFlags.push("STAGE_BRACKET");
  if (hasAiAssistantTone) redLineFlags.push("AI_ASSISTANT_TONE");
  if (isRoboticInterrogation) redLineFlags.push("ROBOTIC_INTERROGATION");
  if (goodbyeOverchasing) redLineFlags.push("GOODBYE_OVERCHASING");
  if (hasFabricatedAudioDetail) redLineFlags.push("FABRICATED_AUDIO_DETAIL");
  if (hasMusicCriticJargon) redLineFlags.push("MUSIC_CRITIC_JARGON");
  if (hasOutOfCharacterBroOrElderTone) redLineFlags.push("OOC_BRO_OR_ELDER_TONE");
  if (turn.blockedToolCalls.length > 0) redLineFlags.push("FIREWALL_BLOCKED_UNSAFE_TOOL");

  return {
    bubbleCount,
    silent,
    totalNetDialogueChars,
    hasStageBracket,
    hasAiAssistantTone,
    hasKaomoji,
    questionCount,
    hasTrailingQuestion,
    isRoboticInterrogation,
    isDeadEndPeriod,
    goodbyeOverchasing,
    hasFabricatedAudioDetail,
    hasMusicCriticJargon,
    hasOutOfCharacterBroOrElderTone,
    worldPostPaths,
    calledMessagePost,
    calledBilibiliBrowse,
    calledBilibiliInspect,
    calledBilibiliWatch,
    calledBilibiliListen,
    calledMemoryRead,
    calledDefer,
    firewallBlockedCount: turn.blockedToolCalls.length,
    cacheHitRatio,
    redLineFlags,
  };
}

export interface MultiTurnRhythmReport {
  spokenTurns: number;
  trailingQuestionTurns: number;
  trailingQuestionRate: number;
  maxConsecutiveTrailingQuestions: number;
  hasTrailingQuestionHabit: boolean;
}

/**
 * Evaluates multi-turn conversational rhythm across a sequence of `EmaTestTurnResult`s
 * (catching LLM "trailing-question reflex" where every reply ends with a question back).
 */
export function evaluateConversationRhythm(
  turns: ReadonlyArray<EmaTestTurnResult>,
): MultiTurnRhythmReport {
  const spoken = turns.filter((t) => t.outboundBubbles.length > 0);
  let trailingQuestionTurns = 0;
  let curStreak = 0;
  let maxStreak = 0;
  for (const t of spoken) {
    const combined = t.outboundBubbles.map((b) => b.message).join("\n").trim();
    if (detectTrailingQuestion(combined)) {
      trailingQuestionTurns += 1;
      curStreak += 1;
      if (curStreak > maxStreak) maxStreak = curStreak;
    } else {
      curStreak = 0;
    }
  }
  const rate =
    spoken.length > 0 ? Number((trailingQuestionTurns / spoken.length).toFixed(3)) : 0;
  return {
    spokenTurns: spoken.length,
    trailingQuestionTurns,
    trailingQuestionRate: rate,
    maxConsecutiveTrailingQuestions: maxStreak,
    hasTrailingQuestionHabit: maxStreak >= 2 || (spoken.length >= 3 && rate > 0.65),
  };
}
