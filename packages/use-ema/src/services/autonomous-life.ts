import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  PenguinServerLLMClient,
  DEFAULT_QUIET_POLICY,
  ensureEmaGlobalConfig,
  getLocalTimeParts,
  getOrCreateSharedWorldHub,
  isMinuteInQuietHours,
  validateQuietPolicyConfig,
  type EmaMicroDreamCoordinator,
  type QuietPolicyConfig,
  type AllowedTransition,
  type CommitReceipt,
  type DailyPlanRecord,
  type DeliverIntentOutcome,
  type EmaGlobalConfig,
  type EvaluateProactiveCandidatesResult,
  type KernelCommittedEvent,
  type KernelKnowledgeEntry,
  type KernelSnapshot,
  type ProactiveCandidateRecord,
  type ProactiveIntent,
  type SharedWorldHub,
  type WorldObject,
} from "@prism-shadow/EverMemoryArchive";
import {
  assertSafeId,
  getAgentStateDir,
  getDataRootOverride,
  getPersonasDir,
  resolveEmaConfig,
  warnNonFatal,
  type UseEmaRuntimeOptions,
  type WorkbenchHost,
} from "../shared.js";
import { getOrCreateKernelStore } from "../routes/kernel-world.js";
import { recordSessionBudgetSpend } from "./budget-ledger.js";
import {
  ensureRegisteredPenguinAgent,
  getPersonaChatState,
  parseCompanionChatReply,
  writeChatSessionAtomic,
} from "./chat-session.js";
import { resolveEffectivePersonaLightModel, resolvePenguinServerConnection } from "./model-catalog.js";
import { getPersona } from "./persona-store.js";
import { deliverProactiveIntentToWorld, readStoredSleepScheduleOverride } from "./world-dispatch.js";

export interface AutonomousWorldChoiceInput {
  actionId: string;
  targetLocationId?: string;
  targetObjectId?: string;
  goalId?: string;
  note?: string;
}

export interface RunAutonomousWorldCycleOptions {
  personasDir?: string;
  globalCfg?: EmaGlobalConfig;
  runtime?: UseEmaRuntimeOptions;
  host?: WorkbenchHost;
  provider?: string;
  modelId?: string;
  projectId?: string;
  cycleKey?: string;
  explicitChoices?: ReadonlyArray<AutonomousWorldChoiceInput>;
}

export interface RunAutonomousWorldCycleResult {
  ok: boolean;
  personaId: string;
  cycleId: string;
  choicesApplied: number;
  authorityDelta: number;
  reasonCode?: string;
  receipts: CommitReceipt[];
  snapshot: KernelSnapshot;
}

export interface TriggerProactiveWorldShareOptions {
  personasDir?: string;
  globalCfg?: EmaGlobalConfig;
  runtime?: UseEmaRuntimeOptions;
  worldHub?: SharedWorldHub;
  host?: WorkbenchHost;
  provider?: string;
  modelId?: string;
  projectId?: string;
  channelId?: string;
  force?: boolean;
  naturalKey?: string;
  explicitMessage?: string;
  shadowOnly?: boolean;
  isQuietHours?: boolean;
  nowMs?: number;
}

export interface TriggerProactiveWorldShareResult {
  status: "delivered" | "abstained" | "no_candidate" | "no_channel" | "shadow" | "failed";
  reason?: string;
  channelId?: string;
  message?: string;
  delivery?: DeliverIntentOutcome;
  eventsUsed?: KernelCommittedEvent[];
  evaluation?: EvaluateProactiveCandidatesResult;
  admittedCandidate?: ProactiveCandidateRecord | null;
}

function resolveEffectiveConfig(options?: {
  personasDir?: string;
  globalCfg?: EmaGlobalConfig;
  runtime?: UseEmaRuntimeOptions;
}): { effectiveCfg: EmaGlobalConfig; personasDir: string } {
  if (options?.globalCfg) {
    return {
      effectiveCfg: options.globalCfg,
      personasDir: options.personasDir ?? options.globalCfg.personasDir,
    };
  }
  const effectiveCfg = options?.runtime
    ? resolveEmaConfig({
        ...options.runtime,
        personasDir: options.personasDir ?? options.runtime.personasDir,
      })
    : ensureEmaGlobalConfig({
        dataRoot: getDataRootOverride() ?? undefined,
        personasDir: options?.personasDir,
      });
  return {
    effectiveCfg,
    personasDir: options?.personasDir ?? effectiveCfg.personasDir,
  };
}

function buildL2ActorPolicyPrompt(options: {
  charName: string;
  manifestXml: string;
  allowedTransitions: ReadonlyArray<AllowedTransition>;
}): string {
  const transitionsText = options.allowedTransitions
    .map((t) => {
      const targetPart = t.targetLocationId
        ? ` targetLocationId="${t.targetLocationId}"`
        : t.targetObjectId
          ? ` targetObjectId="${t.targetObjectId}"`
          : "";
      return `- actionId="${t.actionId}" (${t.kind}${targetPart}): ${t.label}`;
    })
    .join("\n");

  return [
    `## L2 自主世界决策（仅限白名单动作）`,
    `你是「${options.charName}」。现在处于无人对话的空闲自主时间，你可以决定自己在当前真实世界中的下一步行动，或选择休息/暂不行动。`,
    ``,
    options.manifestXml,
    ``,
    `### 允许执行的候选动作白名单（AllowedTransitions）`,
    transitionsText,
    ``,
    `### 严格约束`,
    `1. 只能从上方 AllowedTransitions 白名单中选择 1 至 2 个连续动作，严禁自造白名单之外的 actionId 或地点 ID。`,
    `2. 若决定休息或暂不行动，请选择 "action:rest" 或 "action:no_action"。`,
    `3. 若选择 interact:* 或 evolve:*，请在 note 中用简短自然中文描述你对该物件/角落的具体操作或变化（<= 60 字，勿包含内部 ID）。`,
    `4. 严格只输出如下 JSON（不要输出解释文字或多余字段）：`,
    `{"choices":[{"actionId":"...","targetLocationId":"...","note":"..."}]}`,
  ].join("\n");
}

function parseModelAutonomousChoices(rawText: string): AutonomousWorldChoiceInput[] | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  const candidates: string[] = [trimmed];
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch?.[1]) {
    candidates.push(fenceMatch[1].trim());
  }
  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    candidates.push(trimmed.slice(firstBrace, lastBrace + 1));
  }

  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate) as unknown;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) continue;
      const rawChoices = (parsed as { choices?: unknown }).choices;
      if (!Array.isArray(rawChoices) || rawChoices.length === 0) continue;

      const out: AutonomousWorldChoiceInput[] = [];
      let valid = true;
      for (const item of rawChoices.slice(0, 2)) {
        if (!item || typeof item !== "object" || Array.isArray(item)) {
          valid = false;
          break;
        }
        const rec = item as Record<string, unknown>;
        if (typeof rec.actionId !== "string" || !rec.actionId.trim()) {
          valid = false;
          break;
        }
        out.push({
          actionId: rec.actionId.trim(),
          ...(typeof rec.targetLocationId === "string" && rec.targetLocationId.trim()
            ? { targetLocationId: rec.targetLocationId.trim() }
            : {}),
          ...(typeof rec.targetObjectId === "string" && rec.targetObjectId.trim()
            ? { targetObjectId: rec.targetObjectId.trim() }
            : {}),
          ...(typeof rec.goalId === "string" && rec.goalId.trim()
            ? { goalId: rec.goalId.trim() }
            : {}),
          ...(typeof rec.note === "string" && rec.note.trim() ? { note: rec.note.trim() } : {}),
        });
      }
      if (valid && out.length > 0) {
        return out;
      }
    } catch {
      // try next candidate
    }
  }
  return null;
}

