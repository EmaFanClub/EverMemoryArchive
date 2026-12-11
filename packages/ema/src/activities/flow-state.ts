/**
 * @prism-shadow/ema - Dual-Mode Conversation Flow State Machine (Ambient ↔ Live Flow)
 *
 * Tracks per-route conversational cadence so the companion knows objectively whether she is in:
 * - `AMBIENT`: asynchronous drip (hours apart, casual single check-in)
 * - `WARMING_UP`: user just broke silence or replied once
 * - `LIVE_FLOW`: active synchronous back-and-forth (rapid replies, multi-turn rhythm; unlocks
 *   `@`-free QQ observer follow-ups and natural 1-2 bubble banter)
 * - `COOLDOWN`: user signaled going busy / goodnight (graceful close, zero nagging)
 */

export type ConversationFlowMode = "AMBIENT" | "WARMING_UP" | "LIVE_FLOW" | "COOLDOWN";

export type EngagementSignal = "high" | "medium" | "low" | "closing";

export interface ConversationFlowSnapshot {
  world: string;
  channelId: string;
  mode: ConversationFlowMode;
  turnsInBurst: number;
  lastUserAtMs: number | null;
  lastCompanionAtMs: number | null;
  lastUserReplyLatencySec: number | null;
  liveFlowRemainingSec: number;
  engagement: EngagementSignal;
  consecutiveCompanionQuestions: number;
}

interface FlowRouteState {
  world: string;
  channelId: string;
  mode: ConversationFlowMode;
  turnsInBurst: number;
  lastUserAtMs: number | null;
  lastCompanionAtMs: number | null;
  lastUserReplyLatencyMs: number | null;
  liveFlowUntilMs: number;
  cooldownUntilMs: number;
  consecutiveCompanionQuestions: number;
}

const CLOSING_CUE_RE =
  /(晚安|去睡了|睡啦|先去忙|去忙了|忙去了|回头聊|下次聊|拜拜|先撤了|先下了|我去吃饭|去洗澡)/i;
