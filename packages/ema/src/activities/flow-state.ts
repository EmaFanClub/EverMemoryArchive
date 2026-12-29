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
}

type Route = Pick<ConversationFlowSnapshot, "world" | "channelId">;
type Turn = Route & { nowMs?: number };

// Facts for assisted dialogue only. No independent clock or attention decision.
interface FlowRouteState {
  lastUserAtMs: number | null;
  lastCompanionAtMs: number | null;
  latencyMs: number | null;
  turns: number;
  closing: boolean;
  until: number;
}

const CLOSING_CUE_RE =
  /(晚安|去睡了|睡啦|先去忙|去忙了|忙去了|回头聊|下次聊|拜拜|先撤了|先下了|我去吃饭|去洗澡)/i;
const LOW_ENERGY_RE = /^(?:嗯+|哦+|好|好的|行|ok|嗯嗯|噢|哦哦|好吧|行吧)[。.~!！]?$/i;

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

  private route({ world, channelId }: Route): FlowRouteState {
    const key = JSON.stringify([world, channelId]);
    let state = this.routes.get(key);
    if (!state) {
      state = {
        lastUserAtMs: null, lastCompanionAtMs: null, latencyMs: null,
        turns: 0, closing: false, until: 0,
      };
      this.routes.set(key, state);
    }
    return state;
  }

  recordUserTurn(input: Turn & { text?: string }): ConversationFlowSnapshot {
    const now = input.nowMs ?? Date.now();
    const state = this.route(input);
    const { lastUserAtMs: user, lastCompanionAtMs: companion } = state;
    const reset = user === null || now - user > this.burstResetGapMs;
    if (companion !== null && (user === null || companion >= user) && now >= companion && now - companion <= 30 * 60_000) {
      state.latencyMs = now - companion;
    } else if (reset) {
      state.latencyMs = null;
    }
    const text = input.text?.trim() ?? "";
    state.turns = reset ? 1 : state.turns + 1;
    state.lastUserAtMs = now;
    state.closing = CLOSING_CUE_RE.test(text);
    state.until = now + (state.closing ? this.cooldownDurationMs : this.liveFlowWindowMs);
    return this.snapshot(input, state, now, text);
  }

  recordCompanionTurn(input: Turn): ConversationFlowSnapshot {
    const now = input.nowMs ?? Date.now();
    const state = this.route(input);
    state.lastCompanionAtMs = now;
    if (!state.closing && state.lastUserAtMs !== null) {
      state.until = Math.max(state.until, now + this.liveFlowWindowMs);
    }
    return this.snapshot(input, state, now);
  }

  getSnapshot(world: string, channelId: string, nowMs = Date.now()): ConversationFlowSnapshot {
    const route = { world, channelId };
    return this.snapshot(route, this.route(route), nowMs);
  }

  private snapshot({ world, channelId }: Route, state: FlowRouteState, now: number, text = ""): ConversationFlowSnapshot {
    const { lastUserAtMs, lastCompanionAtMs, latencyMs, turns, closing, until } = state;
    const latency = latencyMs === null ? null : Math.round(latencyMs / 1000);
    const active = !closing && lastUserAtMs !== null && now <= until;
    let mode: ConversationFlowMode = "AMBIENT";
    if (closing && now < until) mode = "COOLDOWN";
    if (active) mode = turns >= 2 || (latencyMs ?? Infinity) <= 180_000 ? "LIVE_FLOW" : "WARMING_UP";

    let engagement: EngagementSignal = "medium";
    if (mode === "COOLDOWN") engagement = "closing";
    else if (!active || (LOW_ENERGY_RE.test(text) && (latency ?? Infinity) > 180)) engagement = "low";
    else if (mode === "LIVE_FLOW" && (turns >= 3 || (latency ?? Infinity) <= 90)) engagement = "high";

    return {
      world, channelId, mode, turnsInBurst: mode === "AMBIENT" ? 0 : turns,
      lastUserAtMs, lastCompanionAtMs, lastUserReplyLatencySec: latency,
      liveFlowRemainingSec: active ? Math.round((until - now) / 1000) : 0,
      engagement,
    };
  }
}

export function formatFlowStateXml(snap: ConversationFlowSnapshot): string {
  const attrs = [`mode="${snap.mode}"`, `turnsInBurst="${snap.turnsInBurst}"`, `engagement="${snap.engagement}"`];
  if (snap.lastUserReplyLatencySec !== null) attrs.push(`userReplyLatencySec="${snap.lastUserReplyLatencySec}"`);
  if (snap.liveFlowRemainingSec > 0) attrs.push(`liveFlowRemainingSec="${snap.liveFlowRemainingSec}"`);
  return `<FlowState ${attrs.join(" ")} />`;
}