async function runHostPrompt(
  host: WorkbenchHost,
  agentId: string,
  prompt: string,
): Promise<string> {
  if (!host.createSession || !host.run || !host.sessionResult) {
    throw new Error("WorkbenchHost does not support session execution.");
  }
  const created = await host.createSession({ agentId });
  await host.run(created.sessionId, [{ text: prompt }]);
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    const res = await host.sessionResult(created.sessionId);
    if (res.status === "completed") {
      return res.text || "";
    }
    if (res.status === "failed") {
      throw new Error(res.error || "Host session failed.");
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error("Host session timed out waiting for completion.");
}

async function invokeActorSessionText(options: {
  safeId: string;
  charName: string;
  personasDir: string;
  effectiveCfg: EmaGlobalConfig;
  runtime?: UseEmaRuntimeOptions;
  host?: WorkbenchHost;
  provider?: string;
  modelId?: string;
  projectId?: string;
  prompt: string;
  sessionTitle: string;
  budgetTrack: "essential" | "leisure";
  budgetSummary: string;
}): Promise<{ text: string; provider?: string; modelId?: string }> {
  const {
    safeId,
    charName,
    personasDir,
    effectiveCfg,
    runtime,
    host,
    projectId = "default_project",
    prompt,
    sessionTitle,
    budgetTrack,
    budgetSummary,
  } = options;
  const chat = getPersonaChatState(safeId, personasDir);

  if (host?.createSession && host?.run && host?.sessionResult) {
    const text = await runHostPrompt(host, chat.agentId, prompt);
    recordSessionBudgetSpend({
      personaId: safeId,
      personasDir,
      track: budgetTrack,
      category: "world_proactive",
      world: "qqbot",
      provider: options.provider,
      model: options.modelId,
      summary: budgetSummary,
      trigger: "idle_wakeup",
    });
    return { text, provider: options.provider, modelId: options.modelId };
  }

  await ensureRegisteredPenguinAgent(
    safeId,
    charName,
    personasDir,
    effectiveCfg,
    runtime,
    projectId,
  );
  const { baseUrl, token } = resolvePenguinServerConnection(runtime?.dataRoot ?? getDataRootOverride() ?? undefined);

  const resolvedModel = await resolveEffectivePersonaLightModel(
    safeId,
    personasDir,
    runtime,
    projectId,
    { provider: options.provider, modelId: options.modelId },
  );
  let provider = resolvedModel.provider;
  let modelId = resolvedModel.modelId;

  const client = new PenguinServerLLMClient({ baseUrl, token, projectId });
  const res = await client.runInPersistentSession(prompt, {
    sessionId: undefined,
    agentId: chat.agentId,
    projectId,
    provider,
    modelId,
    approvalMode: "deny-all",
    thinkingLevel: "low",
    title: sessionTitle,
  });

  if (res.provider && res.modelId) {
    provider = res.provider;
    modelId = res.modelId;
  }

  // Keep autonomous/proactive task sessions isolated from chat.worldRouteSessionId so live QQ/Studio turns never collide (409) or inherit deny-all.

  recordSessionBudgetSpend({
    personaId: safeId,
    personasDir,
    track: budgetTrack,
    category: "world_proactive",
    world: "qqbot",
    provider,
    model: modelId,
    metrics: {
      promptTokens: res.metrics?.promptTokens,
      cachedTokens: res.metrics?.cachedTokens,
      responseTokens: res.metrics?.responseTokens,
      costUsd: res.metrics?.costUsd,
    },
    summary: budgetSummary,
    trigger: "idle_wakeup",
  });

  return { text: res.text || "", provider, modelId };
}

/**
 * L2 Autonomous World Cycle:
 * Computes a deterministic DecisionOpportunity, optionally asks the persona's Penguin Agent
 * Session to choose 1–2 allowed transitions (or executes `explicitChoices` in deterministic tests),
 * validates every choice against `AllowedTransitionSet`, and applies them sequentially via
 * `kernelStore.submitIntent`.
 */


export interface LifeRhythmConfig {
  enabled: boolean;
  minIntervalMinutes: number;
  maxIntervalMinutes: number;
}

export const DEFAULT_LIFE_RHYTHM: LifeRhythmConfig = {
  enabled: true,
  minIntervalMinutes: 3,
  maxIntervalMinutes: 5,
};

const lifeReschedulers = new Map<string, (triggerNow?: boolean) => Promise<void> | void>();

export function registerLifeRhythmRescheduler(
  personaId: string,
  fn: (triggerNow?: boolean) => Promise<void> | void,
): void {
  lifeReschedulers.set(personaId, fn);
}

export function unregisterLifeRhythmRescheduler(personaId: string): void {
  lifeReschedulers.delete(personaId);
}

export function getLifeRhythmRescheduler(personaId: string) {
  return lifeReschedulers.get(personaId);
}

export function readPersonaLifeRhythmConfig(
  personaId: string,
  globalCfg: EmaGlobalConfig,
): LifeRhythmConfig {
  const safeId = assertSafeId(personaId, "personaId");
  try {
    const store = getOrCreateKernelStore(globalCfg);
    const raw = store.getMeta(`life_rhythm:${safeId}`);
    if (!raw) return { ...DEFAULT_LIFE_RHYTHM };
    const parsed = JSON.parse(raw) as Partial<LifeRhythmConfig>;
    const min =
      typeof parsed.minIntervalMinutes === "number" && Number.isFinite(parsed.minIntervalMinutes)
        ? Math.max(1, Math.min(120, Math.round(parsed.minIntervalMinutes)))
        : DEFAULT_LIFE_RHYTHM.minIntervalMinutes;
    const max =
      typeof parsed.maxIntervalMinutes === "number" && Number.isFinite(parsed.maxIntervalMinutes)
        ? Math.max(min, Math.min(180, Math.round(parsed.maxIntervalMinutes)))
        : Math.max(min, DEFAULT_LIFE_RHYTHM.maxIntervalMinutes);
    return {
      enabled: parsed.enabled !== false,
      minIntervalMinutes: min,
      maxIntervalMinutes: max,
    };
  } catch {
    return { ...DEFAULT_LIFE_RHYTHM };
  }
}

export function savePersonaLifeRhythmConfig(
  personaId: string,
  globalCfg: EmaGlobalConfig,
  patch: Partial<LifeRhythmConfig>,
): LifeRhythmConfig {
  const safeId = assertSafeId(personaId, "personaId");
  const prev = readPersonaLifeRhythmConfig(safeId, globalCfg);
  const min =
    typeof patch.minIntervalMinutes === "number" && Number.isFinite(patch.minIntervalMinutes)
      ? Math.max(1, Math.min(120, Math.round(patch.minIntervalMinutes)))
      : prev.minIntervalMinutes;
  const max =
    typeof patch.maxIntervalMinutes === "number" && Number.isFinite(patch.maxIntervalMinutes)
      ? Math.max(min, Math.min(180, Math.round(patch.maxIntervalMinutes)))
      : Math.max(min, prev.maxIntervalMinutes);
  const next: LifeRhythmConfig = {
    enabled: patch.enabled !== undefined ? Boolean(patch.enabled) : prev.enabled,
    minIntervalMinutes: min,
    maxIntervalMinutes: max,
  };
  const store = getOrCreateKernelStore(globalCfg);
  store.setMeta(`life_rhythm:${safeId}`, JSON.stringify(next));
  return next;
}

const OBJECT_NATURAL_NOTES: Record<string, string[]> = {
  "obj:window-plant": ["给窗台绿植浇了一点清水，叶片显得很精神。", "轻轻擦拭了窗台绿植的叶子，查看了一下土壤湿度。"],
  "obj:piano": ["打开琴盖轻轻弹了一小段温柔的旋律。", "仔细擦了擦旧钢琴的黑白琴键。"],
  "obj:short-story-book": ["翻开书桌上的短篇小说集读了新的一章。", "给短篇集换了个舒服的书签位置。"],
  "obj:journal-book": ["翻开牛皮纸手账本记下了一句随想。", "整理了一下手账本里的零碎便签。"],
  "obj:desk-lamp": ["调节了一下台灯角度，让桌面光线更柔和。"],
  "obj:tea-set": ["把陶瓷茶具烫洗温热，泡了一壶清香的热茶。"],
  "obj:dessert-plate": ["往小点心盘里摆了几块小饼干。"],
  "obj:rattan-chair": ["坐在阳台藤椅上吹了会儿微风，看看街区景色。"],
  "obj:wind-chime": ["听着屋檐下的玻璃风铃随风清脆作响。"],
  "obj:lighthouse-vane": ["仰头看了看夜光风向标今天指向的方向。"],
  "obj:square-bench": ["拂去广场长椅上的几片落叶，坐下小憩片刻。"],
  "obj:new-books-shelf": ["在街角书店新书展示台前挑选感兴趣的新书目录。"],
  "obj:bookstore-board": ["认真读了读店长手写留言板上的本周推荐语。"],
};

export function performDeterministicLifeStep(
  personaId: string,
  options: {
    globalCfg: EmaGlobalConfig;
    personasDir: string;
    nowMs?: number;
    ignoreQuietHours?: boolean;
    random?: () => number;
  },
): {
  ok: boolean;
  reason: string;
  receipt?: CommitReceipt;
  snapshot: KernelSnapshot;
} {
  const safeId = assertSafeId(personaId, "personaId");
  const nowMs = options.nowMs ?? Date.now();
  const store = getOrCreateKernelStore(options.globalCfg);
  const presence = store.ensurePresence(safeId);
  const disabledMarker = path.join(getAgentStateDir(safeId, options.globalCfg), ".ema_disabled");
  if (!presence.enabled || fs.existsSync(disabledMarker)) {
    return { ok: false, reason: "ACTOR_DISABLED_FAIL_CLOSED", snapshot: store.getSnapshot(safeId) };
  }
  if (presence.posture === "sleeping") {
    return { ok: false, reason: "ACTOR_SLEEPING_LOCKED", snapshot: store.getSnapshot(safeId) };
  }
  if (store.isKillSwitchDisabled("autonomous_cycle")) {
    return { ok: false, reason: "KILL_SWITCH_ACTIVE:autonomous_cycle", snapshot: store.getSnapshot(safeId) };
  }
  const sleepPolicy = resolveEffectivePersonaSleepPolicy(safeId, options.globalCfg);
  const { minuteOfDay } = getLocalTimeParts(nowMs, sleepPolicy.timeZone);
  if (
    !options.ignoreQuietHours &&
    isMinuteInQuietHours(minuteOfDay, sleepPolicy.quietHoursStartMinute, sleepPolicy.quietHoursEndMinute)
  ) {
    return { ok: false, reason: "QUIET_HOURS_ACTIVE", snapshot: store.getSnapshot(safeId) };
  }

  const opp = store.computeDecisionOpportunity(safeId);
  const recentSummaries = new Set(
    store
      .getSnapshot(safeId)
      .recentEvents.slice(0, 3)
      .map((e) => e.summary),
  );
  const rand = options.random ?? Math.random;

  const moveChoices = opp.allowedTransitions.filter((t) => t.kind === "move" && t.targetLocationId);
  const interactChoices = opp.allowedTransitions.filter((t) => t.kind === "interact" && t.targetObjectId);
  const activityChoices = opp.allowedTransitions.filter(
    (t) =>
      t.kind === "activity" &&
      t.actionId !== "action:sleep" &&
      t.actionId !== "action:wake_up" &&
      t.actionId !== "action:no_action",
  );

  // Bias toward varied exploration: ~45% move if in same spot or ~55% interact/activity
  let picked: AllowedTransition | undefined;
  const roll = rand();
  const localPool = [...interactChoices, ...activityChoices];
  if (localPool.length > 0 && (roll < 0.6 || moveChoices.length === 0)) {
    const freshLocal = localPool.filter((c) => !recentSummaries.has(c.label));
    const pool = freshLocal.length > 0 ? freshLocal : localPool;
    picked = pool[Math.floor(rand() * pool.length) % pool.length];
  } else if (moveChoices.length > 0) {
    const placeNameById = new Map(store.listPlaces().map((pl) => [pl.placeId, pl.name]));
    const freshMoves = moveChoices.filter(
      (c) => !recentSummaries.has(`移动至「${placeNameById.get(c.targetLocationId!) || c.targetLocationId}」`),
    );
    const pool = freshMoves.length > 0 ? freshMoves : moveChoices;
    picked = pool[Math.floor(rand() * pool.length) % pool.length];
  }
  if (!picked) {
    return { ok: false, reason: "NO_TRANSITION_AVAILABLE", snapshot: store.getSnapshot(safeId) };
  }

  let note: string | undefined;
  if (picked.kind === "interact" && picked.targetObjectId) {
    const notes = OBJECT_NATURAL_NOTES[picked.targetObjectId];
    if (notes && notes.length > 0) {
      note = notes[Math.floor(rand() * notes.length) % notes.length];
    } else {
      note = `随手照料了一下「${picked.label.replace(/^与「|」互动.*$/g, "")}」。`;
    }
  }

  const receipt = store.submitIntent({
    personaId: safeId,
    actionId: picked.actionId,
    targetLocationId: picked.targetLocationId,
    idempotencyKey: `life-step:${safeId}:${nowMs}:${crypto.randomBytes(2).toString("hex")}`,
    expectedFactToken: opp.factToken,
    ...(note ? { note } : {}),
  });

  return {
    ok: receipt.accepted,
    reason: receipt.reasonCode,
    receipt,
    snapshot: store.getSnapshot(safeId),
  };
}


const inFlightDailyPlans = new Map<string, Promise<DailyPlanRecord | null>>();

function parseTimeToMinute(raw: unknown, fallbackMinute: number): number {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return Math.max(0, Math.min(1439, Math.round(raw)));
  }
  if (typeof raw === "string") {
    const m = /^(\d{1,2}):(\d{2})$/.exec(raw.trim());
    if (m) {
      const hh = Number(m[1]);
      const mm = Number(m[2]);
      if (hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59) return hh * 60 + mm;
    }
  }
  return fallbackMinute;
}