const LOW_ENERGY_RE = /^(?:嗯+|哦+|好|好的|行|ok|嗯嗯|噢|哦哦|好吧|行吧)[。.~!！]?$/i;
const QUESTION_ENDING_RE = /[?？][」”"）)~～!！\s]*$/;

export class EmaConversationFlowTracker {
  private readonly routes = new Map<string, FlowRouteState>();
  private readonly liveFlowWindowMs: number;
  private readonly burstResetGapMs: number;
  private readonly cooldownDurationMs: number;

  constructor(options?: {
    liveFlowWindowMs?: number;
    burstResetGapMs?: number;
    cooldownDurationMs?: number;
  }) {
    this.liveFlowWindowMs = Math.max(60_000, options?.liveFlowWindowMs ?? 8 * 60_000);
    this.burstResetGapMs = Math.max(120_000, options?.burstResetGapMs ?? 20 * 60_000);
    this.cooldownDurationMs = Math.max(60_000, options?.cooldownDurationMs ?? 30 * 60_000);
  }

  private keyOf(world: string, channelId: string): string {
    return `${world}::${channelId}`;
  }

  private getOrInit(world: string, channelId: string): FlowRouteState {
    const key = this.keyOf(world, channelId);
    let st = this.routes.get(key);
    if (!st) {
      st = {
        world,
        channelId,
        mode: "AMBIENT",
        turnsInBurst: 0,
        lastUserAtMs: null,
        lastCompanionAtMs: null,
        lastUserReplyLatencyMs: null,
        liveFlowUntilMs: 0,
        cooldownUntilMs: 0,
        consecutiveCompanionQuestions: 0,
      };
      this.routes.set(key, st);
    }
    return st;
  }

  recordUserTurn(input: {
    world: string;
    channelId: string;
    text?: string;
    nowMs?: number;
  }): ConversationFlowSnapshot {
    const nowMs = input.nowMs ?? Date.now();
    const st = this.getOrInit(input.world, input.channelId);
    const trimmed = (input.text || "").trim();

    // Measure reply latency if companion spoke before this user message within 30 min
    if (
      st.lastCompanionAtMs !== null &&
      nowMs >= st.lastCompanionAtMs &&
      nowMs - st.lastCompanionAtMs <= 30 * 60_000 &&
      (st.lastUserAtMs === null || st.lastCompanionAtMs >= st.lastUserAtMs)
    ) {
      st.lastUserReplyLatencyMs = nowMs - st.lastCompanionAtMs;
    } else if (st.lastUserAtMs !== null && nowMs - st.lastUserAtMs > this.burstResetGapMs) {
      st.lastUserReplyLatencyMs = null;
    }

    const gapSinceLastUser = st.lastUserAtMs !== null ? nowMs - st.lastUserAtMs : Infinity;
    const gapSinceLastCompanion = st.lastCompanionAtMs !== null ? nowMs - st.lastCompanionAtMs : Infinity;
    if (gapSinceLastUser > this.burstResetGapMs) {
      st.turnsInBurst = 1;
      if (gapSinceLastCompanion > this.burstResetGapMs) {
        st.consecutiveCompanionQuestions = 0;
      }
    } else {
      st.turnsInBurst += 1;
    }
    st.lastUserAtMs = nowMs;

    if (trimmed && CLOSING_CUE_RE.test(trimmed)) {
      st.mode = "COOLDOWN";
      st.liveFlowUntilMs = 0;
      st.cooldownUntilMs = nowMs + this.cooldownDurationMs;
    } else if (
      st.turnsInBurst >= 2 ||
      (st.lastUserReplyLatencyMs !== null && st.lastUserReplyLatencyMs <= 3 * 60_000)
    ) {
      st.mode = "LIVE_FLOW";
      st.liveFlowUntilMs = nowMs + this.liveFlowWindowMs;
      st.cooldownUntilMs = 0;
    } else {
      st.mode = "WARMING_UP";
      st.liveFlowUntilMs = nowMs + this.liveFlowWindowMs;
      st.cooldownUntilMs = 0;
    }

    return this.buildSnapshot(st, nowMs, trimmed);
  }

  recordCompanionTurn(input: {
    world: string;
    channelId: string;
    text?: string;
    texts?: readonly string[];
    nowMs?: number;
  }): ConversationFlowSnapshot {
    const nowMs = input.nowMs ?? Date.now();
    const st = this.getOrInit(input.world, input.channelId);
    if (
      st.lastCompanionAtMs !== null &&
      nowMs - st.lastCompanionAtMs > this.burstResetGapMs &&
      (st.lastUserAtMs === null || nowMs - st.lastUserAtMs > this.burstResetGapMs)
    ) {
      st.consecutiveCompanionQuestions = 0;
    }
    st.lastCompanionAtMs = nowMs;
    if (st.mode === "WARMING_UP" || st.mode === "LIVE_FLOW") {
      st.liveFlowUntilMs = Math.max(st.liveFlowUntilMs, nowMs + this.liveFlowWindowMs);
    }

    const candidates: string[] = [];
    if (Array.isArray(input.texts)) {
      for (const item of input.texts) {
        const trimmed = typeof item === "string" ? item.trim() : "";
        if (trimmed) candidates.push(trimmed);
      }
    } else if (typeof input.text === "string") {
      const trimmed = input.text.trim();
      if (trimmed) candidates.push(trimmed);
    }

    if (candidates.length > 0) {
      const lastBubble = candidates[candidates.length - 1];
      if (QUESTION_ENDING_RE.test(lastBubble)) {
        st.consecutiveCompanionQuestions += 1;
      } else {
        st.consecutiveCompanionQuestions = 0;
      }
    } else if (Array.isArray(input.texts) || typeof input.text === "string") {
      st.consecutiveCompanionQuestions = 0;
    }

    return this.buildSnapshot(st, nowMs);
  }

  getSnapshot(world: string, channelId: string, nowMs = Date.now()): ConversationFlowSnapshot {
    const st = this.getOrInit(world, channelId);
    return this.buildSnapshot(st, nowMs);
  }

  resetChannel(world: string, channelId: string): void {
    this.routes.delete(this.keyOf(world, channelId));
  }

  private buildSnapshot(
    st: FlowRouteState,
    nowMs: number,
    latestUserText = "",
  ): ConversationFlowSnapshot {
    let mode: ConversationFlowMode = st.mode;
    let timedOutToAmbient = false;
    if (mode === "COOLDOWN" && nowMs >= st.cooldownUntilMs) {
      mode = "AMBIENT";
      timedOutToAmbient = true;
    } else if ((mode === "LIVE_FLOW" || mode === "WARMING_UP") && nowMs > st.liveFlowUntilMs) {
      mode = "AMBIENT";
      timedOutToAmbient = true;
    }
    const staleAmbient =
      mode === "AMBIENT" &&
      st.lastCompanionAtMs !== null &&
      nowMs - st.lastCompanionAtMs > this.burstResetGapMs &&
      (st.lastUserAtMs === null || nowMs - st.lastUserAtMs > this.burstResetGapMs);
    const consecutiveCompanionQuestions =
      timedOutToAmbient || staleAmbient ? 0 : st.consecutiveCompanionQuestions;

    const latencySec =
      st.lastUserReplyLatencyMs !== null ? Math.round(st.lastUserReplyLatencyMs / 1000) : null;
    const liveFlowRemainingSec =
      mode === "LIVE_FLOW" || mode === "WARMING_UP"
        ? Math.max(0, Math.round((st.liveFlowUntilMs - nowMs) / 1000))
        : 0;

    let engagement: EngagementSignal = "medium";
    if (mode === "COOLDOWN") {
      engagement = "closing";
    } else if (latestUserText && LOW_ENERGY_RE.test(latestUserText) && (latencySec === null || latencySec > 180)) {
      engagement = "low";
    } else if (
      mode === "LIVE_FLOW" &&
      (st.turnsInBurst >= 3 || (latencySec !== null && latencySec <= 90))
    ) {
      engagement = "high";
    } else if (mode === "AMBIENT") {
      engagement = "low";
    }

    return {
      world: st.world,
      channelId: st.channelId,
      mode,
      turnsInBurst: mode === "AMBIENT" ? 0 : st.turnsInBurst,
      lastUserAtMs: st.lastUserAtMs,
      lastCompanionAtMs: st.lastCompanionAtMs,
      lastUserReplyLatencySec: latencySec,
      liveFlowRemainingSec,
      engagement,
      consecutiveCompanionQuestions,
    };
  }
}

export function formatFlowStateXml(snap: ConversationFlowSnapshot): string {
  const questionThrottle =
    snap.consecutiveCompanionQuestions >= 1 ||
    snap.mode === "COOLDOWN" ||
    snap.engagement === "low"
      ? "avoid_closing_question"
      : "allow_light_topic";
  const attrs = [
    `mode="${snap.mode}"`,
    `turnsInBurst="${snap.turnsInBurst}"`,
    `engagement="${snap.engagement}"`,
    `consecutiveQuestions="${snap.consecutiveCompanionQuestions}"`,
    `questionThrottle="${questionThrottle}"`,
    ...(snap.lastUserReplyLatencySec !== null
      ? [`userReplyLatencySec="${snap.lastUserReplyLatencySec}"`]
      : []),
    ...(snap.liveFlowRemainingSec > 0
      ? [`liveFlowRemainingSec="${snap.liveFlowRemainingSec}"`]
      : []),
  ];
  return `<FlowState ${attrs.join(" ")} />`;
}
