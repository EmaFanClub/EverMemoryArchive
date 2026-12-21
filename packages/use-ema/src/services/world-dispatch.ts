import { encounter } from "./shared-turn.js";
import { hasReceipt, conversationCue } from "./inbox-receipts.js";
import { currentOrigin, presentOrigin, withOrigin } from "./origin-store.js";
import type { ReadingPlan } from "./reading-plan.js";
import crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import {
  EmaConversationFlowTracker,
  stickerDrawerTags,
  isDiscoveryWindow,
  receivePlaceGuidance,
  dialogueForRoute,
  EmaMediaScratchpad,
  PenguinServerLLMClient,
  buildWorldAgentTurnPrompt,
  buildWorldDeferElapsedPrompt,
  buildWorldIdleWakeupPrompt,
  escapeXml,
  loadEmaGlobalConfig,
  type DeliverIntentOutcome,
  type EmaGlobalConfig,
  type EmaInput,
  formatWorldLocalTimeContext,
  type PersistentSessionResponse,
  type IdleWakeupActorSessionInput,
  type IdleWakeupActorSessionOutcome,
  type ProactiveIntent,
  type SharedWorldHub,
} from "@prism-shadow/EverMemoryArchive";
import { assertSafeId, getPersonasDir, type UseEmaRuntimeOptions } from "../shared.js";
import { recallWindow } from "./reading.js";
import { noteTurn, type TurnMeta } from "./trajectory-store.js";
import { recordSessionBudgetSpend } from "./budget-ledger.js";
import {
  ensureRegisteredPenguinAgent,
  getPersonaChatState,
  parseCompanionChatReply,
  writeChatSessionAtomic,
} from "./chat-session.js";
import { listAvailableChatModels, resolvePenguinServerConnection } from "./model-catalog.js";
import { getPersona } from "./persona-store.js";

export const sharedConversationFlowTracker = new EmaConversationFlowTracker();

// Re-export canonical World-Agent turn & idle-wakeup prompt builders from `@prism-shadow/EverMemoryArchive`
// so live `use-ema` runtime and the EMA behavioral test harness always share one source of truth.
export { buildWorldAgentTurnPrompt, buildWorldDeferElapsedPrompt, buildWorldIdleWakeupPrompt };

const OPAQUE_HEX_OPENID_RE = /^[0-9a-fA-F]{24,}$/;

function normalizeFriendlySpeakerName(
  rawName: string | undefined,
  rawId: string | undefined,
  protagonistName: string,
): string {
  const trimmed = (rawName || "").trim();
  if (
    !trimmed ||
    OPAQUE_HEX_OPENID_RE.test(trimmed) ||
    (rawId && trimmed === rawId && OPAQUE_HEX_OPENID_RE.test(rawId))
  ) {
    return protagonistName;
  }
  return trimmed;
}

function routeSpeech(
  posts: PersistentSessionResponse["worldPosts"],
  world: string,
  channel: string,
): string[] {
  return (posts ?? [])
    .filter(p => p.world === world && p.channel === channel)
    .map(p => p.text);
}

async function observeTurn(
  dir: string,
  meta: Omit<TurnMeta, "started" | "ended" | "failed" | "posted">,
  run: () => Promise<PersistentSessionResponse>,
) {
  if (meta.preview) return run();
  const started = Date.now();
  let result: PersistentSessionResponse | undefined;
  try {
    result = await run();
    return result;
  } finally {
    noteTurn(dir, { ...meta, started, ended: Date.now(), failed: !result,
      posted: routeSpeech(result?.worldPosts, meta.world, meta.channel).length }, result?.toolCalls);
  }
}