function buildFallbackDailyPlanItems(
  store: ReturnType<typeof getOrCreateKernelStore>,
  quietEndMin: number,
  quietStartMin: number,
): Array<{ scheduledMinute: number; placeId: string; actionId: string; note: string }> {
  const startBase = Math.max(quietEndMin + 30, 8 * 60);
  const endBound = quietStartMin > startBase ? quietStartMin - 30 : 22 * 60;
  const slots = [
    { offset: 0, placeId: "kitchen", actionId: "action:brew_tea", note: "清晨起床先泡一杯暖胃热茶，开启美好一天" },
    { offset: 90, placeId: "study-desk", actionId: "action:journal", note: "坐在书桌前在牛皮纸手账本上记录今日想法" },
    { offset: 180, placeId: "home-living-room", actionId: "interact:obj:window-plant", note: "给客厅窗台的绿植浇水松土" },
    { offset: 300, placeId: "lighthouse-square", actionId: "interact:obj:lighthouse-vane", note: "下午去灯塔广场散散步，抬头看看夜光风向标" },
    { offset: 420, placeId: "bookshop", actionId: "interact:obj:new-books-shelf", note: "逛逛街角书店的新书展示台，挑几本想读的短篇" },
    { offset: 570, placeId: "home-living-room", actionId: "interact:obj:piano", note: "傍晚回家在客厅弹一会旧钢琴放松" },
    { offset: 720, placeId: "balcony", actionId: "interact:obj:rattan-chair", note: "晚风微凉，坐在阳台藤椅上歇息片刻" },
  ];
  const publicIds = new Set(store.listPlaces().map((pl) => pl.placeId));
  return slots
    .filter((it) => publicIds.has(it.placeId))
    .map((it) => ({
      scheduledMinute: Math.min(endBound, startBase + it.offset),
      placeId: it.placeId,
      actionId: it.actionId,
      note: it.note,
    }));
}

