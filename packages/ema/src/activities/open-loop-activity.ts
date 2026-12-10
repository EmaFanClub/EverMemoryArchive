/**
 * @prism-shadow/ema - Activity Registry & Built-in Open-Loop Ambient Activity
 */

import crypto from "node:crypto";
import {
  type LlmCallOptions,
  PenguinServerLLMClient,
} from "../cognition/llm-client.js";
import { extractJsonFromLlm } from "../cognition/persona-mutator.js";
import type {
  ActivityEvaluationResult,
  AmbientSenseSnapshot,
  EmaActivityContribution,
  ProactiveIntent,
} from "./types.js";

export class EmaActivityRegistry {
  private readonly items = new Map<string, EmaActivityContribution>();

  register(contribution: EmaActivityContribution): void {
    this.items.set(contribution.id, contribution);
  }

  unregister(id: string): boolean {
    return this.items.delete(id);
  }

  get(id: string): EmaActivityContribution | undefined {
    return this.items.get(id);
  }

  list(): EmaActivityContribution[] {
    return [...this.items.values()];
  }
}

export interface OpenLoopAmbientActivityOptions {
  client: PenguinServerLLMClient;
  targetCharacter: string;
  protagonistCharacter?: string;
  /** Neutral evaluator agent ID (default: "default_agent"). */
  evaluatorAgentId?: string;
  /** Cost-tiered fast model for periodic ambient evaluation (optional; uses agent default if omitted). */
  fastModel?: {
    provider?: string;
    modelId?: string;
    thinkingLevel?: "low" | "medium" | "high" | "xhigh" | "max";
  };
}

/**
 * Built-in activity plugin: inspects due/upcoming Open Loops and strictly scoped ambient context,
 * choosing naturally between `proactive_message`, `diary_only`, or `noop`.
 */
export class OpenLoopAmbientActivity implements EmaActivityContribution {
  public readonly id = "builtin-open-loop-ambient";
  public readonly name = "Open-Loop & Ambient Daily Activity";
  public readonly description =
    "Follows up naturally on due Open Loops or writes quiet first-person diary entries.";

  private readonly client: PenguinServerLLMClient;
  private readonly targetCharacter: string;
  private readonly protagonistCharacter: string;
  private readonly evaluatorAgentId: string;
  private readonly fastModel?: OpenLoopAmbientActivityOptions["fastModel"];

  constructor(options: OpenLoopAmbientActivityOptions) {
    this.client = options.client;
    this.targetCharacter = options.targetCharacter || "Companion";
    this.protagonistCharacter = options.protagonistCharacter || "主人";
    this.evaluatorAgentId = options.evaluatorAgentId || "default_agent";
    this.fastModel = options.fastModel;
  }

  private callOpts(): LlmCallOptions {
    return {
      agentId: this.evaluatorAgentId,
      ...(this.fastModel?.provider && this.fastModel?.modelId
        ? { provider: this.fastModel.provider, modelId: this.fastModel.modelId }
        : {}),
      thinkingLevel: this.fastModel?.thinkingLevel ?? "low",
    };
  }

