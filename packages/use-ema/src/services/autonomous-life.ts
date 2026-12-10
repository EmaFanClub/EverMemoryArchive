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
import { listAvailableChatModels, resolvePenguinServerConnection } from "./model-catalog.js";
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

  let provider = options.provider?.trim();
  let modelId = options.modelId?.trim();
  if (!provider || !modelId) {
    const available = await listAvailableChatModels(runtime, projectId);
    provider = provider || available.recommended?.provider || "penguin-go";
    modelId = modelId || available.recommended?.modelId || "gemini-4-argon";
  }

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

  // Keep autonomous/proactive task sessions isolated from chat.worldRouteSessionId so live QQ/Studio turns never collide (409) or inherit deny-all.

  recordSessionBudgetSpend({
    personaId: safeId,
    personasDir,
    track: budgetTrack,
    category: "world_proactive",
    world: "qqbot",
    provider,
    model: modelId,
    metrics: (res as any).metrics,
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
    `1. 语气温暖、像真人在 QQ 里随口聊起今天的小事，1~3 句即可，不用括号动作描写。`,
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

  if (!kernelStore.ensurePresence(safeId).enabled) {
    return { status: "abstained", reason: "actor_disabled" };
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
  const todayEvents = kernelStore.listTodayCommittedEvents(safeId, nowMs);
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

  if (!evaluation.admittedCandidate) {
    if (evaluation.candidates.length === 0) {
      return {
        status: "no_candidate",
        reason: "no_committed_events_today",
        evaluation,
        channelId: channelId || undefined,
        eventsUsed: todayEvents,
      };
    }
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
    if (evaluation.decisions.some((d) => d.decision === "deduplicate")) {
      return {
        status: "abstained",
        reason: "execution_guard_blocked:BUSINESS_NATURAL_KEY_DUPLICATE",
        evaluation,
        channelId: channelId || undefined,
        eventsUsed: todayEvents,
      };
    }
    return {
      status: "abstained",
      reason: evaluation.decisions[0]?.reasonCode || "PROACTIVE_SUPPRESSED",
      evaluation,
      channelId: channelId || undefined,
      eventsUsed: todayEvents,
    };
  }

  const admittedCandidate = evaluation.admittedCandidate;
  const naturalKey =
    options.naturalKey?.trim() ||
    `proactive-qq-share:${safeId}:${admittedCandidate.businessNaturalKey}`;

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
