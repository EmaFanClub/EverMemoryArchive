import crypto from "node:crypto";
import { ensureEmaGlobalConfig } from "@prism-shadow/EverMemoryArchive";
import * as fs from "node:fs";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { parse as parseToml } from "smol-toml";
import {
  DEFAULT_D1_MAX_INDEX_BYTES,
  DEFAULT_D1_TARGET_INDEX_BYTES,
  DEFAULT_QUIET_POLICY,
  EmaActivityRegistry,
  EmaActivityScheduler,
  EmaActivityStore,
  EmaConversationFlowTracker,
  EmaDreamEngine,
  EmaMediaScratchpad,
  EmaMicroDreamCoordinator,
  EmaMicroDreamEngine,
  OpenLoopAmbientActivity,
  PenguinServerLLMClient,
  appendColdArchiveRecord,
  buildWorldAgentTurnPrompt,
  buildWorldDeferElapsedPrompt,
  buildWorldIdleWakeupPrompt,
  escapeXml,
  formatFlowStateXml,
  formatMemoryIndexMarkdown,
  getLocalTimeParts,
  loadEmaGlobalConfig,
  loadOrCreateCognitiveState,
  measureMemoryIndexBytes,
  mutateCognitiveStateAtomic,
  readActivityStoreSnapshot,
  readColdArchiveRecords,
  resolveEffectiveWakeBand,
  saveCognitiveState,
  startParallelRouteSessionConsolidator,
  syncCompanionAgentState,
  type ActivitySchedulerStatus,
  type ConversationFlowSnapshot,
  type DeliverIntentOutcome,
  type EmaGlobalConfig,
  type EmaInput,
  type IdleWakeupActorSessionInput,
  type IdleWakeupActorSessionOutcome,
  type MicroDreamCoordinatorStatus,
  type ParallelRouteSessionConsolidatorHandle,
  type ProactiveIntent,
  type QuietPolicyConfig,
  type RouteKey,
  type SharedWorldHub,
} from "@prism-shadow/EverMemoryArchive";
import {
  assertSafeId,
  getDataRootOverride,
  getPersonasDir,
  toAgentId,
  toErrorMessage,
  warnNonFatal,
  type UseEmaRuntimeOptions,
} from "../shared.js";
import { recordSessionBudgetSpend } from "./budget-ledger.js";
import {
  resolveEffectivePersonaLightModel,
  resolveEffectivePersonaModel,
  resolvePenguinServerConnection,
} from "./model-catalog.js";
import {
  EMA_D0_SUMMARIZER_AGENT_ID,
  ensureMinimalD0EvaluatorAgentSync,
  getPersona,
  resolveMinimalD0EvaluatorAppDataDir,
  writeMinimalD0EvaluatorDiskFiles,
} from "./persona-store.js";
import { getOrCreateKernelStore } from "../routes/kernel-world.js";
import {
  ensureRegisteredPenguinAgent,
  getPersonaChatState,
  parseCompanionChatReply,
  writeChatSessionAtomic,
} from "./chat-session.js";

export const sharedConversationFlowTracker = new EmaConversationFlowTracker();

const OPAQUE_HEX_OPENID_RE = /^[0-9a-fA-F]{24,}$/;

function normalizeFriendlySpeakerName(
  rawName: string | undefined,
  rawId: string | undefined,
  protagonistName: string,
): string {
  const trimmed = (rawName || "").trim();
  if (!trimmed || OPAQUE_HEX_OPENID_RE.test(trimmed) || (rawId && trimmed === rawId && OPAQUE_HEX_OPENID_RE.test(rawId))) {
    return protagonistName;
  }
  return trimmed;
}

function extractOutboundMessageTextsFromToolCalls(
  toolCalls: ReadonlyArray<{ toolName?: string; command?: string; decision?: string }> | undefined,
): string[] {
  if (!toolCalls || toolCalls.length === 0) return [];
  const out: string[] = [];
  for (const tc of toolCalls) {
    if (tc.decision === "deny") continue;
    const cmd = (tc.command || "").trim();
    if (!cmd || !cmd.includes("ema world post") || !cmd.includes("/actions/message.post")) continue;
    const mDouble = cmd.match(/(?:--message|--voice|--text|-m)\s+"((?:\\.|[^"\\])*)"/);
    if (mDouble?.[1]) {
      const val = mDouble[1].replace(/\\"/g, '"').replace(/\\\\/g, "\\").trim();
      if (val) out.push(val);
      continue;
    }
    const mSingle = cmd.match(/(?:--message|--voice|--text|-m)\s+'([^']*)'/);
    if (mSingle?.[1]) {
      const val = mSingle[1].trim();
      if (val) out.push(val);
    }
  }
  return out;
}

export function computeAgentsStylePrefixHash(agentsMdPath: string): string | undefined {
  if (!agentsMdPath || !fs.existsSync(agentsMdPath)) return undefined;
  try {
    const raw = fs.readFileSync(agentsMdPath, "utf8");
    const memIdx = raw.indexOf("## 7.");
    const stylePrefix = (memIdx >= 0 ? raw.slice(0, memIdx) : raw).trim();
    if (!stylePrefix) return undefined;
    return crypto.createHash("sha256").update(stylePrefix, "utf8").digest("hex").slice(0, 16);
  } catch {
    return undefined;
  }
}

// Re-export canonical World-Agent turn & idle-wakeup prompt builders from `@prism-shadow/EverMemoryArchive`
// so live `use-ema` runtime and the EMA behavioral test harness always share one source of truth.
export { buildWorldAgentTurnPrompt, buildWorldDeferElapsedPrompt, buildWorldIdleWakeupPrompt };

/**
 * Dispatches a lightweight `defer_elapsed` wakeup turn into the companion's persistent
 * Penguin Agent Session without polluting `chat-session.json` with a synthetic user message.
 */

const NATURAL_PROACTIVE_UNSUBSCRIBE_RE = /(?:别再发这类|不要再发|少发点这类|停止主动分享|别主动发了)/;

function resolveKernelStoreForDispatch(
  personasDir: string,
  globalCfg?: EmaGlobalConfig,
  runtime?: UseEmaRuntimeOptions,
) {
  const effectiveCfg =
    globalCfg ??
    ensureEmaGlobalConfig({
      dataRoot: runtime?.dataRoot ?? getDataRootOverride() ?? undefined,
      configPath: runtime?.configPath,
      personasDir,
    });
  return getOrCreateKernelStore(effectiveCfg);
}

function assertKernelActorEnabled(
  safeId: string,
  personasDir: string,
  globalCfg?: EmaGlobalConfig,
  runtime?: UseEmaRuntimeOptions,
): void {
  const presence = resolveKernelStoreForDispatch(personasDir, globalCfg, runtime).ensurePresence(safeId);
  if (!presence.enabled) {
    throw new Error(`ACTOR_DISABLED_FAIL_CLOSED: 角色 "${safeId}" 当前处于禁用状态，拒绝世界调度与模型调用。`);
  }
}

function acquireWorldExecutionGate(
  safeId: string,
  naturalKey: string,
  personasDir: string,
  globalCfg?: EmaGlobalConfig,
  runtime?: UseEmaRuntimeOptions,
): { settle: (status: "completed" | "delivery_unknown") => void } {
  const effectiveCfg =
    globalCfg ??
    ensureEmaGlobalConfig({
      dataRoot: runtime?.dataRoot ?? getDataRootOverride() ?? undefined,
      configPath: runtime?.configPath,
      personasDir,
    });
  const kernelStore = getOrCreateKernelStore(effectiveCfg);
  const presence = kernelStore.ensurePresence(safeId);
  if (!presence.enabled) {
    throw new Error(`ACTOR_DISABLED_FAIL_CLOSED: 角色 "${safeId}" 当前处于禁用状态，拒绝世界调度与模型调用。`);
  }
  const lease = kernelStore.tryAcquireExecution(naturalKey, 1, 120_000, Date.now());
  if (!lease.admitted || !lease.tokenId) {
    throw new Error(`EXECUTION_GUARD_BLOCKED: ${lease.reasonCode}`);
  }
  const tokenId = lease.tokenId;
  return {
    settle: (status) => {
      kernelStore.settleExecution(tokenId, status, Date.now());
    },
  };
}