export async function generateDailyWorldPlan(
  personaId: string,
  options: {
    globalCfg: EmaGlobalConfig;
    personasDir: string;
    runtime?: UseEmaRuntimeOptions;
    host?: WorkbenchHost;
    nowMs?: number;
    force?: boolean;
    explicitItems?: Array<{ scheduledMinute?: number; time?: string; placeId: string; actionId: string; note?: string }>;
  },
): Promise<{
  ok: boolean;
  reason: string;
  usedModel: boolean;
  plan: DailyPlanRecord | null;
}> {
  const safeId = assertSafeId(personaId, "personaId");
  const nowMs = options.nowMs ?? Date.now();
  const store = getOrCreateKernelStore(options.globalCfg);
  const presence = store.ensurePresence(safeId);
  const disabledMarker = path.join(getAgentStateDir(safeId, options.globalCfg), ".ema_disabled");
  if (!presence.enabled || fs.existsSync(disabledMarker)) {
    return { ok: false, reason: "ACTOR_DISABLED_FAIL_CLOSED", usedModel: false, plan: null };
  }
  if (store.isKillSwitchDisabled("autonomous_cycle")) {
    return { ok: false, reason: "KILL_SWITCH_ACTIVE:autonomous_cycle", usedModel: false, plan: null };
  }

  const sleepPolicy = resolveEffectivePersonaSleepPolicy(safeId, options.globalCfg);
  const dayDate = getLocalTimeParts(nowMs, sleepPolicy.timeZone).localTimeText.slice(0, 10);
  if (!options.force) {
    const existing = store.getDailyPlan(safeId, dayDate);
    if (existing) {
      return { ok: true, reason: "already_planned", usedModel: false, plan: existing };
    }
  }

  const flightKey = `${options.globalCfg.world.dataDir}:${safeId}:${dayDate}`;
  if (!options.force && inFlightDailyPlans.has(flightKey)) {
    const plan = await inFlightDailyPlans.get(flightKey)!;
    return { ok: Boolean(plan), reason: "joined_in_flight", usedModel: false, plan };
  }

  const run = async (): Promise<{ ok: boolean; reason: string; usedModel: boolean; plan: DailyPlanRecord | null }> => {
    if (options.explicitItems) {
      const normalized = options.explicitItems.map((it, idx) => ({
        scheduledMinute: parseTimeToMinute(it.scheduledMinute ?? it.time, 8 * 60 + idx * 90),
        placeId: it.placeId,
        actionId: it.actionId,
        note: it.note || "",
      }));
      const plan = store.adjudicateAndSaveDailyPlan(safeId, dayDate, normalized, {
        source: "llm",
        model: "explicit-test",
        replace: options.force,
      });
      return { ok: true, reason: "planned_explicit", usedModel: false, plan };
    }

    const naturalKey = `daily-plan:${safeId}:${dayDate}${options.force ? ":" + nowMs : ""}`;
    const budget = store.tryConsumeTaskBudget({
      naturalKey,
      taskType: "autonomous_life",
      personaId: safeId,
      delta: { textAttempts: 1, inputTokens: 1400, outputTokens: 450, contextItems: 1 },
    });
    if (!budget.allowed) {
      const fb = store.adjudicateAndSaveDailyPlan(
        safeId,
        dayDate,
        buildFallbackDailyPlanItems(store, sleepPolicy.quietHoursEndMinute, sleepPolicy.quietHoursStartMinute),
        { source: "fallback", replace: options.force },
      );
      return { ok: true, reason: `fallback_budget:${budget.reasonCode}`, usedModel: false, plan: fb };
    }

    const places = store.listPlaces();
    const objects = store.listObjects();
    const customActions = store.listCustomActions();
    const persona = getPersona(safeId, options.personasDir, options.globalCfg);
    const charName =
      persona?.parsed?.persona?.persona?.display_name ||
      persona?.parsed?.persona?.persona?.name ||
      safeId;
    const snap = store.getSnapshot(safeId);

    const wakeStr = `${String(Math.floor(sleepPolicy.quietHoursEndMinute / 60)).padStart(2, "0")}:${String(sleepPolicy.quietHoursEndMinute % 60).padStart(2, "0")}`;
    const sleepStr = `${String(Math.floor(sleepPolicy.quietHoursStartMinute / 60)).padStart(2, "0")}:${String(sleepPolicy.quietHoursStartMinute % 60).padStart(2, "0")}`;

    const prompt = [
      `你是「${charName}」。今天是 ${dayDate}，你刚在清醒时段（${wakeStr}–${sleepStr}）规划今天的日常世界安排。`,
      `为了体现你的真实性格与生活感，请一次性从下方世界系统提供的地点、物品与动作白名单中挑选 6~7 件今天想做的小事（涵盖室内起居与户外散步/书店），给出具体时间（HH:MM）和简短生动的中文心情/做法。`,
      `你选择后将由世界内核裁决合法性并按时间自动执行。`,
      `### 可用地点（placeId）`,
      places.map((pl) => `- ${pl.placeId}: ${pl.name}（${pl.description}）`).join("\n"),
      `### 可交互物品（actionId = interact:<objectId>，必须在对应 placeId 使用）`,
      objects.map((o) => `- interact:${o.objectId} @ ${o.placeId} — ${o.name}（${o.stateText}）`).join("\n"),
      `### 可选通用/自定义活动（actionId）`,
      [
        `- action:read_book（地点: home-living-room, study-desk, bookshop, balcony）`,
        `- action:journal（地点: home-living-room, study-desk）`,
        `- action:tidy_room（地点: home-living-room, study-desk, kitchen）`,
        `- action:brew_tea（地点: kitchen, home-living-room, balcony）`,
        `- action:stroll_square（地点: lighthouse-square, balcony）`,
        ...customActions.map((ca) => `- ${ca.actionId}: ${ca.title}`),
      ].join("\n"),
      `### 当前目标`,
      snap.goals.filter((g) => g.status === "active").map((g) => `- ${g.title}`).join("\n") || "- 暂无特殊目标",
      `### 严格输出 JSON（不要额外解释）`,
      `{"plan":[{"time":"08:30","placeId":"kitchen","actionId":"action:brew_tea","note":"泡一壶暖茶开启今天"}]}`,
    ].join("\n\n");

    try {
      const llmRes = await invokeActorSessionText({
        safeId,
        charName,
        personasDir: options.personasDir,
        effectiveCfg: options.globalCfg,
        runtime: options.runtime,
        host: options.host,
        prompt,
        sessionTitle: `${charName} · 晨间今日日程规划`,
        budgetTrack: "essential",
        budgetSummary: `晨间每日日程规划 (${dayDate})`,
      });
      const text = llmRes.text.trim();
      const candidates: string[] = [text];
      const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
      if (fence?.[1]) candidates.push(fence[1].trim());
      const fbIdx = text.indexOf("{");
      const lbIdx = text.lastIndexOf("}");
      if (fbIdx >= 0 && lbIdx > fbIdx) candidates.push(text.slice(fbIdx, lbIdx + 1));

      let parsedPlan: Array<{ time?: string; scheduledMinute?: number; placeId?: string; actionId?: string; note?: string }> | null = null;
      for (const c of candidates) {
        try {
          const obj = JSON.parse(c) as { plan?: unknown };
          if (Array.isArray(obj?.plan) && obj.plan.length > 0) {
            parsedPlan = obj.plan as Array<{ time?: string; scheduledMinute?: number; placeId?: string; actionId?: string; note?: string }>;
            break;
          }
        } catch {
          // try next
        }
      }

      if (parsedPlan && parsedPlan.length > 0) {
        const normalized = parsedPlan.map((it, idx) => ({
          scheduledMinute: parseTimeToMinute(it.scheduledMinute ?? it.time, 8 * 60 + idx * 90),
          placeId: String(it.placeId || ""),
          actionId: String(it.actionId || ""),
          note: String(it.note || ""),
        }));
        const plan = store.adjudicateAndSaveDailyPlan(safeId, dayDate, normalized, {
          source: "llm",
          model: llmRes.modelId || "penguin-go",
          replace: options.force,
        });
        if (plan.items.some((it) => it.status === "pending")) {
          return { ok: true, reason: "planned_by_llm", usedModel: true, plan };
        }
      }
    } catch (err) {
      warnNonFatal("daily-plan:llm-fallback", err);
    }

    const fb = store.adjudicateAndSaveDailyPlan(
      safeId,
      dayDate,
      buildFallbackDailyPlanItems(store, sleepPolicy.quietHoursEndMinute, sleepPolicy.quietHoursStartMinute),
      { source: "fallback", replace: options.force },
    );
    return { ok: true, reason: "planned_fallback", usedModel: false, plan: fb };
  };

  const p = run().then((r) => r.plan);
  if (!options.force) {
    inFlightDailyPlans.set(flightKey, p);
  }
  try {
    const plan = await p;
    const finalPlan = plan ?? store.getDailyPlan(safeId, dayDate);
    return {
      ok: Boolean(finalPlan),
      reason: finalPlan?.source === "llm" ? "planned_by_llm" : "planned_fallback",
      usedModel: finalPlan?.source === "llm",
      plan: finalPlan,
    };
  } finally {
    if (inFlightDailyPlans.get(flightKey) === p) {
      inFlightDailyPlans.delete(flightKey);
    }
  }
}