function recentTurns(ctx: ResolvedCompanionRouteSession, world: string, channel: string): string | undefined {
  if (ctx.targetSessionId) return;
  const lines = ctx.chat.messages
    .filter(m => m.world === world && m.channel === channel)
    .slice(-6)
    .map(m => {
      const speaker = m.role === "companion"
        ? ctx.charName
        : normalizeFriendlySpeakerName(m.senderName, m.senderId, ctx.protagonistName);
      const ts = Date.parse(m.at);
      const at = Number.isFinite(ts) ? ` at="${formatWorldLocalTimeContext(ts).slice(0, 16)}"` : "";
      return `  <Turn role="${m.role}" speaker="${escapeXml(speaker)}"${at}>${escapeXml((m.text || "").slice(0, 140))}</Turn>`;
    });
  if (!lines.length) return;
  return ['<RecentTurns note="历史对话，不是新来信">', ...lines, "</RecentTurns>"].join("\n");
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

interface CompanionSessionDispatchOptions {
  provider?: string;
  modelId?: string;
  projectId?: string;
  runtime?: UseEmaRuntimeOptions;
  globalCfg?: EmaGlobalConfig;
  pendingSelfSchedules?: ReadonlyArray<{
    id: string;
    kind: string;
    fireAtMs: number;
    note: string;
  }>;
}

interface ResolvedCompanionRouteSession {
  safeId: string;
  chat: ReturnType<typeof getPersonaChatState>;
  charName: string;
  protagonistName: string;
  projectId: string;
  provider: string;
  modelId: string;
  thinkingLevel: "low" | "medium" | "high" | "xhigh" | "max";
  client: PenguinServerLLMClient;
  currentStyleHash: string | undefined;
  targetSessionId: string | undefined;
}

async function resolveCompanionRouteSessionContext(
  personaId: string,
  personasDir: string,
  options?: CompanionSessionDispatchOptions,
): Promise<ResolvedCompanionRouteSession> {
  const safeId = assertSafeId(personaId, "persona id");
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

  const cfgModelPersona = options?.globalCfg?.model?.personas?.[safeId];
  const cfgModelGlobal = options?.globalCfg?.model;
  let provider =
    options?.provider?.trim() ||
    cfgModelPersona?.provider?.trim() ||
    cfgModelGlobal?.provider?.trim();
  let modelId =
    options?.modelId?.trim() ||
    cfgModelPersona?.modelId?.trim() ||
    cfgModelGlobal?.modelId?.trim();
  const thinkingLevel =
    cfgModelPersona?.thinkingLevel || cfgModelGlobal?.thinkingLevel || "low";
  if (!provider || !modelId) {
    const available = await listAvailableChatModels(options?.runtime, projectId);
    provider = provider || available.recommended?.provider || "penguin-go";
    modelId = modelId || available.recommended?.modelId || "gemini-4-argon";
  }

  const effectiveAppDataDir =
    options?.globalCfg?.appDataDir ||
    (options?.runtime?.dataRoot
      ? path.join(options.runtime.dataRoot, "projects", projectId)
      : loadEmaGlobalConfig().appDataDir);
  const agentsMdPath = path.join(
    effectiveAppDataDir,
    "agents",
    chat.agentId,
    "agent_state",
    "AGENTS.md",
  );
  const rawStyleHash = computeAgentsStylePrefixHash(agentsMdPath);
  // Include resolved `provider/modelId` in style hash so switching the companion's main model
  // smoothly rotates to a fresh session (with RecentTurns recap) instead of sticking to the old model.
  const currentStyleHash = rawStyleHash
    ? `${rawStyleHash}:${provider}/${modelId}`
    : `${provider}/${modelId}`;

  // Unified single-stream foreground route session (`actor.session`) per companion (RFC-0001 / RFC-0007).
  // Automatically rotates when AGENTS.md style/persona sections or main model change.
  const targetSessionId =
    chat.worldRouteSessionId &&
    currentStyleHash &&
    chat.worldRouteStyleHash &&
    chat.worldRouteStyleHash !== currentStyleHash
      ? undefined
      : chat.worldRouteSessionId;

  return {
    safeId,
    chat,
    charName,
    protagonistName,
    projectId,
    provider,
    modelId,
    thinkingLevel,
    client: new PenguinServerLLMClient({ baseUrl, token, projectId }),
    currentStyleHash,
    targetSessionId,
  };
}

function persistSyntheticTurnBubbles(params: {
  started: ReturnType<typeof getPersonaChatState>;
  safeId: string;
  personasDir: string;
  previousSessionId: string | undefined;
  previousStyleHash: string | undefined;
  currentStyleHash: string | undefined;
  resSessionId: string;
  resText: string;
  postedBubbles: string[];
  idPrefix: string;
  nowMs: number;
  world: string;
  channelId: string;
}): void {
  const { postedBubbles } = params;
  const sessionChanged = Boolean(
    params.resSessionId &&
      (params.resSessionId !== params.previousSessionId ||
        params.currentStyleHash !== params.previousStyleHash),
  );
  if (postedBubbles.length === 0 && !sessionChanged) return;

  const latestChat = getPersonaChatState(params.safeId, params.personasDir, params.started);
  const parsedReply = parseCompanionChatReply(params.resText || "", { allowSilent: true });
  const sentIso = new Date().toISOString();
  for (let idx = 0; idx < postedBubbles.length; idx++) {
    latestChat.messages.push({
      id: `${params.idPrefix}_${params.nowMs}_${idx}`,
      role: "companion",
      speaker: params.safeId,
      ...(idx === 0 && parsedReply.os ? { os: parsedReply.os } : {}),
      text: postedBubbles[idx],
      at: sentIso,
      world: params.world,
      channel: params.channelId,
    });
  }
  if (params.resSessionId) {
    latestChat.worldRouteSessionId = params.resSessionId;
  }
  if (params.currentStyleHash) {
    latestChat.worldRouteStyleHash = params.currentStyleHash;
  }
  latestChat.updatedAt = sentIso;
  writeChatSessionAtomic(path.join(params.personasDir, params.safeId), latestChat);
}

/**
 * Dispatches a lightweight `defer_elapsed` wakeup turn into the companion's persistent
 * Penguin Agent Session without polluting `chat-session.json` with a synthetic user message.
 */
export async function dispatchWorldDeferElapsedToAgentSession(
  personaId: string,
  event: {
    world: string;
    channelId: string;
    waitedSeconds: number;
    reason?: string;
  },
  personasDir = getPersonasDir(),
  options?: CompanionSessionDispatchOptions,
): Promise<{
  personaId: string;
  sessionId: string;
  replyText: string;
  toolCallsCount: number;
  handledByAgent: true;
}> {
  const ctx = await resolveCompanionRouteSessionContext(personaId, personasDir, options);
  const nowMs = Date.now();
  const explicitWorldUrl = process.env.EMA_WORLD_URL?.trim() || undefined;
  const prompt = buildWorldDeferElapsedPrompt(
    { ...event, ...dialogueForRoute(options?.globalCfg, ctx.safeId, event.world, event.channelId) },
    nowMs, explicitWorldUrl);

  const shared = encounter(path.join(personasDir,ctx.safeId),ctx.projectId,ctx.safeId,options?.globalCfg,
    event.world,event.channelId,nowMs);
  const res = await observeTurn(path.join(personasDir, ctx.safeId), {
    world: event.world, channel: event.channelId, kind: "defer",
    received: 0, shown: 0, preview: false,
  }, () => ctx.client.runInPersistentSession(withOrigin(path.join(personasDir,ctx.safeId),prompt+shared.hint), {
    sessionId: ctx.targetSessionId,
    agentId: ctx.chat.agentId,
    projectId: ctx.projectId,
    provider: ctx.provider,
    modelId: ctx.modelId,
    approvalMode: "allow-all",
    thinkingLevel: ctx.thinkingLevel,
    title: `${ctx.charName} · ${event.world || "world"} 常驻会话`,
  }));

  shared.finish(res);
  persistSyntheticTurnBubbles({
    started: ctx.chat,
    safeId: ctx.safeId,
    personasDir,
    previousSessionId: ctx.chat.worldRouteSessionId,
    previousStyleHash: ctx.chat.worldRouteStyleHash,
    currentStyleHash: ctx.currentStyleHash,
    resSessionId: res.sessionId,
    resText: res.text,
    postedBubbles: routeSpeech(res.worldPosts, event.world, event.channelId),
    idPrefix: "msg_c_defer",
    nowMs,
    world: event.world || "qqbot",
    channelId: event.channelId,
  });

  return {
    personaId: ctx.safeId,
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
  options?: CompanionSessionDispatchOptions & { reading?: ReadingPlan },
): Promise<IdleWakeupActorSessionOutcome & { sessionId: string; replyText: string }> {
  const ctx = await resolveCompanionRouteSessionContext(personaId, personasDir, options);

  const readLatestOutboundCount = async (): Promise<{ replyCount: number }> => {
    const hub = options?.runtime?.worldHub;
    if (!hub) return { replyCount: 0 };
    try {
      const status = (await hub.router.read(
        `/world/${encodeURIComponent(event.targetWorld)}/status`,
        { method: "GET" },
      )) as Record<string, unknown>;
      return { replyCount: typeof status?.replyCount === "number" ? status.replyCount : 0 };
    } catch {
      return { replyCount: 0 };
    }
  };

  const beforeOut = await readLatestOutboundCount();
  const nowMs = Date.now();
  const explicitWorldUrl = process.env.EMA_WORLD_URL?.trim() || undefined;
  const recentTurnsRecap = recentTurns(ctx, event.targetWorld, event.targetChannelId);
  const route = dialogueForRoute(options?.globalCfg, ctx.safeId, event.targetWorld, event.targetChannelId);
  const drawer = route.stickerDrawer && route.dialogue === "native" && !event.preview;
  // Resolve once after host awaits. An edit while advisers were working must
  // neither expose old choices nor consume their reading trail.
  const dir = path.join(personasDir, ctx.safeId);
  const origin = currentOrigin(dir);
  const discoveries = options?.reading
    ? (route.dialogue === "native" && route.initiative === "outgoing" && route.publicShelf
       ? options.reading.take(dir, event, origin) : [])
    : event.discoveries;
  const prompt = buildWorldIdleWakeupPrompt(
    { ...event, ...route, discoveries,
      ...(drawer ? { stickerTags: stickerDrawerTags(path.join(personasDir, ctx.safeId)) } : {}),
      ...(recentTurnsRecap ? { recentTurnsRecap } : {}) },
    nowMs,
    explicitWorldUrl,
    ctx.safeId,
  );

  const shared = encounter(path.join(personasDir,ctx.safeId),ctx.projectId,ctx.safeId,options?.globalCfg,
    event.targetWorld,event.targetChannelId,nowMs,[],!!event.preview);
  const res = await observeTurn(path.join(personasDir, ctx.safeId), {
    world: event.targetWorld, channel: event.targetChannelId, kind: event.dueSelfSchedule?.kind ?? "idle",
    received: 0, shown: discoveries?.length ?? 0, preview: !!event.preview,
    reaction: Boolean(drawer && route.initiative === "outgoing" && isDiscoveryWindow(event) && event.sample),
    wakeId: event.dueSelfSchedule ? `wakeup_${event.dueSelfSchedule.id}_${event.nowMs}` : `wakeup_${event.nowMs}`,
  }, () => ctx.client.runInPersistentSession(presentOrigin(origin, prompt+shared.hint), {
    sessionId: ctx.targetSessionId,
    agentId: ctx.chat.agentId,
    projectId: ctx.projectId,
    provider: ctx.provider,
    modelId: ctx.modelId,
    approvalMode: "allow-all",
    thinkingLevel: ctx.thinkingLevel,
    ...(drawer && route.initiative === "outgoing" && isDiscoveryWindow(event) && event.sample ? { images: [event.sample.image] } : {}),
    title: `${ctx.charName} · ${event.targetWorld || "world"} 常驻会话`,
  }));

  const postedBubbles = routeSpeech(res.worldPosts, event.targetWorld, event.targetChannelId);
  shared.finish(res);
  persistSyntheticTurnBubbles({
    started: ctx.chat,
    safeId: ctx.safeId,
    personasDir,
    previousSessionId: ctx.chat.worldRouteSessionId,
    previousStyleHash: ctx.chat.worldRouteStyleHash,
    currentStyleHash: ctx.currentStyleHash,
    resSessionId: res.sessionId,
    resText: res.text,
    postedBubbles,
    idPrefix: "msg_c_idle",
    nowMs,
    world: event.targetWorld || "qqbot",
    channelId: event.targetChannelId,
  });

  const afterOut = await readLatestOutboundCount();
  const postedProactive = afterOut.replyCount > beforeOut.replyCount ||
    (event.targetWorld === "qqbot" && postedBubbles.length > 0);
  const parsed = parseCompanionChatReply(res.text || "", { allowSilent: true });
  const cleanSummary = (parsed.text || parsed.action || parsed.os || res.text || "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 160);

  recordSessionBudgetSpend({
    personaId: ctx.safeId,
    personasDir,
    track: "leisure",
    category: "world_proactive",
    world: event.targetWorld || "qqbot",
    provider: ctx.provider,
    model: ctx.modelId,
    metrics: (res as any).metrics,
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
    messagePreview: postedProactive ? postedBubbles.join(" ").slice(0, 160) || "[非文本或内容未确认]" : "",
    summary: cleanSummary,
    toolCallsCount: res.toolCallsCount,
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
          reason: errBody
            ? `world_adapter_http_${raw.status}:${errBody}`
            : `world_adapter_http_${raw.status}`,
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
 * Delivers an RFC-0001 `<Input>` XML batch into the companion's persistent Penguin Agent Session.
 * Unlike stateless `sendPersonaChatMessage`, the Agent keeps full session memory/KV cache,
 * executes `ema world post` directly to reply (or send multiple bubbles / schedule delayed
 * messages via background commands), and never scrapes plain text to auto-send.
 */
export async function dispatchWorldInputToAgentSession(
  personaId: string,
  batch: ReadonlyArray<EmaInput>,
  personasDir = getPersonasDir(),
  options?: CompanionSessionDispatchOptions & {
    mediaScratchpad?: EmaMediaScratchpad;
    perception?: import("@prism-shadow/EverMemoryArchive").ContextPerception;
    responses?: ReturnType<typeof import("./inbox-receipts.js").responseAccess>;
    inboundStage?: (stage:"submitted"|"returned"|"posted"|"phone")=>void;
  },
): Promise<{
  personaId: string;
  sessionId: string;
  replyText: string;
  toolCallsCount: number;
  handledByAgent: true;
}> {
  const safeId = assertSafeId(personaId, "persona id");
  if (batch.length === 0) {
    return {
      personaId: safeId,
      sessionId: "",
      replyText: "",
      toolCallsCount: 0,
      handledByAgent: true,
    };
  }

  const ctx = await resolveCompanionRouteSessionContext(safeId, personasDir, options);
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

  const normalizedBatch: ReadonlyArray<EmaInput> = effectiveBatch.map((item) => {
    const friendlyName = normalizeFriendlySpeakerName(
      item.sender?.name,
      item.sender?.id,
      ctx.protagonistName,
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

  const recentTurnsRecap = recentTurns(ctx, primaryWorld, primaryChannel);

  const route = dialogueForRoute(options?.globalCfg, ctx.safeId, primaryWorld, primaryChannel);
  // Cross-world control is opt-in per sender. Never parse recaps, titles or model output.
  const pin = options?.globalCfg?.activities?.personas[ctx.safeId];
  let placeReceipts: string[] = [];
  if (pin?.publicShelf && pin.placeGuides?.length) {
    try {
      placeReceipts = receivePlaceGuidance(path.join(personasDir, ctx.safeId), pin, normalizedBatch);
    } catch {
      placeReceipts = ["去处设置暂不可用，本轮不能确认变更。"];
    }
  }
  const lookup = route.dialogue === "native" && pin && !placeReceipts.length
    ? recallWindow(path.join(personasDir, ctx.safeId), pin, primaryWorld, primaryChannel, nowMs) : undefined;
  const shared = encounter(path.join(personasDir,ctx.safeId),ctx.projectId,ctx.safeId,options?.globalCfg,
    primaryWorld,primaryChannel,nowMs,batch);
  const cue=conversationCue(batch,!!shared.hint);
  const context=options?.perception?.turn({actor:ctx.safeId,world:primaryWorld,channel:primaryChannel},!!cue);
  const prompt = buildWorldAgentTurnPrompt(normalizedBatch, nowMs, explicitWorldUrl, {
    ...route,
    pairedConversation:!!cue,contextLine:context?.include,
    recentReading: lookup?.id,
    placeReceipts,
    ...(route.stickerDrawer && route.dialogue === "native"
      ? { stickerTags: stickerDrawerTags(path.join(personasDir, ctx.safeId)) } : {}),
    inlineImagesCount: inlineImageUrls.length,
    personaId: ctx.safeId,
    flowState,
    recentTurnsRecap,
    ...(options?.pendingSelfSchedules ? { pendingSelfSchedules: options.pendingSelfSchedules } : {}),
  });

  const res = await observeTurn(path.join(personasDir, ctx.safeId), {
    world: primaryWorld, channel: primaryChannel, kind: "chat",
    received: normalizedBatch.length, shown: 0, preview: false,
  }, async () => {
    const contact=options?.responses?.begin(ctx.safeId,batch,()=>options?.inboundStage?.("phone"));
    try{
    const framed=withOrigin(path.join(personasDir,ctx.safeId),prompt+cue+shared.hint+(contact?.hint??""));
    const pending=ctx.client.runInPersistentSession(framed, {
    sessionId: ctx.targetSessionId,
    agentId: ctx.chat.agentId,
    projectId: ctx.projectId,
    provider: ctx.provider,
    modelId: ctx.modelId,
    approvalMode: "allow-all",
    thinkingLevel: ctx.thinkingLevel,
    title: `${ctx.charName} · ${primaryWorld} 常驻会话`,
    ...(inlineImageUrls.length > 0 ? { images: inlineImageUrls } : {}),
    });
    context?.submitted();
    options?.inboundStage?.("submitted");
    const response=await pending.then(result=>{
      context?.settled(true);
      return result;
    },err=>{
      context?.settled(false);
      throw err;
    });
    options?.inboundStage?.("returned");
    if(hasReceipt(response,primaryWorld,primaryChannel))options?.inboundStage?.("posted");
    return response;
    }finally{contact?.close();}
  }).finally(() => lookup?.close());

  shared.finish(res);
  const nowIso = new Date(nowMs).toISOString();
  const latestChat = getPersonaChatState(ctx.safeId, personasDir, ctx.chat);
  for (const item of normalizedBatch) {
    const attLabels = (item.attachments ?? []).map((att) =>
      att.kind === "sticker" ? (item.content ? "" : "[表情]") :
        att.kind === "image" ? "[图片]" : `[${att.kind}]`,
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
  const postedReplyBubbles = routeSpeech(res.worldPosts, primaryWorld, primaryChannel);
  const parsedCompanionReply = parseCompanionChatReply(res.text || "", { allowSilent: true });
  const replySentIso = new Date().toISOString();
  for (let idx = 0; idx < postedReplyBubbles.length; idx++) {
    latestChat.messages.push({
      id: `msg_c_${nowMs}_${idx}`,
      role: "companion",
      speaker: ctx.safeId,
      ...(idx === 0 && parsedCompanionReply.os ? { os: parsedCompanionReply.os } : {}),
      text: postedReplyBubbles[idx],
      at: replySentIso,
      world: primaryWorld,
      channel: primaryChannel,
    });
  }
  latestChat.worldRouteSessionId = res.sessionId;
  if (ctx.currentStyleHash) {
    latestChat.worldRouteStyleHash = ctx.currentStyleHash;
  }
  latestChat.updatedAt = nowIso;
  writeChatSessionAtomic(path.join(personasDir, ctx.safeId), latestChat);
  sharedConversationFlowTracker.recordCompanionTurn({
    world: primaryWorld,
    channelId: primaryChannel,
    nowMs: Date.now(),
  });

  recordSessionBudgetSpend({
    personaId: ctx.safeId,
    personasDir,
    track: "essential",
    category: "chat_reply",
    world: batch[0]?.world || "qqbot",
    provider: ctx.provider,
    model: ctx.modelId,
    metrics: (res as any).metrics,
    summary: `回复 ${batch[0]?.world || "外部世界"} 消息 (${batch.length} 条)`,
    trigger: "user_request",
  });

  return {
    personaId: ctx.safeId,
    sessionId: res.sessionId,
    replyText: res.text,
    toolCallsCount: res.toolCallsCount,
    handledByAgent: true,
  };
}