export async function dispatchWorldDeferElapsedToAgentSession(
  personaId: string,
  event: {
    world: string;
    channelId: string;
    waitedSeconds: number;
    reason?: string;
  },
  personasDir = getPersonasDir(),
  options?: {
    provider?: string;
    modelId?: string;
    projectId?: string;
    runtime?: UseEmaRuntimeOptions;
    globalCfg?: EmaGlobalConfig;
  },
): Promise<{
  personaId: string;
  sessionId: string;
  replyText: string;
  toolCallsCount: number;
  handledByAgent: true;
}> {
  const safeId = assertSafeId(personaId, "persona id");
  assertKernelActorEnabled(safeId, personasDir, options?.globalCfg, options?.runtime);
  const chat = getPersonaChatState(safeId, personasDir);
  const persona = getPersona(safeId, personasDir, options?.globalCfg);
  const charName =
    persona?.parsed?.persona?.persona?.display_name ||
    persona?.parsed?.persona?.persona?.name ||
    safeId;
  const protagonistName =
    persona?.profile?.owner ||
    (persona?.parsed?.persona as any)?.dataset?.protagonist_character ||
    "主人";
  const projectId = options?.projectId || "default_project";
  const { baseUrl, token } = resolvePenguinServerConnection(options?.runtime?.dataRoot);

  await ensureRegisteredPenguinAgent(
    safeId,
    charName,
    personasDir,
    options?.globalCfg,
    options?.runtime,
    projectId,
  );

  const resolvedModel = await resolveEffectivePersonaModel(
    safeId,
    personasDir,
    options?.runtime,
    projectId,
    { provider: options?.provider, modelId: options?.modelId },
  );
  let provider = resolvedModel.provider;
  let modelId = resolvedModel.modelId;

  const nowMs = Date.now();
  const explicitWorldUrl = process.env.EMA_WORLD_URL?.trim() || undefined;
  const prompt = buildWorldDeferElapsedPrompt(event, nowMs, explicitWorldUrl);
  const effectiveAppDataDir =
    options?.globalCfg?.appDataDir ||
    (options?.runtime?.dataRoot
      ? path.join(options.runtime.dataRoot, "projects", projectId)
      : loadEmaGlobalConfig().appDataDir);
  const agentsMdPath = path.join(effectiveAppDataDir, "agents", chat.agentId, "agent_state", "AGENTS.md");
  const currentStyleHash = computeAgentsStylePrefixHash(agentsMdPath);

  // Unified single-stream foreground route session (`actor.session`) per companion.
  const targetSessionId =
    chat.worldRouteSessionId &&
    currentStyleHash &&
    chat.worldRouteStyleHash &&
    chat.worldRouteStyleHash !== currentStyleHash
      ? undefined
      : chat.worldRouteSessionId;

  const deferGate = acquireWorldExecutionGate(safeId, `world-defer:${safeId}:${event.world}:${event.channelId}:${nowMs}`, personasDir, options?.globalCfg, options?.runtime);
  const client = new PenguinServerLLMClient({ baseUrl, token, projectId });
  let res;
  try {
    res = await client.runInPersistentSession(prompt, {
    sessionId: targetSessionId,
    agentId: chat.agentId,
    projectId,
    provider,
    modelId,
    approvalMode: "allow-all",
    thinkingLevel: "low",
    title: `${charName} · ${event.world || "world"} 常驻会话`,
  });
    deferGate.settle("completed");
  } catch (err) {
    deferGate.settle("delivery_unknown");
    throw err;
  }

  const postedBubbles = extractOutboundMessageTextsFromToolCalls(res.toolCalls);
  if (
    postedBubbles.length > 0 ||
    (res.sessionId && (res.sessionId !== chat.worldRouteSessionId || currentStyleHash !== chat.worldRouteStyleHash))
  ) {
    const latestChat = getPersonaChatState(safeId, personasDir);
    const parsedReply = parseCompanionChatReply(res.text || "", { allowSilent: true });
    const sentIso = new Date().toISOString();
    for (let idx = 0; idx < postedBubbles.length; idx++) {
      latestChat.messages.push({
        id: `msg_c_defer_${nowMs}_${idx}`,
        role: "companion",
        speaker: safeId,
        ...(idx === 0 && parsedReply.os ? { os: parsedReply.os } : {}),
        text: postedBubbles[idx],
        at: sentIso,
        world: event.world || "qqbot",
        channel: event.channelId,
      });
    }
    if (res.sessionId) {
      latestChat.worldRouteSessionId = res.sessionId;
    }
    if (currentStyleHash) {
      latestChat.worldRouteStyleHash = currentStyleHash;
    }
    latestChat.updatedAt = sentIso;
    writeChatSessionAtomic(path.join(personasDir, safeId), latestChat);
    if (postedBubbles.length > 0) {
      sharedConversationFlowTracker.recordCompanionTurn({
        world: event.world || "qqbot",
        channelId: event.channelId,
        texts: postedBubbles,
        nowMs: Date.now(),
      });
    }
  }

  return {
    personaId: safeId,
    sessionId: res.sessionId,
    replyText: res.text,
    toolCallsCount: res.toolCallsCount,
    handledByAgent: true,
  };
}

/**
 * Dispatches an autonomous `<Event type="idle_wakeup">` turn directly into the companion's
 * ONE persistent `actor.session` (`worldRouteSessionId`), upholding the Single-Actor Execution Invariant.
 */