export function executeScheduledDailyStepOrLifeStep(
  personaId: string,
  options: {
    globalCfg: EmaGlobalConfig;
    personasDir: string;
    runtime?: UseEmaRuntimeOptions;
    nowMs?: number;
    ignoreQuietHours?: boolean;
    allowBackgroundDailyPlan?: boolean;
  },
): {
  ok: boolean;
  reason: string;
  planItemId?: string;
  receipt?: CommitReceipt;
  snapshot: KernelSnapshot;
} {
  const safeId = assertSafeId(personaId, "personaId");
  const nowMs = options.nowMs ?? Date.now();
  const store = getOrCreateKernelStore(options.globalCfg);
  const presence = store.ensurePresence(safeId);
  const disabledMarker = path.join(getAgentStateDir(safeId, options.globalCfg), ".ema_disabled");
  if (!presence.enabled || fs.existsSync(disabledMarker)) {
    return { ok: false, reason: "ACTOR_DISABLED_FAIL_CLOSED", snapshot: store.getSnapshot(safeId) };
  }
  if (presence.posture === "sleeping") {
    return { ok: false, reason: "ACTOR_SLEEPING_LOCKED", snapshot: store.getSnapshot(safeId) };
  }
  if (store.isKillSwitchDisabled("autonomous_cycle")) {
    return { ok: false, reason: "KILL_SWITCH_ACTIVE:autonomous_cycle", snapshot: store.getSnapshot(safeId) };
  }
  const sleepPolicy = resolveEffectivePersonaSleepPolicy(safeId, options.globalCfg);
  const { minuteOfDay, localTimeText } = getLocalTimeParts(nowMs, sleepPolicy.timeZone);
  const inQuiet = isMinuteInQuietHours(
    minuteOfDay,
    sleepPolicy.quietHoursStartMinute,
    sleepPolicy.quietHoursEndMinute,
  );
  if (!options.ignoreQuietHours && inQuiet) {
    return { ok: false, reason: "QUIET_HOURS_ACTIVE", snapshot: store.getSnapshot(safeId) };
  }

  const dayDate = localTimeText.slice(0, 10);
  const plan = store.getDailyPlan(safeId, dayDate);
  if (!plan && options.allowBackgroundDailyPlan && !inQuiet) {
    void generateDailyWorldPlan(safeId, {
      globalCfg: options.globalCfg,
      personasDir: options.personasDir,
      runtime: options.runtime,
      nowMs,
    }).catch((err) => warnNonFatal("life-loop:bg-daily-plan", err));
  }

  const dueItem = plan?.items.find(
    (it) => it.status === "pending" && it.scheduledMinute <= minuteOfDay,
  );
  if (dueItem) {
    if (presence.currentLocationId !== dueItem.placeId) {
      const hops = findShortestPublicPath(store.listPlaces(), presence.currentLocationId, dueItem.placeId);
      if (hops.length > 0) {
        let cur = store.ensurePresence(safeId);
        let lastRcpt: CommitReceipt | undefined;
        for (const hop of hops) {
          lastRcpt = store.submitIntent({
            personaId: safeId,
            actionId: `move:${hop}`,
            targetLocationId: hop,
            idempotencyKey: `plan-move:${dueItem.itemId}:${hop}:${nowMs}`,
            expectedFactToken: cur.factToken,
            note: `按今日日程前往，准备：${dueItem.note}`.slice(0, 120),
          });
          if (!lastRcpt.accepted) break;
          cur = store.ensurePresence(safeId);
        }
        cur = store.ensurePresence(safeId);
        if (cur.currentLocationId === dueItem.placeId) {
          const actRcpt = store.submitIntent({
            personaId: safeId,
            actionId: dueItem.actionId,
            idempotencyKey: `plan-exec:${dueItem.itemId}:${nowMs}`,
            expectedFactToken: cur.factToken,
            note: dueItem.note,
          });
          if (actRcpt.accepted) {
            store.markDailyPlanItemCompleted(safeId, dayDate, dueItem.itemId, actRcpt.factToken);
          } else if (actRcpt.reasonCode !== "ACTOR_SLEEPING_LOCKED" && actRcpt.reasonCode !== "ACTOR_DISABLED_FAIL_CLOSED") {
            store.markDailyPlanItemRejected(safeId, dayDate, dueItem.itemId, actRcpt.reasonCode || "EXECUTION_REJECTED");
          }
          return {
            ok: actRcpt.accepted,
            reason: actRcpt.accepted ? "daily_plan_executed" : actRcpt.reasonCode,
            planItemId: dueItem.itemId,
            receipt: actRcpt,
            snapshot: store.getSnapshot(safeId),
          };
        }
        return {
          ok: Boolean(lastRcpt?.accepted),
          reason: "daily_plan_moving",
          planItemId: dueItem.itemId,
          receipt: lastRcpt,
          snapshot: store.getSnapshot(safeId),
        };
      }
    } else {
      const actRcpt = store.submitIntent({
        personaId: safeId,
        actionId: dueItem.actionId,
        idempotencyKey: `plan-exec:${dueItem.itemId}:${nowMs}`,
        expectedFactToken: presence.factToken,
        note: dueItem.note,
      });
      if (actRcpt.accepted) {
        store.markDailyPlanItemCompleted(safeId, dayDate, dueItem.itemId, actRcpt.factToken);
      }
      return {
        ok: actRcpt.accepted,
        reason: actRcpt.accepted ? "daily_plan_executed" : actRcpt.reasonCode,
        planItemId: dueItem.itemId,
        receipt: actRcpt,
        snapshot: store.getSnapshot(safeId),
      };
    }
  }

  return performDeterministicLifeStep(safeId, options);
}

export function resolveEffectivePersonaSleepPolicy(
  personaId: string,
  globalCfg: EmaGlobalConfig,
): QuietPolicyConfig {
  const safeId = assertSafeId(personaId, "personaId");
  const cfgPolicy = globalCfg.activities?.personas?.[safeId]?.quietPolicy || {};
  const stored = readStoredSleepScheduleOverride(safeId, globalCfg);
  return validateQuietPolicyConfig({
    ...DEFAULT_QUIET_POLICY,
    ...cfgPolicy,
    ...stored,
  });
}

function findShortestPublicPath(
  places: Array<{ placeId: string; isPrivate: boolean; connections: string[] }>,
  fromId: string,
  targetId: string,
): string[] {
  if (fromId === targetId) return [];
  const placeMap = new Map(places.map((p) => [p.placeId, p]));
  const visited = new Set<string>([fromId]);
  const parent = new Map<string, string>();
  const queue: string[] = [fromId];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (cur === targetId) {
      const hops: string[] = [];
      let curr: string | undefined = targetId;
      while (curr && curr !== fromId) {
        hops.push(curr);
        curr = parent.get(curr);
      }
      return hops.reverse();
    }
    const p = placeMap.get(cur);
    if (!p) continue;
    for (const next of p.connections) {
      const nextPlace = placeMap.get(next);
      if (nextPlace && !nextPlace.isPrivate && !visited.has(next)) {
        visited.add(next);
        parent.set(next, cur);
        queue.push(next);
      }
    }
  }
  return [];
}

export async function syncActorSleepScheduleTransition(
  personaId: string,
  options: {
    inQuietHours: boolean;
    nowMs?: number;
    globalCfg: EmaGlobalConfig;
    personasDir: string;
    coordinator?: EmaMicroDreamCoordinator | null;
    forceSleepDream?: boolean;
  },
): Promise<{
  ok: boolean;
  action: "entered_sleep" | "already_sleeping" | "woke_up" | "awake_noop" | "skipped_disabled";
  dreamTriggered: boolean;
  snapshot: KernelSnapshot;
}> {
  const safeId = assertSafeId(personaId, "personaId");
  const nowMs = options.nowMs ?? Date.now();
  const store = getOrCreateKernelStore(options.globalCfg);
  const presence = store.ensurePresence(safeId);
  const disabledMarkerPath = path.join(getAgentStateDir(safeId, options.globalCfg), ".ema_disabled");
  if (!presence.enabled || fs.existsSync(disabledMarkerPath)) {
    return {
      ok: false,
      action: "skipped_disabled",
      dreamTriggered: false,
      snapshot: store.getSnapshot(safeId),
    };
  }

  const policy = resolveEffectivePersonaSleepPolicy(safeId, options.globalCfg);
  const { minuteOfDay, localTimeText } = getLocalTimeParts(nowMs, policy.timeZone);
  const localDay = localTimeText.slice(0, 10);
  const wrapsMidnight = policy.quietHoursStartMinute > policy.quietHoursEndMinute;
  const anchorMs =
    wrapsMidnight && minuteOfDay < policy.quietHoursEndMinute ? nowMs - 24 * 3600_000 : nowMs;
  const sleepCycleAnchorDay = getLocalTimeParts(anchorMs, policy.timeZone).localTimeText.slice(0, 10);

  if (options.inQuietHours) {
    let changed = false;
    let cur = store.ensurePresence(safeId);
    if (cur.currentLocationId !== "study-desk") {
      const hops = findShortestPublicPath(store.listPlaces(), cur.currentLocationId, "study-desk");
      for (const hop of hops) {
        const moveRcpt = store.submitIntent({
          personaId: safeId,
          actionId: `move:${hop}`,
          targetLocationId: hop,
          idempotencyKey: `sleep-move:${safeId}:${localDay}:${nowMs}:${hop}`,
          expectedFactToken: cur.factToken,
        });
        if (!moveRcpt.accepted) break;
        cur = store.ensurePresence(safeId);
        changed = true;
      }
    }

    if (cur.currentLocationId === "study-desk" && cur.posture !== "sleeping") {
      const sleepRcpt = store.submitIntent({
        personaId: safeId,
        actionId: "action:sleep",
        idempotencyKey: `sleep-enter:${safeId}:${localDay}:${nowMs}`,
        expectedFactToken: cur.factToken,
        note: "夜深了，回卧室上床安心入睡并整理今日记忆",
      });
      if (sleepRcpt.accepted) {
        changed = true;
      }
    }

    let dreamTriggered = false;
    const dreamKey = `sleep_dream_day:${safeId}`;
    const lastDreamDay = store.getMeta(dreamKey);
    if (options.coordinator && (options.forceSleepDream || lastDreamDay !== sleepCycleAnchorDay)) {
      try {
        const chat = getPersonaChatState(safeId, options.personasDir);
        if (chat.worldRouteSessionId) {
          await options.coordinator.triggerD0(chat.worldRouteSessionId, { forceSyncAgentsMd: true });
        }
        await options.coordinator.triggerD1({ force: false });
        store.setMeta(dreamKey, sleepCycleAnchorDay);
        dreamTriggered = true;
      } catch (err) {
        warnNonFatal("sleep-transition:micro-dream", err);
      }
    }

    return {
      ok: true,
      action: changed ? "entered_sleep" : "already_sleeping",
      dreamTriggered,
      snapshot: store.getSnapshot(safeId),
    };
  }

  // Daytime / wake transition
  if (presence.posture === "sleeping") {
    store.submitIntent({
      personaId: safeId,
      actionId: "action:wake_up",
      idempotencyKey: `sleep-wake:${safeId}:${localDay}:${nowMs}`,
      expectedFactToken: presence.factToken,
      note: "清晨醒来，准备开启新的一天",
    });
    if (options.coordinator) {
      void generateDailyWorldPlan(safeId, {
        globalCfg: options.globalCfg,
        personasDir: options.personasDir,
        nowMs,
      }).catch((err) => warnNonFatal("wake-up:daily-plan", err));
    }
    return {
      ok: true,
      action: "woke_up",
      dreamTriggered: false,
      snapshot: store.getSnapshot(safeId),
    };
  }

  return {
    ok: true,
    action: "awake_noop",
    dreamTriggered: false,
    snapshot: store.getSnapshot(safeId),
  };
}