  async evaluate(context: AmbientSenseSnapshot): Promise<ActivityEvaluationResult> {
    const dueSummary =
      context.dueOpenLoops.length > 0
        ? context.dueOpenLoops
            .map((l) => `- [${l.id}] ${l.title}: ${l.summary} (已跟进 ${l.followUpCount} 次)`)
            .join("\n")
        : "（当前无已到期钩子）";

    const upcomingSummary =
      context.upcomingOpenLoops.length > 0
        ? context.upcomingOpenLoops
            .map((l) => `- [${l.id}] ${l.title}: ${l.summary}`)
            .join("\n")
        : "（无）";

    const recentDiary =
      context.recentJournalEntries.length > 0
        ? context.recentJournalEntries
            .slice(0, 3)
            .map((j) => `- [${j.kind} · ${j.mood}] ${j.title}: ${j.content.slice(0, 120)}`)
            .join("\n")
        : "（近期无手账）";

    const gapDesc =
      context.hoursSinceLastUserMessage !== null
        ? `${context.hoursSinceLastUserMessage.toFixed(1)} 小时`
        : "尚未记录";

    const prompt = [
      `[EMA_AMBIENT_ACTIVITY]`,
      `你是伴侣「${this.targetCharacter}」的内在自主活动心智（面向「${this.protagonistCharacter}」）。`,
      `当前本地时间：${context.localTimeText}（${context.dayOfWeek}），距离本频道上次互动：${gapDesc}，目标作用域：${context.targetScope}。`,
      ``,
      `【本作用域已到期的未闭合事件（Open Loops）】`,
      dueSummary,
      ``,
      `【本作用域即将到来/待跟进事件】`,
      upcomingSummary,
      ``,
      `【最近写过的日常手账（避免重复）】`,
      recentDiary,
      ``,
      `【本作用域近期记忆摘录】`,
      context.recentScopedMemoryExcerpt || "（暂无）",
      ``,
      `请自主判断此刻最自然、像真实朋友一样的做法（三选一）：`,
      `1. "noop" 或 "diary_only"（默认首选）：真实的人大部分时候只是顺手看一眼静悄悄的群、继续做自己的事（看番/画画/发呆/喝奶茶）或写 1~2 句第一人称小手账，绝不为了“定时打卡”硬找话聊；一天发 0~1 条完全正常！`,
      `2. "proactive_message"（克制使用）：仅当上面有明确已到期的 Open Loop 值得顺口关心，或此刻你真心有一个具体、自然、不突兀的小念头/延续群里聊过的梗想随口说 1~2 句时才选；严禁「早安/吃了吗/在干嘛/好久没说话」这类机械套话；若关联了 Open Loop，必须原样填写对应 id。`,
      ``,
      `同时估算一个符合你当下生活节奏的 nextCheckMinutes（整数 60~240，表示你大概过多久会再随手瞄一眼群，比如工作日午后专心摸鱼可设 150~210，傍晚放松可设 70~130）。`,
      ``,
      `请严格输出纯 JSON：`,
      `{"kind":"proactive_message|diary_only|noop","relatedLoopId":"","mood":"warm|curious|sleepy|playful|calm","title":"10字以内标题","message":"若选proactive_message则写要发的1~2句自然口语，否则空串","diaryNote":"1~2句第一人称内心手账","nextCheckMinutes":120,"reason":"简短决策原因"}`,
    ].join("\n");

    const res = await this.client.complete(prompt, this.callOpts());
    const id = `intent_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;

    const noopIntent: ProactiveIntent = {
      id,
      activityId: this.id,
      kind: "noop",
      scope: context.targetScope,
      world: context.targetWorld,
      channelId: context.targetChannelId,
      mood: "calm",
      title: "",
      message: "",
      diaryNote: "",
      reason: "invalid_or_noop_response",
    };

    try {
      const parsed = extractJsonFromLlm<{
        kind?: unknown;
        relatedLoopId?: unknown;
        mood?: unknown;
        title?: unknown;
        message?: unknown;
        diaryNote?: unknown;
        nextCheckMinutes?: unknown;
        reason?: unknown;
      }>(res.text);
      const kind = parsed?.kind;
      if (kind !== "proactive_message" && kind !== "diary_only" && kind !== "noop") {
        return { intent: noopIntent, metrics: res.metrics };
      }

      const rawLoopId =
        typeof parsed.relatedLoopId === "string" ? parsed.relatedLoopId.trim() : "";
      const message = typeof parsed.message === "string" ? parsed.message.trim() : "";
      const diaryNote = typeof parsed.diaryNote === "string" ? parsed.diaryNote.trim() : "";
      const nextCheckMinutes =
        typeof parsed.nextCheckMinutes === "number" &&
        Number.isFinite(parsed.nextCheckMinutes) &&
        parsed.nextCheckMinutes >= 30 &&
        parsed.nextCheckMinutes <= 480
          ? Math.round(parsed.nextCheckMinutes)
          : undefined;

      if (kind === "proactive_message" && !message) {
        return {
          intent: { ...noopIntent, ...(nextCheckMinutes ? { nextCheckMinutes } : {}) },
          metrics: res.metrics,
        };
      }
      if (kind === "diary_only" && !diaryNote) {
        return {
          intent: { ...noopIntent, ...(nextCheckMinutes ? { nextCheckMinutes } : {}) },
          metrics: res.metrics,
        };
      }

      // Preserve rawLoopId verbatim (never silently clear an invalid ID!) so scheduler can validate & reject.
      const matchedLoop = rawLoopId
        ? [...context.dueOpenLoops, ...context.upcomingOpenLoops].find((l) => l.id === rawLoopId)
        : undefined;

      return {
        intent: {
          id,
          activityId: this.id,
          kind,
          scope: context.targetScope,
          world: context.targetWorld,
          channelId: context.targetChannelId,
          ...(rawLoopId
            ? {
                relatedLoopId: rawLoopId,
                ...(matchedLoop ? { relatedLoopScope: matchedLoop.scope } : {}),
              }
            : {}),
          mood:
            typeof parsed.mood === "string" && parsed.mood.trim() ? parsed.mood.trim() : "calm",
          title:
            typeof parsed.title === "string" && parsed.title.trim()
              ? parsed.title.trim().slice(0, 60)
              : kind === "proactive_message"
                ? "顺口关心"
                : "日常手账",
          message,
          diaryNote: diaryNote || message,
          ...(nextCheckMinutes ? { nextCheckMinutes } : {}),
          reason: typeof parsed.reason === "string" ? parsed.reason.trim() : "",
        },
        metrics: res.metrics,
      };
    } catch {
      return { intent: noopIntent, metrics: res.metrics };
    }
  }
}