export async function dispatchWorldIdleWakeupToAgentSession(
  personaId: string,
  event: IdleWakeupActorSessionInput & { interestsTopics?: ReadonlyArray<string> },
  personasDir = getPersonasDir(),
  options?: {
    provider?: string;
    modelId?: string;
    projectId?: string;
    runtime?: UseEmaRuntimeOptions;
    globalCfg?: EmaGlobalConfig;
  },
): Promise<IdleWakeupActorSessionOutcome & { sessionId: string; replyText: string }> {
  const safeId = assertSafeId(personaId, "persona id");
  assertKernelActorEnabled(safeId, personasDir, options?.globalCfg, options?.runtime);
  const chat = getPersonaChatState(safeId, personasDir);
  const persona = getPersona(safeId, personasDir, options?.globalCfg);
  const charName =
    persona?.parsed?.persona?.persona?.display_name ||
    persona?.parsed?.persona?.persona?.name ||
    safeId;
  const protagonistName =
    persona?.profile?.owner ||
    (persona?.parsed?.persona as any)?.dataset?.protagonist_character ||
    "主人";
  const projectId = options?.projectId || "default_project";
  const { baseUrl, token } = resolvePenguinServerConnection(options?.runtime?.dataRoot);

  await ensureRegisteredPenguinAgent(
    safeId,
    charName,
    personasDir,
    options?.globalCfg,
    options?.runtime,
    projectId,
  );

  const resolvedModel = await resolveEffectivePersonaModel(
    safeId,
    personasDir,
    options?.runtime,
    projectId,
    { provider: options?.provider, modelId: options?.modelId },
  );
  let provider = resolvedModel.provider;
  let modelId = resolvedModel.modelId;

  const readLatestOutboundCount = async (): Promise<{ replyCount: number; lastMsgId?: string; lastText?: string }> => {
    const hub = options?.runtime?.worldHub;
    if (!hub) return { replyCount: 0 };
    try {
      const status = (await hub.router.read(`/world/${encodeURIComponent(event.targetWorld)}/status`, {
        method: "GET",
      })) as Record<string, unknown>;
      const replyCount = typeof status?.replyCount === "number" ? status.replyCount : 0;
      return { replyCount };
    } catch {
      return { replyCount: 0 };
    }
  };

  const beforeOut = await readLatestOutboundCount();
  const nowMs = Date.now();
  const explicitWorldUrl = process.env.EMA_WORLD_URL?.trim() || undefined;
  const prompt = buildWorldIdleWakeupPrompt(event, nowMs, explicitWorldUrl, safeId);
  const effectiveAppDataDir =
    options?.globalCfg?.appDataDir ||
    (options?.runtime?.dataRoot
      ? path.join(options.runtime.dataRoot, "projects", projectId)
      : loadEmaGlobalConfig().appDataDir);
  const agentsMdPath = path.join(effectiveAppDataDir, "agents", chat.agentId, "agent_state", "AGENTS.md");
  const currentStyleHash = computeAgentsStylePrefixHash(agentsMdPath);

  const targetSessionId =
    chat.worldRouteSessionId &&
    currentStyleHash &&
    chat.worldRouteStyleHash &&
    chat.worldRouteStyleHash !== currentStyleHash
      ? undefined
      : chat.worldRouteSessionId;

  const effectiveIdleCfg =
    options?.globalCfg ??
    ensureEmaGlobalConfig({
      dataRoot: options?.runtime?.dataRoot,
      configPath: options?.runtime?.configPath,
      personasDir,
    });
  const idleKernel = getOrCreateKernelStore(effectiveIdleCfg);
  if (
    idleKernel.isKillSwitchDisabled("autonomous_cycle") ||
    idleKernel.isKillSwitchDisabled("proactive_outbound") ||
    ((event.targetWorld === "qqbot" || event.targetWorld.startsWith("qq")) &&
      idleKernel.isKillSwitchDisabled("qq_proactive"))
  ) {
    throw new Error("KILL_SWITCH_ACTIVE: idle wakeup blocked.");
  }
  const idlePrefs = idleKernel.getProactivePreferences(safeId);
  const lifePref = idlePrefs.find((p) => p.category === "life_share");
  if (lifePref && (!lifePref.enabled || (lifePref.pausedUntilMs !== null && lifePref.pausedUntilMs > nowMs))) {
    throw new Error(`PROACTIVE_PREFERENCE_BLOCKED: ${lifePref.pauseReason || "paused_or_disabled"}`);
  }
  const idleKey = `world-idle:${safeId}:${event.targetWorld}:${event.targetChannelId}:${(event as { trigger?: string; wakeupKey?: string }).wakeupKey || nowMs}`;
  const idleBudget = idleKernel.tryConsumeTaskBudget({
    naturalKey: idleKey,
    taskType: "autonomous_life",
    personaId: safeId,
    delta: {
      textAttempts: 1,
      inputTokens: Math.max(1, Math.ceil(prompt.length / 3)),
    },
  });
  if (!idleBudget.allowed) {
    throw new Error(`TASK_BUDGET_EXHAUSTED: ${idleBudget.reasonCode}`);
  }
  const idleGate = acquireWorldExecutionGate(safeId, idleKey, personasDir, effectiveIdleCfg, options?.runtime);
  const client = new PenguinServerLLMClient({ baseUrl, token, projectId });
  let res: Awaited<ReturnType<PenguinServerLLMClient["runInPersistentSession"]>>;
  try {
    res = await client.runInPersistentSession(prompt, {
      sessionId: targetSessionId,
      agentId: chat.agentId,
      projectId,
      provider,
      modelId,
      approvalMode: "allow-all",
      thinkingLevel: "low",
      title: `${charName} · ${event.targetWorld || "world"} 常驻会话`,
    });
    if (res.provider && res.modelId) {
      provider = res.provider;
      modelId = res.modelId;
    }
    idleGate.settle("completed");
  } catch (err) {
    idleGate.settle("delivery_unknown");
    throw err;
  }

  const postedBubbles = extractOutboundMessageTextsFromToolCalls(res.toolCalls);
  if (
    postedBubbles.length > 0 ||
    (res.sessionId && (res.sessionId !== chat.worldRouteSessionId || currentStyleHash !== chat.worldRouteStyleHash))
  ) {
    const latestChat = getPersonaChatState(safeId, personasDir);
    const parsedReply = parseCompanionChatReply(res.text || "", { allowSilent: true });
    const sentIso = new Date().toISOString();
    for (let idx = 0; idx < postedBubbles.length; idx++) {
      latestChat.messages.push({
        id: `msg_c_idle_${nowMs}_${idx}`,
        role: "companion",
        speaker: safeId,
        ...(idx === 0 && parsedReply.os ? { os: parsedReply.os } : {}),
        text: postedBubbles[idx],
        at: sentIso,
        world: event.targetWorld || "qqbot",
        channel: event.targetChannelId,
      });
    }
    if (res.sessionId) {
      latestChat.worldRouteSessionId = res.sessionId;
    }
    if (currentStyleHash) {
      latestChat.worldRouteStyleHash = currentStyleHash;
    }
    latestChat.updatedAt = sentIso;
    writeChatSessionAtomic(path.join(personasDir, safeId), latestChat);
    if (postedBubbles.length > 0 && event.targetWorld && event.targetChannelId) {
      sharedConversationFlowTracker.recordCompanionTurn({
        world: event.targetWorld,
        channelId: event.targetChannelId,
        texts: postedBubbles,
        nowMs: Date.now(),
      });
    }
  }

  const afterOut = await readLatestOutboundCount();
  const postedProactive = afterOut.replyCount > beforeOut.replyCount;
  const parsed = parseCompanionChatReply(res.text || "", { allowSilent: true });
  const cleanSummary = (parsed.text || parsed.action || parsed.os || res.text || "").replace(/\s+/g, " ").trim().slice(0, 160);

  recordSessionBudgetSpend({
    personaId: safeId,
    personasDir,
    track: "leisure",
    category: "world_proactive",
    world: event.targetWorld || "qqbot",
    provider,
    model: modelId,
    metrics: {
      promptTokens: res.metrics?.promptTokens,
      cachedTokens: res.metrics?.cachedTokens,
      responseTokens: res.metrics?.responseTokens,
      costUsd: res.metrics?.costUsd,
    },
    summary: postedProactive
      ? `自主活动并冒泡：${cleanSummary.slice(0, 60)}`
      : `自主巡检活动（静默）：${cleanSummary.slice(0, 60) || "无主动发言"}`,
    trigger: "idle_wakeup",
  });

  return {
    sessionId: res.sessionId,
    replyText: res.text,
    acted: (res.toolCallsCount ?? 0) > 0 || Boolean(cleanSummary),
    postedProactive,
    messagePreview: postedProactive ? cleanSummary : "",
    summary: cleanSummary,
    toolCallsCount: res.toolCallsCount,
  };
}

/**
 * Attaches EMA's non-blocking RFC-0006/RFC-0007 parallel prefix compactor & dreaming engine
 * to a companion's live persistent Penguin Route Session so that `short_prefix + remaining_tail < threshold`.
 */
function loadTrainedCheckpointPersonality(personaDir: string) {
  const checkpointPath = path.join(personaDir, "trained-checkpoint.json");
  if (!fs.existsSync(checkpointPath)) return undefined;
  try {
    const raw = JSON.parse(fs.readFileSync(checkpointPath, "utf8")) as {
      personality?: any;
    };
    if (raw?.personality && typeof raw.personality === "object") {
      return raw.personality;
    }
  } catch (err) {
    warnNonFatal("world-dispatch", err);
  }
  return undefined;
}

export function attachCompanionParallelConsolidator(options: {
  personaId: string;
  routeSessionId: string;
  personasDir: string;
  globalCfg: EmaGlobalConfig;
  runtime?: UseEmaRuntimeOptions;
  projectId?: string;
  pollIntervalMs?: number;
  contextBudgetThresholdTokens?: number;
}): ParallelRouteSessionConsolidatorHandle {
  const safeId = assertSafeId(options.personaId, "persona id");
  const persona = getPersona(safeId, options.personasDir, options.globalCfg);
  const charName =
    persona?.parsed?.persona?.persona?.display_name ||
    persona?.parsed?.persona?.persona?.name ||
    safeId;
  const protagonistName = persona?.profile?.owner || "主人";
  const agentId = toAgentId(safeId);
  const personaDir = path.join(options.personasDir, safeId);
  const statePath = path.join(personaDir, "cognitive-state.json");
  const archiveDbPath = path.join(personaDir, "cold-archive.sqlite");
  const projectId = options.projectId || "default_project";
  const { baseUrl, token } = resolvePenguinServerConnection(options.runtime?.dataRoot);

  const trainedPersonality = loadTrainedCheckpointPersonality(personaDir);
  const state = loadOrCreateCognitiveState({
    statePath,
    agentId,
    companionName: charName,
    protagonistName,
    ...(trainedPersonality ? { initialPersonality: trainedPersonality } : {}),
  });
  if (
    trainedPersonality?.goldenExemplars?.length &&
    (!state.personality.goldenExemplars || state.personality.goldenExemplars.length === 0)
  ) {
    state.personality.goldenExemplars = [...trainedPersonality.goldenExemplars];
  }

  const client = new PenguinServerLLMClient({ baseUrl, token, projectId });
  const dreamer = new EmaDreamEngine(
    {
      targetCharacter: charName,
      protagonistCharacter: protagonistName,
      companionAgentId: agentId,
      evaluatorAgentId: agentId,
      archiveDbPath,
      statePath,
      syncAgentOnDisk: true,
    },
    { client },
  );

  return startParallelRouteSessionConsolidator({
    dreamer,
    state,
    routeSessionId: options.routeSessionId,
    pollIntervalMs: options.pollIntervalMs ?? 60_000,
    minNewTurnsForCompact: 4,
    dreamEveryNScenes: 3,
    contextBudgetThresholdTokens: options.contextBudgetThresholdTokens ?? 48_000,
    refreshContextOnThreshold: true,
    appDataDir: options.globalCfg.appDataDir,
  });
}