export async function runAutonomousWorldCycle(
  personaId: string,
  options: RunAutonomousWorldCycleOptions = {},
): Promise<RunAutonomousWorldCycleResult> {
  const safeId = assertSafeId(personaId, "personaId");
  const { effectiveCfg, personasDir } = resolveEffectiveConfig(options);
  const kernelStore = getOrCreateKernelStore(effectiveCfg);
  const presence = kernelStore.ensurePresence(safeId);
  if (!presence.enabled) {
    throw new Error(
      `ACTOR_DISABLED_FAIL_CLOSED: 角色 "${safeId}" 当前处于禁用状态，拒绝执行自主世界循环。`,
    );
  }
  if (kernelStore.isKillSwitchDisabled("autonomous_cycle")) {
    throw new Error("KILL_SWITCH_ACTIVE:autonomous_cycle");
  }

  const cycleId =
    options.cycleKey?.trim() ||
    `cycle_${Date.now().toString(36)}_${crypto.randomUUID().slice(0, 6)}`;
  const naturalKey = `auto-cycle:${safeId}:${cycleId}`;
  const lease = kernelStore.tryAcquireExecution(naturalKey, 1, 120_000, Date.now());
  if (!lease.admitted || !lease.tokenId) {
    throw new Error(`EXECUTION_GUARD_BLOCKED: ${lease.reasonCode}`);
  }
  const tokenId = lease.tokenId;

  try {
    const needsModelCall = options.explicitChoices === undefined;
    const taskBudget = kernelStore.tryConsumeTaskBudget({
      naturalKey,
      taskType: "autonomous_life",
      personaId: safeId,
      delta: {
        textAttempts: needsModelCall ? 1 : 0,
        inputTokens: needsModelCall ? 1200 : 0,
        outputTokens: needsModelCall ? 250 : 0,
        contextItems: 1,
      },
    });
    if (!taskBudget.allowed) {
      kernelStore.settleExecution(tokenId, "completed", Date.now());
      return {
        ok: false,
        personaId: safeId,
        cycleId,
        choicesApplied: 0,
        authorityDelta: 0,
        reasonCode: taskBudget.reasonCode,
        receipts: [],
        snapshot: kernelStore.getSnapshot(safeId),
      };
    }
    const initialOpportunity = kernelStore.computeDecisionOpportunity(safeId);
    const persona = getPersona(safeId, personasDir, effectiveCfg);
    const charName =
      persona?.parsed?.persona?.persona?.display_name ||
      persona?.parsed?.persona?.persona?.name ||
      safeId;

    let choices: AutonomousWorldChoiceInput[] | null = null;
    if (options.explicitChoices !== undefined) {
      choices = [...options.explicitChoices];
    } else {
      const sleepPolicy = resolveEffectivePersonaSleepPolicy(safeId, effectiveCfg);
      const { minuteOfDay, localTimeText } = getLocalTimeParts(Date.now(), sleepPolicy.timeZone);
      const inQuietNow = isMinuteInQuietHours(
        minuteOfDay,
        sleepPolicy.quietHoursStartMinute,
        sleepPolicy.quietHoursEndMinute,
      );
      const prompt = buildL2ActorPolicyPrompt({
        charName,
        manifestXml: kernelStore.buildContextManifestXml(safeId),
        allowedTransitions: initialOpportunity.allowedTransitions,
      }) + (inQuietNow ? `\n\n[作息提示] 当前本地时间为 ${localTimeText}，已进入夜间睡眠时段，如白名单中有前往「书房与书桌」或 "action:sleep"，请优先回卧室入睡休息。` : "");
      const llmRes = await invokeActorSessionText({
        safeId,
        charName,
        personasDir,
        effectiveCfg,
        runtime: options.runtime,
        host: options.host,
        provider: options.provider,
        modelId: options.modelId,
        projectId: options.projectId,
        prompt,
        sessionTitle: `${charName} · L2 自主世界决策`,
        budgetTrack: "essential",
        budgetSummary: `L2 自主世界决策 (${cycleId})`,
      });
      choices = parseModelAutonomousChoices(llmRes.text);
    }

    if (!choices || choices.length === 0) {
      kernelStore.settleExecution(tokenId, "completed", Date.now());
      return {
        ok: false,
        personaId: safeId,
        cycleId,
        choicesApplied: 0,
        authorityDelta: 0,
        reasonCode: "invalid_model_choice",
        receipts: [],
        snapshot: kernelStore.getSnapshot(safeId),
      };
    }

    const receipts: CommitReceipt[] = [];
    let currentFactToken = initialOpportunity.factToken;
    let currentGeneration = initialOpportunity.runtimeGeneration;
    let totalAuthorityDelta = 0;
    let failedInvalidChoice = false;

    for (let i = 0; i < choices.length; i++) {
      const choice = choices[i];
      if (!choice || typeof choice.actionId !== "string" || !choice.actionId.trim()) {
        failedInvalidChoice = true;
        break;
      }

      const stepOpportunity = kernelStore.computeDecisionOpportunity(safeId);
      const matched = stepOpportunity.allowedTransitions.find(
        (t) =>
          t.actionId === choice.actionId.trim() &&
          (!choice.targetLocationId || t.targetLocationId === choice.targetLocationId.trim()) &&
          (!choice.targetObjectId || t.targetObjectId === choice.targetObjectId.trim()),
      );
      if (!matched) {
        failedInvalidChoice = true;
        break;
      }

      const receipt = kernelStore.submitIntent({
        personaId: safeId,
        opportunityId: stepOpportunity.opportunityId,
        actionId: matched.actionId,
        targetLocationId: choice.targetLocationId?.trim() || matched.targetLocationId,
        targetObjectId: choice.targetObjectId?.trim() || matched.targetObjectId,
        goalId: choice.goalId?.trim(),
        idempotencyKey: `${naturalKey}:step:${i + 1}`,
        expectedFactToken: currentFactToken,
        expectedGeneration: currentGeneration,
        note: choice.note?.trim(),
      });
      receipts.push(receipt);

      if (!receipt.accepted) {
        failedInvalidChoice = true;
        break;
      }

      currentFactToken = receipt.factToken;
      currentGeneration = receipt.runtimeGeneration;
      totalAuthorityDelta += receipt.authorityDelta;
    }

    kernelStore.settleExecution(tokenId, "completed", Date.now());
    const choicesApplied = receipts.filter((r) => r.accepted).length;

    return {
      ok: !failedInvalidChoice,
      personaId: safeId,
      cycleId,
      choicesApplied,
      authorityDelta: failedInvalidChoice && choicesApplied === 0 ? 0 : totalAuthorityDelta,
      ...(failedInvalidChoice ? { reasonCode: "invalid_model_choice" } : {}),
      receipts,
      snapshot: kernelStore.getSnapshot(safeId),
    };
  } catch (err) {
    kernelStore.settleExecution(tokenId, "delivery_unknown", Date.now());
    throw err;
  }
}