/**
 * Creates a non-blocking Step-1 Micro-Dream (D_0) & Continuous Compression Dream (D_1)
 * coordinator for a live companion persona:
 * - D_0 forks the live Route Session after each processed message batch, archives raw turns
 *   losslessly into `cold-archive.sqlite`, and appends structured Memory Index entries.
 * - D_1 triggers automatically when the rendered Memory Index exceeds 32 KB, compressing down
 *   to <= 24 KB across multiple attempts verified by a Random Trajectory Selector + Blind Reader
 *   + Fact Teacher forgetting check.
 */
export function readCompanionDreamStatusSnapshot(options: {
  personaId: string;
  personasDir: string;
  globalCfg: EmaGlobalConfig;
  maxIndexBytes?: number;
  targetIndexBytes?: number;
}): MicroDreamCoordinatorStatus | null {
  const safeId = assertSafeId(options.personaId, "persona id");
  const persona = getPersona(safeId, options.personasDir, options.globalCfg);
  if (!persona) return null;

  const agentId = toAgentId(safeId);
  const personaDir = path.join(options.personasDir, safeId);
  const statePath = path.join(personaDir, "cognitive-state.json");
  const archiveDbPath = path.join(personaDir, "cold-archive.sqlite");

  let memoryIndex: any[] = [];
  let l1MemoryIndex: any[] = [];
  if (fs.existsSync(statePath)) {
    try {
      const raw = JSON.parse(fs.readFileSync(statePath, "utf8"));
      if (Array.isArray(raw?.memoryIndex)) memoryIndex = raw.memoryIndex;
      if (Array.isArray(raw?.l1MemoryIndex)) l1MemoryIndex = raw.l1MemoryIndex;
    } catch (err) {
    warnNonFatal("world-dispatch", err);
  }
  }
  const activeL0Count = memoryIndex.filter((m) => !m?.rolledUpIntoEpochId).length;
  const archiveSceneCount = fs.existsSync(archiveDbPath)
    ? readColdArchiveRecords(archiveDbPath).length
    : 0;

  return {
    agentId,
    routeSessionId: null,
    running: false,
    pendingD0: false,
    indexBytes: measureMemoryIndexBytes(memoryIndex, l1MemoryIndex),
    maxIndexBytes: options.maxIndexBytes ?? DEFAULT_D1_MAX_INDEX_BYTES,
    targetIndexBytes: options.targetIndexBytes ?? DEFAULT_D1_TARGET_INDEX_BYTES,
    activeL0Count,
    l1Count: l1MemoryIndex.length,
    archiveSceneCount,
    stateRevision: 0,
    syncedRevision: 0,
    agentsSyncPending: false,
    d0Runs: 0,
    d1Runs: 0,
    selectorId: "random-trajectory-selector",
    teacherId: "blind-reader-fact-teacher",
    lastD0: null,
    lastD1: null,
  };
}

const registeredMinimalD0Agents = new Set<string>();

export async function ensureMinimalD0EvaluatorAgent(
  globalCfg?: EmaGlobalConfig,
  runtime?: UseEmaRuntimeOptions,
  projectId = "default_project",
): Promise<string> {
  const appDataDir = resolveMinimalD0EvaluatorAppDataDir(globalCfg, runtime, projectId);
  if (!appDataDir) {
    return "default_agent";
  }

  const { baseUrl, token } = resolvePenguinServerConnection(runtime?.dataRoot);
  const regKey = `${baseUrl}::${projectId}::${appDataDir}`;
  if (!registeredMinimalD0Agents.has(regKey)) {
    try {
      const createRes = await fetch(
        `${baseUrl}/api/projects/${encodeURIComponent(projectId)}/agents`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            ...(token ? { authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify({
            agentId: EMA_D0_SUMMARIZER_AGENT_ID,
            name: "EMA D0 Summarizer",
            defaultPlugins: false,
          }),
          signal: AbortSignal.timeout(4000),
        },
      );
      if (createRes.ok || createRes.status === 409) {
        registeredMinimalD0Agents.add(regKey);
      }
    } catch (err) {
      warnNonFatal("world-dispatch:ensureMinimalD0EvaluatorAgent", err);
    }
  }

  return writeMinimalD0EvaluatorDiskFiles(appDataDir)
    ? EMA_D0_SUMMARIZER_AGENT_ID
    : "default_agent";
}

export function createCompanionMicroDreamCoordinator(options: {
  personaId: string;
  personasDir: string;
  globalCfg: EmaGlobalConfig;
  runtime?: UseEmaRuntimeOptions;
  projectId?: string;
  maxIndexBytes?: number;
  targetIndexBytes?: number;
  d1MaxAttempts?: number;
  d1SampleCount?: number;
  d0MinBatchTurns?: number;
  d0BatchDelayMs?: number;
  idleFlushMs?: number;
  tailRefreshThresholdTokens?: number;
  syncAgentsPolicy?: "immediate" | "on_idle_or_d1";
  activityStore?: EmaActivityStore;
  onOpenLoopsUpdated?: () => void;
}): EmaMicroDreamCoordinator {
  const safeId = assertSafeId(options.personaId, "persona id");
  const persona = getPersona(safeId, options.personasDir, options.globalCfg);
  if (!persona) {
    throw new Error(`Persona "${safeId}" not found in ${options.personasDir}.`);
  }
  const charName =
    persona.parsed?.persona?.persona?.display_name ||
    persona.parsed?.persona?.persona?.name ||
    safeId;
  const protagonistName = persona.profile?.owner || "主人";
  const agentId = toAgentId(safeId);
  const personaDir = path.join(options.personasDir, safeId);
  const personaTomlPath = path.join(personaDir, "persona.toml");
  const statePath = path.join(personaDir, "cognitive-state.json");
  const archiveDbPath = path.join(personaDir, "cold-archive.sqlite");
  const telemetryPath = path.join(personaDir, "dream-telemetry.jsonl");
  const projectId = options.projectId || "default_project";
  const { baseUrl, token } = resolvePenguinServerConnection(options.runtime?.dataRoot);

  const evaluatorAgentId = ensureMinimalD0EvaluatorAgentSync(
    options.globalCfg,
    options.runtime,
    projectId,
  );
  const ensureEvaluatorPromise =
    evaluatorAgentId === EMA_D0_SUMMARIZER_AGENT_ID
      ? ensureMinimalD0EvaluatorAgent(options.globalCfg, options.runtime, projectId).catch(
          () => evaluatorAgentId,
        )
      : Promise.resolve(evaluatorAgentId);

  const trainedPersonality = loadTrainedCheckpointPersonality(personaDir);
  const state = loadOrCreateCognitiveState({
    statePath,
    agentId,
    companionName: charName,
    protagonistName,
    ...(trainedPersonality ? { initialPersonality: trainedPersonality } : {}),
  });
  if (
    trainedPersonality?.goldenExemplars?.length &&
    (!state.personality.goldenExemplars || state.personality.goldenExemplars.length === 0)
  ) {
    state.personality.goldenExemplars = [...trainedPersonality.goldenExemplars];
  }

  const client = new PenguinServerLLMClient({ baseUrl, token, projectId });
  const activityStore = options.activityStore;
  const engine = new EmaMicroDreamEngine(
    {
      targetCharacter: charName,
      protagonistCharacter: protagonistName,
      companionAgentId: agentId,
      // Minimal zero-skill/zero-tool stateless agent for D0 & Blind Reader / Fact Teacher
      evaluatorAgentId,
      archiveDbPath,
      statePath,
      telemetryPath,
      appDataDir: options.globalCfg.appDataDir,
      personaTomlPath,
      syncAgentOnDisk: true,
      syncAgentsPolicy: options.syncAgentsPolicy ?? "on_idle_or_d1",
      model: {
        provider: "penguin-go",
        modelId: "gemini-3.8-flash",
        thinkingLevel: "low",
      },
      d0ExecutionMode: "incremental",
      d0Model: {
        provider: "penguin-go",
        modelId: "gemini-3.8-flash",
        thinkingLevel: "low",
      },
      d0ModelResolver: async () => {
        await ensureEvaluatorPromise;
        if (evaluatorAgentId === EMA_D0_SUMMARIZER_AGENT_ID) {
          const appDataDir = resolveMinimalD0EvaluatorAppDataDir(
            options.globalCfg,
            options.runtime,
            projectId,
          );
          if (appDataDir) {
            const { baseUrl: currentBaseUrl } = resolvePenguinServerConnection(
              options.runtime?.dataRoot,
            );
            const regKey = `${currentBaseUrl}::${projectId}::${appDataDir}`;
            if (!registeredMinimalD0Agents.has(regKey)) {
              await ensureMinimalD0EvaluatorAgent(
                options.globalCfg,
                options.runtime,
                projectId,
              ).catch(() => evaluatorAgentId);
            }
          }
        }
        const light = await resolveEffectivePersonaLightModel(
          safeId,
          options.personasDir,
          options.runtime,
          projectId,
        );
        return {
          provider: light.provider,
          modelId: light.modelId,
          thinkingLevel: "low",
        };
      },
      maxIndexBytes: options.maxIndexBytes,
      targetIndexBytes: options.targetIndexBytes,
      d1MaxAttempts: options.d1MaxAttempts,
      d1SampleCount: options.d1SampleCount,
      ...(activityStore
        ? {
            getOpenLoopsForScope: (route) =>
              activityStore
                .listOpenLoops({
                  statuses: ["open", "followed_up"],
                  world: route.world,
                  channelId: route.channelId,
                  scope: route.scope,
                  limit: 8,
                })
                .map((l) => ({ id: l.id, title: l.title, summary: l.summary })),
            onOpenLoopsExtracted: (payload) => {
              activityStore.applyD0OpenLoopDelta(payload);
              if (payload.extracted.length > 0) {
                options.onOpenLoopsUpdated?.();
              }
            },
          }
        : {}),
    },
    { client },
  );

  return new EmaMicroDreamCoordinator({
    engine,
    state,
    d0MinBatchTurns: options.d0MinBatchTurns ?? 4,
    d0BatchDelayMs: options.d0BatchDelayMs ?? 150_000,
    isActorEnabled: () => {
      const ks = getOrCreateKernelStore(options.globalCfg);
      return ks.ensurePresence(safeId).enabled && !ks.isKillSwitchDisabled("dreaming");
    },
    idleFlushMs: options.idleFlushMs ?? 10 * 60_000,
    tailRefreshThresholdTokens: options.tailRefreshThresholdTokens ?? 18_000,
    refreshSessionOnIdle: true,
    onIdleSessionRotate: (oldSessionId) => {
      try {
        const latestChat = getPersonaChatState(safeId, options.personasDir);
        if (latestChat.worldRouteSessionId === oldSessionId) {
          latestChat.worldRouteSessionId = undefined;
          latestChat.updatedAt = new Date().toISOString();
          writeChatSessionAtomic(personaDir, latestChat);
        }
      } catch (err) {
    warnNonFatal("world-dispatch", err);
  }
    },
  });
}

/**
 * Strictly read-only status snapshot for a persona's Open Loops, Dream Journal & Quiet Policy.
 */
function resolveFallbackPinnedQQRoute(
  personaId: string,
  globalCfg: EmaGlobalConfig,
): RouteKey | undefined {
  const qqDefault = globalCfg.world.qqbot?.defaultPersona?.trim();
  const qqBinding = globalCfg.world.bindings?.qqbot?.trim();
  const primaryBoundPersona = qqBinding || qqDefault;
  const isBoundToQQ = primaryBoundPersona === personaId;
  if (!isBoundToQQ) return undefined;
  const qqDbPath = globalCfg.world.qqbot?.dbPath;
  if (!qqDbPath || !fs.existsSync(qqDbPath)) return undefined;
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
    const ch = typeof row?.channel_id === "string" ? row.channel_id.trim() : "";
    if (!ch) return undefined;
    return { world: "qqbot", channelId: ch, scope: ch };
  } catch {
    return undefined;
  } finally {
    try {
      db?.close();
    } catch {
      // ignore
    }
  }
}

export function readCompanionActivityStatusSnapshot(options: {
  personaId: string;
  personasDir: string;
  globalCfg: EmaGlobalConfig;
  policy?: Partial<QuietPolicyConfig>;
}): {
  status: ActivitySchedulerStatus;
  openLoops: Array<{ id: string; title: string; status: string; scope: string; dueAtMs: number | null }>;
  recentJournal: Array<{ id: string; kind: string; mood: string; title: string; content: string; delivered: boolean; createdAtMs: number }>;
} | null {
  const safeId = assertSafeId(options.personaId, "persona id");
  const persona = getPersona(safeId, options.personasDir, options.globalCfg);
  if (!persona) return null;

  const dbPath = path.join(options.personasDir, safeId, "activities.sqlite");
  const personaActivityCfg = options.globalCfg.activities?.personas?.[safeId];
  const storedSleep = readStoredSleepScheduleOverride(safeId, options.globalCfg);
  const policy: QuietPolicyConfig = {
    ...DEFAULT_QUIET_POLICY,
    ...(personaActivityCfg?.quietPolicy || {}),
    ...storedSleep,
    ...(options.policy || {}),
  };
  const { dayStartMs, dayEndMs } = getLocalTimeParts(Date.now(), policy.timeZone);
  const pinnedRoute = personaActivityCfg
    ? {
        world: personaActivityCfg.world,
        channelId: personaActivityCfg.channelId,
        scope: personaActivityCfg.scope,
      }
    : resolveFallbackPinnedQQRoute(safeId, options.globalCfg);
  const snap = readActivityStoreSnapshot(dbPath, dayStartMs, dayEndMs, pinnedRoute);
  const wakeBand = resolveEffectiveWakeBand({
    minWakeMinutes: personaActivityCfg?.minWakeMinutes ?? (personaActivityCfg?.heartbeatIntervalMinutes ? undefined : 20),
    maxWakeMinutes: personaActivityCfg?.maxWakeMinutes ?? (personaActivityCfg?.heartbeatIntervalMinutes ? undefined : 45),
    heartbeatIntervalMinutes: personaActivityCfg?.heartbeatIntervalMinutes,
  });
  const registeredActivities = ["actor-session-idle-wakeup"];

  return {
    status: {
      running: false,
      timerActive: false,
      rhythmMode: "organic",
      nextWakeAtMs: null,
      nextWakeReason: null,
      minWakeMinutes: wakeBand.minWakeMinutes,
      maxWakeMinutes: wakeBand.maxWakeMinutes,
      tickCount: 0,
      openLoopsCount: snap.openLoopsCount,
      journalCount: snap.journalCount,
      personaSentTodayCount: snap.deliveryStats.personaSentTodayCount,
      targetUnansweredStreak: snap.deliveryStats.targetUnansweredStreak,
      targetLastInboundAtMs: snap.deliveryStats.targetLastInboundAtMs,
      pinnedRoute: pinnedRoute
        ? {
            ...pinnedRoute,
            ...(personaActivityCfg?.label ? { label: personaActivityCfg.label } : {}),
          }
        : null,
      allowRouteDrift: false,
      lastActiveRoute: snap.deliveryStats.lastActiveRoute,
      quietPolicy: policy,
      registeredActivities,
      lastTick: null,
      recentTicks: [],
    },
    openLoops: snap.openLoops.map((l) => ({
      id: l.id,
      title: l.title,
      status: l.status,
      scope: l.scope,
      dueAtMs: l.dueAtMs,
    })),
    recentJournal: snap.recentJournal.map((j) => ({
      id: j.id,
      kind: j.kind,
      mood: j.mood,
      title: j.title,
      content: j.content,
      delivered: j.delivered,
      createdAtMs: j.createdAtMs,
    })),
  };
}