function resolveMostRecentQQC2CChannel(effectiveCfg: EmaGlobalConfig): string | null {
  const qqDbPath = effectiveCfg.world.qqbot?.dbPath;
  if (!qqDbPath || !fs.existsSync(qqDbPath)) return null;
  let db: DatabaseSync | null = null;
  try {
    db = new DatabaseSync(qqDbPath, { readOnly: true });
    const row = db
      .prepare(
        `SELECT channel_id FROM channels
         WHERE channel_id LIKE 'qqbot:c2c:%'
         ORDER BY updated_at DESC
         LIMIT 1`,
      )
      .get() as { channel_id?: string } | undefined;
    return typeof row?.channel_id === "string" && row.channel_id.trim()
      ? row.channel_id.trim()
      : null;
  } catch (err) {
    warnNonFatal("autonomous-life:qqbot-channel-lookup", err);
    return null;
  } finally {
    try {
      db?.close();
    } catch {
      // ignore
    }
  }
}

function stripInternalIdsAndFormatting(raw: string): string {
  const parsed = parseCompanionChatReply(raw, { allowSilent: true });
  const base = (parsed.text || parsed.action || raw || "").trim();
  return base
    .replace(/\b(?:fact|evt|act|goal|prop|rcpt|opp|exec)_[a-zA-Z0-9_-]+\b/g, "")
    .replace(/\bobj:[a-zA-Z0-9_-]+\b/g, "")
    .replace(/<\/?(?:OS|Action|KernelRealityManifest|[^>\s]+)[^>]*>/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function buildProactiveLifeSharePrompt(options: {
  charName: string;
  protagonistName: string;
  manifestXml: string;
  events: ReadonlyArray<KernelCommittedEvent>;
  interactedObjects: ReadonlyArray<WorldObject>;
  bilibiliKnowledge: ReadonlyArray<KernelKnowledgeEntry>;
  placeNamesById: ReadonlyMap<string, string>;
}): string {
  const eventsLines =
    options.events.length > 0
      ? options.events
          .map((e) => {
            const placeName = options.placeNamesById.get(e.locationId) || "当前房间";
            return `- 在「${placeName}」：${e.summary}`;
          })
          .join("\n")
      : "- 今日暂未记录具体新事件（请自然打个简短招呼，不编造未做过的事）";

  const objectsLines =
    options.interactedObjects.length > 0
      ? options.interactedObjects
          .map((o) => `- ${o.name}：${o.stateText}`)
          .join("\n")
      : "- 无特定互动物件";

  const bilibiliLines =
    options.bilibiliKnowledge.length > 0
      ? options.bilibiliKnowledge
          .map((k) => `- [${k.epistemicStatus}] ${k.statement}`)
          .join("\n")
      : "- 暂无 B站 感知记录";

  return [
    `## 主动 QQ 日常分享`,
    `你是「${options.charName}」，想在 QQ 私聊里自然地跟「${options.protagonistName}」分享你今天在生活世界里做过的事、去过的地方、照料过的小物件或刷到的 B站 见闻。`,
    ``,
    options.manifestXml,
    ``,
    `### 今日真实已提交事件（仅可提及以下真实经历）`,
    eventsLines,
    ``,
    `### 今日互动或观察到的物件状态`,
    objectsLines,
    ``,
    `<BilibiliHonestyBoundary>`,
    `以下是角色在 B站 感知到的真实条目及其 [证据级别: ...]（title_only=仅看标题，metadata_only=仅看元信息/简介，frames=看过关键帧画面，audio_clip=听过音频片段）。`,
    `若证据级别为 title_only 或 metadata_only，严禁声称「看完了视频」「画面很精彩」或「听过里面的声音/配音」，只能诚实提及「刷到过标题」或「看了简介」。`,
    bilibiliLines,
    `</BilibiliHonestyBoundary>`,
    ``,
    `### 写作要求`,
    `1. 语气温暖、像真人在 QQ 里随口聊起今天的小事，不用括号动作描写；分享日常或 B站见闻时，先抛一个最有趣的钩子或一句真情实感（15～45 字），把细节留给对方接话后再聊，避免一次把背景、简介、道理和提问全部倾倒完。`,
    `2. 只能描述上方列出的真实事件、物件状态与 B站 见闻，严禁编造没去过的地方或没做过的事。`,
    `3. 严禁泄露任何内部 ID、token、XML 标签或系统术语（如 fact_、evt_、obj: 等）。`,
    `4. 直接输出要发送给对方的中文消息文本。`,
  ].join("\n");
}

/**
 * Proactive QQ Life-Share Engine:
 * Evaluates proactive candidates via the S4-B Decision Plane (preferences, 7d pause, quiet hours,
 * businessNaturalKey dedup, shadow mode), guards against duplicate spam via `ExecutionGuard` &
 * 7-dim task budget, drafts a grounded QQ message with `<BilibiliHonestyBoundary>`, delivers via
 * `deliverProactiveIntentToWorld`, and records reply outcome + `chat-session.json`.
 */
export async function triggerProactiveWorldShare(
  personaId: string,
  options: TriggerProactiveWorldShareOptions = {},
): Promise<TriggerProactiveWorldShareResult> {
  const safeId = assertSafeId(personaId, "personaId");
  const { effectiveCfg, personasDir } = resolveEffectiveConfig(options);
  const kernelStore = getOrCreateKernelStore(effectiveCfg);

  const sharePresence = kernelStore.ensurePresence(safeId);
  const disabledMarker = path.join(getAgentStateDir(safeId, effectiveCfg), ".ema_disabled");
  if (!sharePresence.enabled || fs.existsSync(disabledMarker)) {
    return { status: "abstained", reason: "actor_disabled" };
  }
  if (sharePresence.posture === "sleeping") {
    return { status: "abstained", reason: "ACTOR_SLEEPING_LOCKED" };
  }

  if (
    !options.shadowOnly &&
    (kernelStore.isKillSwitchDisabled("proactive_outbound") ||
      kernelStore.isKillSwitchDisabled("qq_proactive") ||
      kernelStore.isKillSwitchDisabled("proactive_candidate"))
  ) {
    return { status: "abstained", reason: "kill_switch_blocked" };
  }

  const nowMs = options.nowMs ?? Date.now();
  const sleepPolicy = resolveEffectivePersonaSleepPolicy(safeId, effectiveCfg);
  const lifeSharePref = kernelStore
    .getProactivePreferences(safeId)
    .find((p) => p.category === "life_share");
  if (
    !options.shadowOnly &&
    lifeSharePref &&
    (!lifeSharePref.enabled || (lifeSharePref.pausedUntilMs !== null && lifeSharePref.pausedUntilMs > nowMs))
  ) {
    return {
      status: "abstained",
      reason: lifeSharePref.pauseReason || "CATEGORY_DISABLED",
    };
  }
  if (!options.shadowOnly && options.isQuietHours === true) {
    return { status: "abstained", reason: "QUIET_HOURS_ACTIVE" };
  }

  let todayEvents = kernelStore.listTodayCommittedEvents(safeId, nowMs, sleepPolicy.timeZone);
  if (options.force && !options.shadowOnly && todayEvents.length === 0) {
    performDeterministicLifeStep(safeId, {
      globalCfg: effectiveCfg,
      personasDir,
      nowMs,
      ignoreQuietHours: true,
    });
    todayEvents = kernelStore.listTodayCommittedEvents(safeId, nowMs, sleepPolicy.timeZone);
  }
  const pendingProposals = kernelStore
    .listProposals(safeId)
    .filter((p) => p.status === "pending" || p.status === "rescheduled");
  const activeGoals = kernelStore.listGoals(safeId).filter((g) => g.status === "active");

  if (
    !options.shadowOnly &&
    todayEvents.length === 0 &&
    pendingProposals.length === 0 &&
    activeGoals.length === 0 &&
    !options.force
  ) {
    return { status: "no_candidate", reason: "no_committed_events_today" };
  }

  const channelId =
    options.channelId?.trim() || resolveMostRecentQQC2CChannel(effectiveCfg) || "";
  if (!options.shadowOnly && !channelId) {
    return { status: "no_channel", reason: "NO_QQBOT_C2C_CHANNEL" };
  }

  const evaluation = kernelStore.evaluateAndRecordProactiveCandidates(safeId, {
    nowMs,
    shadowOnly: options.shadowOnly,
    channelId: channelId || "qq",
    isQuietHours: options.isQuietHours,
  });

  if (options.shadowOnly && evaluation.admittedCandidate === null) {
    return {
      status: "shadow",
      evaluation,
      channelId: channelId || "qq",
      eventsUsed: todayEvents,
    };
  }

  let admittedCandidate = evaluation.admittedCandidate;
  let isManualForceShare = false;
  if (!admittedCandidate) {
    const suppressDecision = evaluation.decisions.find((d) => d.decision === "suppress");
    if (suppressDecision) {
      return {
        status: "abstained",
        reason: suppressDecision.reasonCode,
        evaluation,
        channelId: channelId || undefined,
        eventsUsed: todayEvents,
      };
    }
    if (options.force && !options.shadowOnly) {
      isManualForceShare = true;
      const fallbackEv = todayEvents[0] || kernelStore.getSnapshot(safeId).recentEvents[0];
      const fallbackTitle =
        fallbackEv?.summary ||
        `当前在「${kernelStore.getSnapshot(safeId).opportunity.currentLocation.name}」轻声陪伴`;
      admittedCandidate = evaluation.candidates[0] || {
        candidateId: `cand_manual_${nowMs.toString(36)}`,
        personaId: safeId,
        category: "life_share",
        dayDate: getLocalTimeParts(nowMs, sleepPolicy.timeZone).localTimeText.slice(0, 10),
        sourceType: "committed_event",
        sourceId: fallbackEv?.eventId || "manual_share",
        sourceDigest: "manual",
        businessNaturalKey: `manual|${safeId}|${nowMs}`,
        title: fallbackTitle,
        reason: "用户手动触发主动分享",
        status: "admitted",
        createdAt: nowMs,
      };
    } else if (evaluation.candidates.length === 0) {
      return {
        status: "no_candidate",
        reason: "no_committed_events_today",
        evaluation,
        channelId: channelId || undefined,
        eventsUsed: todayEvents,
      };
    } else if (evaluation.decisions.some((d) => d.decision === "deduplicate")) {
      return {
        status: "abstained",
        reason: "execution_guard_blocked:BUSINESS_NATURAL_KEY_DUPLICATE",
        evaluation,
        channelId: channelId || undefined,
        eventsUsed: todayEvents,
      };
    } else {
      return {
        status: "abstained",
        reason: evaluation.decisions[0]?.reasonCode || "PROACTIVE_SUPPRESSED",
        evaluation,
        channelId: channelId || undefined,
        eventsUsed: todayEvents,
      };
    }
  }

  const naturalKey =
    options.naturalKey?.trim() ||
    (isManualForceShare
      ? `proactive-qq-manual:${safeId}:${nowMs}:${crypto.randomBytes(2).toString("hex")}`
      : `proactive-qq-share:${safeId}:${admittedCandidate.businessNaturalKey}`);

  const lease = kernelStore.tryAcquireExecution(naturalKey, 1, 120_000, nowMs);
  if (!lease.admitted || !lease.tokenId) {
    return {
      status: "abstained",
      reason: `execution_guard_blocked:${lease.reasonCode}`,
      channelId,
      eventsUsed: todayEvents,
      evaluation,
      admittedCandidate,
    };
  }
  const tokenId = lease.tokenId;

  try {
    const needsModelCall = !options.explicitMessage?.trim();
    const taskBudget = kernelStore.tryConsumeTaskBudget({
      naturalKey,
      taskType: "proactive_candidate",
      personaId: safeId,
      delta: {
        textAttempts: needsModelCall ? 1 : 0,
        inputTokens: needsModelCall ? 1000 : 0,
        outputTokens: needsModelCall ? 200 : 0,
        contextItems: 1,
      },
    });
    if (!taskBudget.allowed) {
      kernelStore.settleExecution(tokenId, "completed", Date.now());
      return {
        status: "abstained",
        reason: `task_budget_blocked:${taskBudget.reasonCode}`,
        channelId,
        eventsUsed: todayEvents,
        evaluation,
        admittedCandidate,
      };
    }

    const snap = kernelStore.getSnapshot(safeId);
    const placeNamesById = new Map<string, string>(
      snap.places.map((p) => [p.placeId, p.name]),
    );
    const eventLocations = new Set(todayEvents.map((e) => e.locationId));
    const interactedObjects = snap.allPublicObjects.filter(
      (obj) =>
        obj.lastInteractedBy === safeId ||
        (obj.interactionCount > 0 && eventLocations.has(obj.placeId)),
    );
    const bilibiliKnowledge = kernelStore
      .listKnowledge(safeId)
      .filter((k) => k.topicKey.startsWith("bilibili:"));

    const persona = getPersona(safeId, personasDir, effectiveCfg);
    const charName =
      persona?.parsed?.persona?.persona?.display_name ||
      persona?.parsed?.persona?.persona?.name ||
      safeId;
    const protagonistName = persona?.profile?.owner || "主人";

    let message = "";
    if (options.explicitMessage?.trim()) {
      message = stripInternalIdsAndFormatting(options.explicitMessage);
    } else {
      const prompt = buildProactiveLifeSharePrompt({
        charName,
        protagonistName,
        manifestXml: kernelStore.buildContextManifestXml(safeId),
        events: todayEvents,
        interactedObjects,
        bilibiliKnowledge,
        placeNamesById,
      });
      const llmRes = await invokeActorSessionText({
        safeId,
        charName,
        personasDir,
        effectiveCfg,
        runtime: options.runtime,
        host: options.host,
        provider: options.provider,
        modelId: options.modelId,
        projectId: options.projectId,
        prompt,
        sessionTitle: `${charName} · 主动 QQ 生活分享`,
        budgetTrack: "leisure",
        budgetSummary: `主动 QQ 生活分享 (${channelId})`,
      });
      message = stripInternalIdsAndFormatting(llmRes.text);
    }

    if (!message) {
      kernelStore.settleExecution(tokenId, "completed", Date.now());
      return {
        status: "abstained",
        reason: "empty_share_message",
        channelId,
        eventsUsed: todayEvents,
        evaluation,
        admittedCandidate,
      };
    }

    const worldHub =
      options.worldHub ??
      options.runtime?.worldHub ??
      getOrCreateSharedWorldHub({ configPath: effectiveCfg.configPath });

    const intent: ProactiveIntent = {
      id: `share_${Date.now().toString(36)}_${crypto.randomUUID().slice(0, 6)}`,
      activityId: "proactive_world_share",
      kind: "proactive_message",
      scope: channelId,
      world: "qqbot",
      channelId,
      mood: "warm",
      title: admittedCandidate.title || "今日生活分享",
      message,
      diaryNote: message,
      reason: admittedCandidate.category,
    };

    const delivery = await deliverProactiveIntentToWorld(
      safeId,
      intent,
      worldHub,
      personasDir,
      effectiveCfg,
    );

    if (delivery.status === "delivered") {
      kernelStore.settleExecution(tokenId, "completed", Date.now());
      kernelStore.recordProactiveReplyOutcome(
        safeId,
        admittedCandidate.category,
        "sent",
        nowMs,
      );
      const latestChat = getPersonaChatState(safeId, personasDir);
      const nowIso = new Date().toISOString();
      latestChat.messages.push({
        id: delivery.adapterMessageId || `msg_share_${Date.now()}`,
        role: "companion",
        speaker: safeId,
        text: message,
        at: nowIso,
        world: "qqbot",
        channel: channelId,
      });
      latestChat.updatedAt = nowIso;
      writeChatSessionAtomic(path.join(personasDir, safeId), latestChat);

      return {
        status: "delivered",
        channelId,
        message,
        delivery,
        eventsUsed: todayEvents,
        evaluation,
        admittedCandidate,
      };
    }

    if (delivery.status === "abstained") {
      kernelStore.settleExecution(tokenId, "completed", Date.now());
      return {
        status: "abstained",
        reason: delivery.reason,
        channelId,
        message,
        delivery,
        eventsUsed: todayEvents,
        evaluation,
        admittedCandidate,
      };
    }

    kernelStore.settleExecution(tokenId, "delivery_unknown", Date.now());
    return {
      status: "failed",
      reason: delivery.reason,
      channelId,
      message,
      delivery,
      eventsUsed: todayEvents,
      evaluation,
      admittedCandidate,
    };
  } catch (err) {
    kernelStore.settleExecution(tokenId, "delivery_unknown", Date.now());
    throw err;
  }
}