/**
 * Delivers an approved `ProactiveIntent` directly through the bound World adapter's controlled
 * `message.post` endpoint (strictly 1 message, strictly bound to `intent.world` + `intent.channelId`,
 * returning real adapter ACK). Never lets an unbounded `allow-all` session redirect the target.
 */
export async function deliverProactiveIntentToWorld(
  personaId: string,
  intent: ProactiveIntent,
  worldHub: SharedWorldHub,
  personasDir = getPersonasDir(),
  globalCfg?: EmaGlobalConfig,
): Promise<DeliverIntentOutcome> {
  let safeId: string;
  let safeWorld: string;
  try {
    safeId = assertSafeId(personaId, "persona id");
    safeWorld = assertSafeId(intent.world, "world id");
  } catch {
    return { status: "failed", reason: "invalid_route_identifier" };
  }

  const effectiveCfg =
    globalCfg ??
    ensureEmaGlobalConfig({
      dataRoot: getDataRootOverride() ?? undefined,
      personasDir,
    });
  const deliverKernel = getOrCreateKernelStore(effectiveCfg);
  const presence = deliverKernel.ensurePresence(safeId);
  if (!presence.enabled) {
    return { status: "abstained", reason: "actor_disabled" };
  }
  if (
    deliverKernel.isKillSwitchDisabled("proactive_outbound") ||
    ((safeWorld === "qqbot" || safeWorld.startsWith("qq")) &&
      deliverKernel.isKillSwitchDisabled("qq_proactive"))
  ) {
    return { status: "abstained", reason: "kill_switch_blocked" };
  }
  const prefCat =
    intent.reason === "thought_share"
      ? "thought_share"
      : intent.reason === "commitment_followup"
        ? "commitment_followup"
        : intent.reason === "user_checkin"
          ? "user_checkin"
          : "life_share";
  const deliverPref = deliverKernel.getProactivePreferences(safeId).find((p) => p.category === prefCat);
  if (
    deliverPref &&
    (!deliverPref.enabled || (deliverPref.pausedUntilMs !== null && deliverPref.pausedUntilMs > Date.now()))
  ) {
    return { status: "abstained", reason: deliverPref.pauseReason || "proactive_preference_blocked" };
  }
  let charName = safeId;
  try {
    const persona = getPersona(safeId, personasDir, globalCfg);
    charName =
      persona?.parsed?.persona?.persona?.display_name ||
      persona?.parsed?.persona?.persona?.name ||
      safeId;
  } catch {
    return { status: "failed", reason: "persona_lookup_failed" };
  }

  const text = intent.message.trim();
  if (!text) {
    return { status: "abstained", reason: "empty_proactive_message" };
  }

  const routePath = `/world/${encodeURIComponent(safeWorld)}/actions/message.post`;
  const mountedRoutes = worldHub.router.listRoutes();
  const hasPostRoute = mountedRoutes.some((r) => r.prefix === routePath);
  if (!hasPostRoute) {
    return { status: "failed", reason: `world_route_unavailable:${safeWorld}` };
  }

  try {
    const raw = await worldHub.router.read<unknown>(routePath, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        channelId: intent.channelId,
        message: text,
        content: text,
        sender: safeId,
        senderName: charName,
        actorId: `actor:${safeId}`,
        actorName: charName,
        proactive: true,
      }),
    });

    let payload: Record<string, unknown> | undefined;
    if (raw instanceof Response) {
      if (!raw.ok) {
        const errBody = (await raw.text().catch(() => "")).replace(/\s+/g, " ").trim().slice(0, 260);
        return {
          status: "failed",
          reason: errBody ? `world_adapter_http_${raw.status}:${errBody}` : `world_adapter_http_${raw.status}`,
        };
      }
      const bodyText = await raw.text().catch(() => "");
      if (bodyText.trim()) {
        try {
          payload = JSON.parse(bodyText) as Record<string, unknown>;
        } catch {
          return { status: "failed", reason: "world_adapter_invalid_ack" };
        }
      }
    } else if (raw && typeof raw === "object" && !Array.isArray(raw)) {
      payload = raw as Record<string, unknown>;
    }

    if (!payload) {
      return { status: "failed", reason: "world_adapter_missing_ack" };
    }
    if (payload.ok !== true) {
      return { status: "failed", reason: "world_adapter_rejected_post" };
    }

    const nestedResult =
      payload.result && typeof payload.result === "object" && !Array.isArray(payload.result)
        ? (payload.result as Record<string, unknown>)
        : undefined;
    const nestedItem =
      payload.item && typeof payload.item === "object" && !Array.isArray(payload.item)
        ? (payload.item as Record<string, unknown>)
        : undefined;
    const adapterMessageId =
      typeof nestedResult?.id === "string" && nestedResult.id.trim()
        ? nestedResult.id.trim()
        : typeof nestedItem?.id === "string" && nestedItem.id.trim()
          ? nestedItem.id.trim()
          : typeof payload.id === "string" && payload.id.trim()
            ? payload.id.trim()
            : typeof payload.messageId === "string" && payload.messageId.trim()
              ? payload.messageId.trim()
              : undefined;

    if (!adapterMessageId) {
      return { status: "failed", reason: "world_adapter_missing_message_id" };
    }

    return { status: "delivered", adapterMessageId };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    const statusMatch = msg.match(/Route error \((\d{3})\)/);
    if (statusMatch) {
      return { status: "failed", reason: `world_adapter_http_${statusMatch[1]}` };
    }
    return { status: "failed", reason: "world_adapter_dispatch_error" };
  }
}

/**
 * Creates a per-persona `EmaActivityScheduler` with Open Loops, Dream Journal, Quiet Policy,
 * and strictly scope-filtered memory excerpts.
 */
const activeActivitySchedulers = new Map<string, EmaActivityScheduler>();

export function registerActiveActivityScheduler(personaId: string, scheduler: EmaActivityScheduler): void {
  activeActivitySchedulers.set(personaId, scheduler);
}

export function getActiveActivityScheduler(personaId: string): EmaActivityScheduler | undefined {
  return activeActivitySchedulers.get(personaId);
}

export function unregisterActiveActivityScheduler(personaId: string): void {
  activeActivitySchedulers.delete(personaId);
}

export function readStoredSleepScheduleOverride(
  personaId: string,
  globalCfg: EmaGlobalConfig,
): Partial<QuietPolicyConfig> {
  try {
    const store = getOrCreateKernelStore(globalCfg);
    const raw = store.getMeta(`sleep_schedule:${personaId}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Partial<QuietPolicyConfig>;
    const out: Partial<QuietPolicyConfig> = {};
    if (typeof parsed.quietHoursStartMinute === "number") {
      out.quietHoursStartMinute = parsed.quietHoursStartMinute;
    }
    if (typeof parsed.quietHoursEndMinute === "number") {
      out.quietHoursEndMinute = parsed.quietHoursEndMinute;
    }
    if (typeof parsed.timeZone === "string" && parsed.timeZone.trim()) {
      out.timeZone = parsed.timeZone.trim();
    }
    return out;
  } catch {
    return {};
  }
}

export function createCompanionActivityScheduler(options: {
  personaId: string;
  personasDir: string;
  globalCfg: EmaGlobalConfig;
  runtime?: UseEmaRuntimeOptions;
  projectId?: string;
  policy?: Partial<QuietPolicyConfig>;
  heartbeatIntervalMs?: number;
  deliverIntent?: (intent: ProactiveIntent) => Promise<DeliverIntentOutcome>;
  onActorWakeupCompleted?: (sessionId: string) => void;
  onQuietHoursTransition?: (event: { inQuietHours: boolean; nowMs: number; isInitialStart: boolean }) => void | Promise<void>;
}): EmaActivityScheduler {
  const safeId = assertSafeId(options.personaId, "persona id");
  const persona = getPersona(safeId, options.personasDir, options.globalCfg);
  if (!persona) {
    throw new Error(`Persona "${safeId}" not found in ${options.personasDir}.`);
  }
  const personaDir = path.join(options.personasDir, safeId);
  const statePath = path.join(personaDir, "cognitive-state.json");
  const activitiesDbPath = path.join(personaDir, "activities.sqlite");
  const projectId = options.projectId || "default_project";

  const store = new EmaActivityStore(activitiesDbPath);
  const registry = new EmaActivityRegistry();

  const personaActivityCfg = options.globalCfg.activities?.personas?.[safeId];
  const pinnedRoute = personaActivityCfg
    ? {
        world: personaActivityCfg.world,
        channelId: personaActivityCfg.channelId,
        scope: personaActivityCfg.scope,
      }
    : resolveFallbackPinnedQQRoute(safeId, options.globalCfg);
  const storedSleep = readStoredSleepScheduleOverride(safeId, options.globalCfg);
  const effectivePolicy: Partial<QuietPolicyConfig> = {
    ...(personaActivityCfg?.quietPolicy || {}),
    ...storedSleep,
    ...(options.policy || {}),
  };
  const hasExplicitHeartbeat =
    (options.heartbeatIntervalMs && Number.isFinite(options.heartbeatIntervalMs) && options.heartbeatIntervalMs > 0) ||
    Boolean(personaActivityCfg?.heartbeatIntervalMinutes);
  const wakeBand = resolveEffectiveWakeBand({
    minWakeMinutes: personaActivityCfg?.minWakeMinutes ?? (hasExplicitHeartbeat ? undefined : 20),
    maxWakeMinutes: personaActivityCfg?.maxWakeMinutes ?? (hasExplicitHeartbeat ? undefined : 45),
    heartbeatIntervalMinutes:
      options.heartbeatIntervalMs && Number.isFinite(options.heartbeatIntervalMs) && options.heartbeatIntervalMs > 0
        ? Math.round(options.heartbeatIntervalMs / 60_000)
        : personaActivityCfg?.heartbeatIntervalMinutes,
  });

  // Single-Actor Execution Invariant: route ALL idle wakeups directly into the companion's ONE
  // persistent `actor.session` (zero `default_agent` split-brain surrogates).
  return new EmaActivityScheduler({
    store,
    registry,
    policy: effectivePolicy,
    pinnedRoute,
    pinnedLabel: personaActivityCfg?.label,
    // Production never drifts silently: requires explicit [activities.personas.<id>] pinned route!
    allowRouteDrift: false,
    minWakeMinutes: wakeBand.minWakeMinutes,
    maxWakeMinutes: wakeBand.maxWakeMinutes,
    getCognitiveSocialContext: () => {
      try {
        const stateFile = path.join(personaDir, "cognitive-state.json");
        if (!fs.existsSync(stateFile)) return {};
        const parsed = JSON.parse(fs.readFileSync(stateFile, "utf8")) as {
          softThreads?: Array<{ topic: string; context: string; updatedAt?: string }>;
          commonGround?: any;
        };
        return {
          ...(Array.isArray(parsed.softThreads) ? { softThreads: parsed.softThreads } : {}),
          ...(parsed.commonGround && typeof parsed.commonGround === "object"
            ? { commonGround: parsed.commonGround }
            : {}),
        };
      } catch {
        return {};
      }
    },
    runIdleWakeupInActorSession: async (input) => {
      const outcome = await dispatchWorldIdleWakeupToAgentSession(
        safeId,
        {
          ...input,
          interestsTopics: personaActivityCfg?.interests?.topics,
        },
        options.personasDir,
        {
          projectId,
          runtime: options.runtime,
          globalCfg: options.globalCfg,
        },
      );
      if (outcome.sessionId) {
        options.onActorWakeupCompleted?.(outcome.sessionId);
      }
      return outcome;
    },
    // Strictly filter to L0 items tagged with the exact target scope (never leak DM items to groups!)
    getScopedMemoryExcerpt: (scope: string) => {
      if (!scope || !fs.existsSync(statePath)) return "";
      try {
        const raw = JSON.parse(fs.readFileSync(statePath, "utf8"));
        const allL0 = Array.isArray(raw?.memoryIndex) ? raw.memoryIndex : [];
        const scopedL0 = allL0
          .filter(
            (m: any) =>
              typeof m?.setting === "string" &&
              m.setting.includes(scope) &&
              !m.rolledUpIntoEpochId,
          )
          .slice(-4);
        if (scopedL0.length === 0) return "";
        return formatMemoryIndexMarkdown(scopedL0, []);
      } catch {
        return "";
      }
    },
    onQuietHoursTransition: options.onQuietHoursTransition,
    deliverIntent: options.deliverIntent,
  });
}

/**
 * Delivers an RFC-0001 `<Input>` XML batch into the companion's persistent Penguin Agent Session.
 * Unlike stateless `sendPersonaChatMessage`, the Agent keeps full session memory/KV cache,
 * executes `ema world post` directly to reply (or send multiple bubbles / schedule delayed
 * messages via background commands), and never scrapes plain text to auto-send.
 */
export async function dispatchWorldInputToAgentSession(
  personaId: string,
  batch: ReadonlyArray<EmaInput>,
  personasDir = getPersonasDir(),
  options?: {
    provider?: string;
    modelId?: string;
    projectId?: string;
    runtime?: UseEmaRuntimeOptions;
    globalCfg?: EmaGlobalConfig;
    mediaScratchpad?: EmaMediaScratchpad;
  },
): Promise<{
  personaId: string;
  sessionId: string;
  replyText: string;
  toolCallsCount: number;
  handledByAgent: true;
}> {
  const safeId = assertSafeId(personaId, "persona id");
  assertKernelActorEnabled(safeId, personasDir, options?.globalCfg, options?.runtime);
  if (batch.length === 0) {
    return {
      personaId: safeId,
      sessionId: "",
      replyText: "",
      toolCallsCount: 0,
      handledByAgent: true,
    };
  }
  const rawPrimaryWorld = batch[0]?.world?.trim() || "";
  const rawPrimaryChannel = batch[0]?.partId?.trim() || "";
  if (!rawPrimaryWorld || !rawPrimaryChannel) {
    throw new Error("[EMA Route Isolation] Cannot dispatch batch without world and channelId.");
  }
  for (const item of batch) {
    if (item.world !== rawPrimaryWorld || item.partId !== rawPrimaryChannel) {
      throw new Error(
        "[EMA Route Isolation] Refusing mixed-route batch dispatch across multiple worlds or channels.",
      );
    }
  }
  const inboundNowMs = Date.now();
  const rawJoinedText = batch.map((m) => m.content || "").join(" ").trim();
  try {
    const kStore = resolveKernelStoreForDispatch(personasDir, options?.globalCfg, options?.runtime);
    const activePrefs = kStore.getProactivePreferences(safeId);
    for (const pref of activePrefs) {
      if (pref.enabled || pref.pauseReason === "consecutive_unanswered_7d") {
        kStore.recordProactiveReplyOutcome(safeId, pref.category, "user_replied", inboundNowMs);
      }
    }
    if (NATURAL_PROACTIVE_UNSUBSCRIBE_RE.test(rawJoinedText)) {
      kStore.recordProactiveReplyOutcome(safeId, "life_share", "natural_unsubscribe", inboundNowMs);
      kStore.recordProactiveReplyOutcome(safeId, "thought_share", "natural_unsubscribe", inboundNowMs);
    }
  } catch (err) {
    warnNonFatal("world-dispatch:proactive-outcome", err);
  }
  const chat = getPersonaChatState(safeId, personasDir);
  const persona = getPersona(safeId, personasDir, options?.globalCfg);
  const charName =
    persona?.parsed?.persona?.persona?.display_name ||
    persona?.parsed?.persona?.persona?.name ||
    safeId;
  const protagonistName =
    persona?.profile?.owner ||
    (persona?.parsed?.persona as any)?.dataset?.protagonist_character ||
    "主人";
  const projectId = options?.projectId || "default_project";
  const { baseUrl, token } = resolvePenguinServerConnection(options?.runtime?.dataRoot);

  await ensureRegisteredPenguinAgent(
    safeId,
    charName,
    personasDir,
    options?.globalCfg,
    options?.runtime,
    projectId,
  );

  const resolvedModel = await resolveEffectivePersonaModel(
    safeId,
    personasDir,
    options?.runtime,
    projectId,
    { provider: options?.provider, modelId: options?.modelId },
  );
  let provider = resolvedModel.provider;
  let modelId = resolvedModel.modelId;

  const nowMs = Date.now();
  const explicitWorldUrl = process.env.EMA_WORLD_URL?.trim() || undefined;

  let effectiveBatch: ReadonlyArray<EmaInput> = batch;
  let inlineImageUrls: string[] = [];
  const hasAttachments = batch.some((item) => item.attachments && item.attachments.length > 0);
  if (hasAttachments) {
    let tempScratchpad: EmaMediaScratchpad | null = null;
    const scratchpad =
      options?.mediaScratchpad ??
      (options?.globalCfg?.world?.dataDir
        ? (tempScratchpad = new EmaMediaScratchpad({
            dir: path.join(options.globalCfg.world.dataDir, "media-scratchpad"),
          }))
        : null);
    if (scratchpad) {
      try {
        const prepared = await scratchpad.prepareBatch(batch);
        effectiveBatch = prepared.batch;
        inlineImageUrls = prepared.inlineImages.map((img) => img.imageUrl);
      } finally {
        tempScratchpad?.dispose();
      }
    }
  }

  const primaryWorld = effectiveBatch[0]?.world?.trim() || "";
  const primaryChannel = effectiveBatch[0]?.partId?.trim() || "";
  if (!primaryWorld || !primaryChannel) {
    throw new Error("[EMA Route Isolation] Cannot dispatch batch without world and channelId.");
  }
  for (const item of effectiveBatch) {
    if (item.world !== primaryWorld || item.partId !== primaryChannel) {
      throw new Error(
        "[EMA Route Isolation] Refusing mixed-route batch dispatch across multiple worlds or channels.",
      );
    }
  }

  const joinedUserText = effectiveBatch.map((m) => m.content || "").join(" ").trim();
  const flowState = sharedConversationFlowTracker.recordUserTurn({
    world: primaryWorld,
    channelId: primaryChannel,
    text: joinedUserText,
    nowMs,
  });

  const effectiveAppDataDir =
    options?.globalCfg?.appDataDir ||
    (options?.runtime?.dataRoot
      ? path.join(options.runtime.dataRoot, "projects", projectId)
      : loadEmaGlobalConfig().appDataDir);
  const agentsMdPath = path.join(effectiveAppDataDir, "agents", chat.agentId, "agent_state", "AGENTS.md");
  const currentStyleHash = computeAgentsStylePrefixHash(agentsMdPath);

  // Unified single-stream foreground route session (`actor.session`) per companion (RFC-0001 / RFC-0007).
  // Automatically rotates when AGENTS.md style/persona sections change or after idle context slimming.
  const targetSessionId =
    chat.worldRouteSessionId &&
    currentStyleHash &&
    chat.worldRouteStyleHash &&
    chat.worldRouteStyleHash !== currentStyleHash
      ? undefined
      : chat.worldRouteSessionId;

  // Normalize opaque hex QQ OpenIDs (e.g. 4B2092CD...) to the friendly protagonist name when no
  // human nickname is available, so the companion doesn't slip into distant stranger/third-person tone.
  const normalizedBatch: ReadonlyArray<EmaInput> = effectiveBatch.map((item) => {
    const friendlyName = normalizeFriendlySpeakerName(
      item.sender?.name,
      item.sender?.id,
      protagonistName,
    );
    if (friendlyName === item.sender?.name) return item;
    return {
      ...item,
      sender: {
        ...item.sender,
        name: friendlyName,
      },
    };
  });

  // When booting a freshly rotated slim session, pass a compact 6-turn bilateral recap (including
  // the companion's own recent voice!) so continuity and persona tone stay 100% intact.
  const recentTurnsRecap =
    !targetSessionId && Array.isArray(chat.messages) && chat.messages.length > 0
      ? [
          `<RecentTurns note="刚完成空闲上下文瘦身，以下为最近几轮双边衔接记忆">`,
          ...chat.messages
            .slice(-6)
            .map((m) => {
              const speakerLabel =
                m.role === "companion"
                  ? charName
                  : normalizeFriendlySpeakerName(m.senderName, m.senderId, protagonistName);
              return `  <Turn speaker="${escapeXml(speakerLabel)}">${escapeXml((m.text || "").slice(0, 140))}</Turn>`;
            }),
          `</RecentTurns>`,
        ].join("\n")
      : undefined;

  const prompt = buildWorldAgentTurnPrompt(normalizedBatch, nowMs, explicitWorldUrl, {
    inlineImagesCount: inlineImageUrls.length,
    personaId: safeId,
    flowState,
    recentTurnsRecap,
  });

  const batchKey = normalizedBatch.map((m) => m.id || String(m.timestamp || nowMs)).join(",");
  const inputGate = acquireWorldExecutionGate(safeId, `world-input:${safeId}:${primaryWorld}:${primaryChannel}:${batchKey}`, personasDir, options?.globalCfg, options?.runtime);
  const client = new PenguinServerLLMClient({ baseUrl, token, projectId });
  let res;
  try {
    res = await client.runInPersistentSession(prompt, {
    sessionId: targetSessionId,
    agentId: chat.agentId,
    projectId,
    provider,
    modelId,
    approvalMode: "allow-all",
    thinkingLevel: "low",
    title: `${charName} · ${primaryWorld} 常驻会话`,
    ...(inlineImageUrls.length > 0 ? { images: inlineImageUrls } : {}),
  });
    if (res.provider && res.modelId) {
      provider = res.provider;
      modelId = res.modelId;
    }
    inputGate.settle("completed");
  } catch (err) {
    inputGate.settle("delivery_unknown");
    throw err;
  }

  // Re-read latest chat-session.json right before appending visibility rows so Studio turns are not clobbered.
  const nowIso = new Date(nowMs).toISOString();
  const latestChat = getPersonaChatState(safeId, personasDir);
  for (const item of normalizedBatch) {
    const attLabels = (item.attachments ?? []).map((att) =>
      att.kind === "image" || att.kind === "sticker" ? "[图片]" : `[${att.kind}]`,
    );
    const displayText = [item.content, ...attLabels].filter(Boolean).join(" ").trim();
    latestChat.messages.push({
      id: item.id || `msg_u_${nowMs}`,
      role: "user",
      speaker: "player",
      text: displayText || "[附件]",
      at: new Date(item.timestamp || nowMs).toISOString(),
      world: item.world,
      channel: item.partId,
      senderId: item.sender.id,
      senderName: item.sender.name,
    });
  }
  const postedReplyBubbles = extractOutboundMessageTextsFromToolCalls(res.toolCalls);
  const parsedCompanionReply = parseCompanionChatReply(res.text || "", { allowSilent: true });
  const replySentIso = new Date().toISOString();
  for (let idx = 0; idx < postedReplyBubbles.length; idx++) {
    latestChat.messages.push({
      id: `msg_c_${nowMs}_${idx}`,
      role: "companion",
      speaker: safeId,
      ...(idx === 0 && parsedCompanionReply.os ? { os: parsedCompanionReply.os } : {}),
      text: postedReplyBubbles[idx],
      at: replySentIso,
      world: primaryWorld,
      channel: primaryChannel,
    });
  }
  latestChat.worldRouteSessionId = res.sessionId;
  if (currentStyleHash) {
    latestChat.worldRouteStyleHash = currentStyleHash;
  }
  latestChat.updatedAt = nowIso;
  writeChatSessionAtomic(path.join(personasDir, safeId), latestChat);
  if (postedReplyBubbles.length > 0) {
    sharedConversationFlowTracker.recordCompanionTurn({
      world: primaryWorld,
      channelId: primaryChannel,
      texts: postedReplyBubbles,
      nowMs: Date.now(),
    });
  }

  recordSessionBudgetSpend({
    personaId: safeId,
    personasDir,
    track: "essential",
    category: "chat_reply",
    world: batch[0]?.world || "qqbot",
    provider,
    model: modelId,
    metrics: {
      promptTokens: res.metrics?.promptTokens,
      cachedTokens: res.metrics?.cachedTokens,
      responseTokens: res.metrics?.responseTokens,
      costUsd: res.metrics?.costUsd,
    },
    summary: `回复 ${batch[0]?.world || "外部世界"} 消息 (${batch.length} 条)`,
    trigger: "user_request",
  });

  return {
    personaId: safeId,
    sessionId: res.sessionId,
    replyText: res.text,
    toolCallsCount: res.toolCallsCount,
    handledByAgent: true,
  };
}

