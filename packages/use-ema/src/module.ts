import { sendPersonaChatMessage } from "./studio-chat.js";
export { buildCompanionChatPrompt, assembleActorTurn, sendPersonaChatMessage } from "./studio-chat.js";
import { type SightReceipt } from "./services/turn-sight.js";
import {turnReceipt} from "./services/turn-receipts.js";
import { roomView } from "./services/room-turn.js";
/**
 * @penguinharness/use-ema - Companion Studio Backend & Route Handler
 *
 * Thin facade orchestrating modular services (persona-store, chat-session,
 * model-catalog, budget-ledger, world-dispatch) and domain route handlers
 * (archive-backup, world-budget).
 */

import * as path from "node:path";
import { DEFAULT_EMA_CONFIG, DEFAULT_PERSONALITY_FEATURE_CONFIG, EMA_AGENT_PRESETS, PERSONALITY_FEATURE_PRESETS, buildPersonalityFeaturePrompt, generateEmaAgent, generatePenguinSystemConfigYaml, getAgentPreset, getOrCreateSharedWorldHub, getPersonalityPreset, hasPersonalityFeature, installPersonalityFeatureToAgentsMd, validateEmaAgentConfig, type EmaAgentConfig, type EmaPersonalityFeatureConfig } from "@prism-shadow/EverMemoryArchive";
import { USE_EMA_SERVICE, USE_EMA_VERSION, assertSafeId, resolveEmaConfig, toErrorMessage, type UseEmaRuntimeOptions, type WorkbenchHost, type WorkbenchRequest, type WorkbenchResponse } from "./shared.js";
import { listAvailableChatModels } from "./services/model-catalog.js";
import {
  appendChapterLine,
  compileAndSyncPersona,
  createPersona,
  getPersona,
  importPersonaCard,
  listPersonaCards,
  listPersonas,
  personaExists,
  resolveTargetPersonaId,
  updatePersona,
  updatePersonaAvatar,
  updatePersonaProfile,
} from "./services/persona-store.js";
import { ChatArchiveError, readSavedChat, enqueueCompanionTurn, ensureRegisteredPenguinAgent, getPersonaChatState, resetPersonaChatState, type PersonaChatMessage } from "./services/chat-session.js";
import { handleArchiveAndBackupRoute } from "./routes/archive-backup.js";
import { handleWorldAndBudgetRoute } from "./routes/world-budget.js";

// Re-export canonical prompt builders & modular services for backward compatibility
export {
  buildWorldAgentTurnPrompt,
  buildWorldDeferElapsedPrompt,
  buildWorldIdleWakeupPrompt,
} from "@prism-shadow/EverMemoryArchive";
export {
  USE_EMA_SERVICE,
  USE_EMA_VERSION,
  assertSafeId,
  getPersonasDir,
  resolveEmaConfig,
  setDataRootOverride,
  setPersonasDirOverride,
  type UseEmaRuntimeOptions,
  type WorkbenchHost,
  type WorkbenchRequest,
  type WorkbenchResponse,
} from "./shared.js";
export {
  closeAllBudgetLedgers,
  getOrCreateBudgetLedgerForPersona,
  recordSessionBudgetSpend,
  syncDreamTelemetryIntoBudgetLedger,
} from "./services/budget-ledger.js";
export {
  isChatCapableModelId,
  listAvailableChatModels,
  rankChatModel,
  resolvePenguinServerConnection,
  sortChatModels,
  type ChatModelOption,
} from "./services/model-catalog.js";
export {
  appendChapterLine,
  compileAndSyncPersona,
  createPersona,
  getPersona,
  getSpeakerAvatarsMap,
  importPersonaCard,
  listPersonaCards,
  listPersonas,
  patchCompanionSystemConfigYaml,
  readAvatarDataUrl,
  resolvePersonaAvatarDataUrl,
  syncCompanionWorldSkill,
  updatePersona,
  updatePersonaAvatar,
  updatePersonaProfile,
  type PersonaCardCatalogItem,
} from "./services/persona-store.js";
export {
  getPersonaChatState,
  parseCompanionChatReply,
  resetPersonaChatState,
  type PersonaChatMessage,
  type PersonaChatSession,
} from "./services/chat-session.js";
export {
  attachCompanionParallelConsolidator,
  createCompanionActivityScheduler,
  createCompanionMicroDreamCoordinator,
  readCompanionActivityStatusSnapshot,
  readCompanionDreamStatusSnapshot,
} from "./services/companion-lifecycle.js";
export {
  computeAgentsStylePrefixHash,
  deliverProactiveIntentToWorld,
  dispatchWorldDeferElapsedToAgentSession,
  dispatchWorldIdleWakeupToAgentSession,
  dispatchWorldInputToAgentSession,
  sharedConversationFlowTracker,
} from "./services/world-dispatch.js";

/**
 * Dispatches an incoming studio/workbench API request.
 */
export async function handleWorkbenchRequest(
  req: WorkbenchRequest,
  host?: WorkbenchHost,
  runtime?: UseEmaRuntimeOptions,
): Promise<WorkbenchResponse> {
  const rawPath = (req.path || "").replace(/\/$/, "");
  const routePath = rawPath.startsWith("/api") ? rawPath.slice(4) || "/" : rawPath;
  const globalCfg = resolveEmaConfig(runtime);
  const personasDir = globalCfg.personasDir;
  const builtinPersonas = runtime?.builtinPersonas;

  // Shared EMA World HTTP Router endpoints (/world/*) — hosted in-process by UseEmaPlugin
  if (routePath === "/world" || routePath.startsWith("/world/")) {
    const worldHub =
      runtime?.worldHub ?? getOrCreateSharedWorldHub({ configPath: globalCfg.configPath });
    try {
      const qs =
        req.query && Object.keys(req.query).length > 0
          ? `?${new URLSearchParams(req.query).toString()}`
          : "";
      const targetUri = `${routePath}${qs}`;
      const result = await worldHub.router.read(
        targetUri,
        req.method === "POST" || req.method === "PUT" || req.method === "PATCH"
          ? {
              method: req.method,
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(req.body ?? {}),
            }
          : { method: req.method || "GET" },
      );
      return {
        status: 200,
        body: result,
      };
    } catch (err: unknown) {
      const msg = toErrorMessage(err);
      const status = msg.startsWith("Route not found:") ? 404 : 500;
      return {
        status,
        body: { error: msg },
      };
    }
  }

  // Health check
  if (req.method === "GET" && (routePath === "" || routePath === "/" || routePath === "/health")) {
    return {
      status: 200,
      body: {
        status: "ok",
        service: USE_EMA_SERVICE,
        version: USE_EMA_VERSION,
        mission: "We build lifelong AI companions that grow, remember, and evolve with you.",
        worldHubMode: "plugin-host",
        worldApiPrefix: "/api/plugins/@penguinharness/use-ema/world",
        worldServerUrl: globalCfg.world.url,
        worldDataDir: globalCfg.world.dataDir,
        personasDir,
        builtinPersonas: (builtinPersonas ?? []).map((p) => ({
          id: p.personaId,
          name: p.name,
          displayName: p.displayName,
          packageName: p.packageName,
        })),
      },
    };
  }

  // Retrieve presets
  if (req.method === "GET" && routePath === "/presets") {
    return {
      status: 200,
      body: {
        agentPresets: EMA_AGENT_PRESETS,
        personalityPresets: PERSONALITY_FEATURE_PRESETS,
        defaultAgentConfig: DEFAULT_EMA_CONFIG,
        defaultPersonalityConfig: DEFAULT_PERSONALITY_FEATURE_CONFIG,
      },
    };
  }

  // List existing agents in Penguin project (if host provides listAgents)
  if (req.method === "GET" && routePath === "/agents") {
    const agents = host?.listAgents ? host.listAgents() : [];
    return {
      status: 200,
      body: { agents },
    };
  }

  // Generate EMA Companion Agent Prompt & Config
  if (req.method === "POST" && routePath === "/generate-agent") {
    const body = (req.body || {}) as Partial<EmaAgentConfig>;
    const validation = validateEmaAgentConfig(body);
    if (!validation.valid) {
      return {
        status: 400,
        body: { error: validation.errors.join("; "), errors: validation.errors },
      };
    }

    const generated = generateEmaAgent(body);
    const systemConfigYaml = generatePenguinSystemConfigYaml(body);

    return {
      status: 200,
      body: {
        success: true,
        agent: generated,
        systemConfigYaml,
      },
    };
  }

  // Install EMA Personality Feature into existing AGENTS.md
  if (req.method === "POST" && routePath === "/install-personality") {
    const body = (req.body || {}) as {
      existingAgentsMd?: string;
      config?: Partial<EmaPersonalityFeatureConfig>;
    };

    const existing = body.existingAgentsMd || "";
    const featureConfig = body.config || {};
    const updatedAgentsMd = installPersonalityFeatureToAgentsMd(existing, featureConfig);
    const featurePrompt = buildPersonalityFeaturePrompt(featureConfig);
    const alreadyHad = hasPersonalityFeature(existing);

    return {
      status: 200,
      body: {
        success: true,
        updatedAgentsMd,
        featurePrompt,
        wasUpdated: alreadyHad,
      },
    };
  }

  // Quick Preset Generator
  if (req.method === "POST" && routePath === "/quick-setup") {
    const body = (req.body || {}) as { presetId: string; type: "agent" | "personality" };
    if (body.type === "agent") {
      const preset = getAgentPreset(body.presetId);
      if (!preset) {
        return { status: 404, body: { error: `Preset '${body.presetId}' not found.` } };
      }
      const generated = generateEmaAgent(preset.config);
      const systemConfigYaml = generatePenguinSystemConfigYaml(preset.config);
      return {
        status: 200,
        body: { success: true, preset, agent: generated, systemConfigYaml },
      };
    }
    const preset = getPersonalityPreset(body.presetId);
    if (!preset) {
      return { status: 404, body: { error: `Preset '${body.presetId}' not found.` } };
    }
    const featurePrompt = buildPersonalityFeaturePrompt(preset.config);
    return {
      status: 200,
      body: { success: true, preset, featurePrompt },
    };
  }

  // List available chat models (prioritizing Gemini series: neon > argon > gemini-3.8-flash > carbon > ...)
  if (req.method === "GET" && routePath === "/models") {
    const projectId = (req.query?.projectId || "default_project").trim() || "default_project";
    const result = await listAvailableChatModels(runtime, projectId);
    const cfgProv = globalCfg.model?.provider?.trim();
    const cfgModel = globalCfg.model?.modelId?.trim();
    const configuredMatch =
      cfgProv && cfgModel
        ? result.models.find((m) => m.provider === cfgProv && m.modelId === cfgModel) ?? {
            provider: cfgProv,
            modelId: cfgModel,
            displayName: cfgModel,
            configured: true,
          }
        : null;
    return {
      status: 200,
      body: {
        success: true,
        models: result.models,
        recommended: configuredMatch ?? result.recommended,
      },
    };
  }

  // List contributed built-in persona cards available for import
  if (req.method === "GET" && routePath === "/persona-cards") {
    const cards = listPersonaCards(personasDir, builtinPersonas);
    return {
      status: 200,
      body: { cards },
    };
  }

  // Explicitly import a contributed persona card into the user's active companions
  if (req.method === "POST" && routePath === "/persona/import") {
    const body = (req.body || {}) as {
      cardId?: string;
      id?: string;
      targetId?: string;
      overwrite?: boolean;
      projectId?: string;
    };
    const cardId = (body.cardId || body.id || "").trim();
    if (!cardId) {
      return { status: 400, body: { error: "Missing required 'cardId' parameter." } };
    }
    try {
      const targetId = assertSafeId(body.targetId?.trim() || cardId, "persona id");
      const res = await enqueueCompanionTurn(targetId, async () =>
        importPersonaCard(cardId, personasDir, builtinPersonas, globalCfg, {
          targetId, overwrite: body.overwrite,
        }),
      );
      const charName =
        res.persona?.profile?.displayName || res.persona?.profile?.name || res.id;
      const projectId = (body.projectId || "default_project").trim() || "default_project";
      await ensureRegisteredPenguinAgent(
        res.id,
        charName,
        personasDir,
        globalCfg,
        runtime,
        projectId,
      );
      return {
        status: 200,
        body: {
          ...res,
          persona: getPersona(res.id, personasDir, globalCfg),
        },
      };
    } catch (err: unknown) {
      const msg = toErrorMessage(err);
      const status = msg.includes("not found") ? 404 : msg.includes("already exists") ? 409 : 400;
      return { status, body: { error: msg } };
    }
  }

  // List all active personas (created or explicitly imported by the user)
  if (req.method === "GET" && routePath === "/personas") {
    const personas = listPersonas(personasDir);
    return {
      status: 200,
      body: { personas },
    };
  }

  // Get specific persona details (files + parsed contents)
  if (req.method === "GET" && routePath === "/persona") {
    const personaId = resolveTargetPersonaId(req.query?.id, personasDir);
    if (!personaId) {
      return {
        status: 404,
        body: { error: "No persona found. Import a character card or create one in Step 1." },
      };
    }
    try {
      const persona = getPersona(personaId, personasDir, globalCfg);
      if (!persona) {
        return {
          status: 404,
          body: { error: `Persona '${personaId}' not found.` },
        };
      }
      return {
        status: 200,
        body: { success: true, persona },
      };
    } catch (err: unknown) {
      return { status: 400, body: { error: toErrorMessage(err) } };
    }
  }

  // Create a new companion persona (Step 1: Onboarding / Create)
  if (req.method === "POST" && routePath === "/persona/create") {
    try {
      const body = (req.body || {}) as any;
      const res = createPersona(body, personasDir, globalCfg);
      const projectId = (body.projectId || "default_project").trim() || "default_project";
      if (res.persona?.id) {
        const charName =
          res.persona.profile?.displayName || res.persona.profile?.name || res.persona.id;
        await ensureRegisteredPenguinAgent(
          res.persona.id,
          charName,
          personasDir,
          globalCfg,
          runtime,
          projectId,
        );
      }
      return { status: 200, body: res };
    } catch (err: unknown) {
      return { status: 400, body: { error: toErrorMessage(err) } };
    }
  }

  // Update persona profile (Step 1: Edit Identity)
  if (req.method === "POST" && routePath === "/persona/profile") {
    try {
      const res = updatePersonaProfile((req.body || {}) as any, personasDir, globalCfg);
      return { status: 200, body: res };
    } catch (err: unknown) {
      const status = String((toErrorMessage(err) || "")).includes("not found") ? 404 : 400;
      return { status, body: { error: toErrorMessage(err) } };
    }
  }

  // Hot update persona files
  if (req.method === "POST" && routePath === "/persona/update") {
    const body = (req.body || {}) as {
      id?: string;
      packageJson?: string;
      personaToml?: string;
      indexToml?: string;
      chaptersToml?: string;
    };
    if (!body.id) {
      return { status: 400, body: { error: "Missing required 'id' parameter." } };
    }
    try {
      const res = updatePersona(body.id, body, personasDir);
      return { status: 200, body: res };
    } catch (err: unknown) {
      return { status: 400, body: { error: toErrorMessage(err) } };
    }
  }

  // Upload / update persona avatar
  if (req.method === "POST" && routePath === "/persona/avatar") {
    const body = (req.body || {}) as { id?: string; dataUrl?: string };
    if (!body.id || !body.dataUrl) {
      return { status: 400, body: { error: "Missing required 'id' or 'dataUrl' parameter." } };
    }
    try {
      const res = updatePersonaAvatar(body.id, body.dataUrl, personasDir);
      return { status: 200, body: res };
    } catch (err: unknown) {
      return { status: 400, body: { error: toErrorMessage(err) } };
    }
  }

  // Append a dialogue/monologue line to a chapter
  if (
    req.method === "POST" &&
    (routePath === "/persona/append-line" || routePath === "/persona/story")
  ) {
    const body = (req.body || {}) as {
      id?: string;
      chapterId?: string;
      line?: {
        type: "dialogue" | "monologue" | "narration" | "choice" | "transition";
        speaker?: string;
        text: string;
      };
    };
    if (!body.id || !body.line || !body.line.text) {
      return { status: 400, body: { error: "Missing required 'id' or 'line' parameters." } };
    }
    try {
      const res = appendChapterLine(body.id, body.chapterId || "", body.line, personasDir);
      return { status: 200, body: res };
    } catch (err: unknown) {
      return { status: 400, body: { error: toErrorMessage(err) } };
    }
  }

  // Compile & sync persona (Step 2 -> Step 3)
  if (req.method === "POST" && routePath === "/persona/train") {
    const body = (req.body || {}) as { id?: string };
    const personaId = resolveTargetPersonaId(body.id, personasDir);
    if (!personaId) {
      return { status: 400, body: { error: "Missing required 'id' parameter." } };
    }
    try {
      const syncResult = compileAndSyncPersona(personaId, personasDir, globalCfg);
      const persona = getPersona(personaId, personasDir, globalCfg);
      return {
        status: 200,
        body: { success: true, syncResult, persona },
      };
    } catch (err: unknown) {
      return { status: 400, body: { error: toErrorMessage(err) } };
    }
  }

  // Durable conversational delivery. Probe is read-only and does not enter
  // the companion queue or create a greeting, model call, voice or motion.
  if (req.method === "POST" && routePath === "/persona/qq-screen") {
    const {readQQScreen}=await import("./services/qq-screen.js");
    return {status:200,body:await readQQScreen(globalCfg,req.body,uri=>{
      const hub=runtime?.worldHub??getOrCreateSharedWorldHub({configPath:globalCfg.configPath});
      return hub.router.read(uri,{method:"GET"});
    })};
  }
  if (req.method === "POST" && routePath === "/persona/chat/receipt") {
    const b=(req.body||{}) as {id?:string; projectId?:string; turnId?:string; op?:string; message?:string; room?:unknown; channel?:unknown};
    if(typeof b.id!=="string"||!b.id||typeof b.turnId!=="string"||
        typeof b.projectId!=="string"||!b.projectId||!["status","send"].includes(b.op??"")||
        (b.op==="send"&&(typeof b.message!=="string"||!b.message.trim()||b.message.length>480)))
      return {status:400,body:{state:"invalid"}};
    try {
      const id=assertSafeId(b.id,"persona id");
      const project=assertSafeId(b.projectId,"projectId");
      if(!personaExists(id,personasDir))return {status:404,body:{state:"invalid"}};
      const text=(m:PersonaChatMessage)=>m.text?.trim()||(m.action?.trim()?"（"+m.action.trim()+"）":"");
      const fetchPair=(key:string)=>{
        const messages=readSavedChat(id,personasDir)?.messages??[];
        const i=messages.findIndex(m=>m.id==="msg_u_"+key&&m.role==="user"&&m.channel==="studio:chat");
        if(i===-1)return;
        const m=messages[i+1];
        if(m?.role==="companion"&&m.speaker===id&&m.id==="msg_c_"+key&&m.channel==="studio:chat")
          return {say:text(m)};
        return undefined;
      };
      const words=b.op==="send"?b.message!.trim():undefined;
      let eyes:SightReceipt|undefined;
      const receipt=await turnReceipt(path.join(personasDir,id),"studio:"+project,b.turnId,words,fetchPair,async key=>{
        const result=await sendPersonaChatMessage(id,words!,host,personasDir,{
          projectId:project,room:roomView(b.room),fromRoom:true,runtime,globalCfg,receiptKey:key,
          ...(b.channel?{viewChannel:{channel:b.channel,turn:b.turnId!,report:(v:SightReceipt)=>{eyes=v}}}:{}),
        });
        const saved=fetchPair(key);
        if(!saved?.say)throw Error("Reply not committed");
        return {say:saved.say, motion:result.motion, delivery:result.reply.delivery,
          voiceId:result.reply.text?.trim()?result.reply.id:undefined};
      });
      return {status:200,body:{...receipt,turnId:b.turnId,version:1,...(eyes&&receipt.state==="done"&&!receipt.recovered?{eyes}:{})}};
    } catch {
      return {status:503,body:{state:"uncertain"}};
    }
  }

  // Get live companion chat state for a persona
  if (req.method === "GET" && routePath === "/persona/chat") {
    const personaId = resolveTargetPersonaId(req.query?.id, personasDir);
    if (!personaId) {
      return { status: 404, body: { error: "No persona found." } };
    }
    try {
      const safeId = assertSafeId(personaId, "persona id");
      if (!personaExists(safeId, personasDir)) {
        return { status: 404, body: { error: `Persona '${safeId}' not found.` } };
      }
      const chat = getPersonaChatState(safeId, personasDir);
      return { status: 200, body: { success: true, chat } };
    } catch (err: unknown) {
      if (err instanceof ChatArchiveError) return { status: err.status, body: { error: err.message, code: err.code } };
      return { status: 400, body: { error: toErrorMessage(err) } };
    }
  }

  // Send message or reset live companion chat for a persona
  if (req.method === "POST" && routePath === "/persona/chat") {
    const body = (req.body || {}) as {
      id?: string;
      message?: string;
      text?: string;
      room?: unknown;
      reset?: boolean;
      action?: string;
      provider?: string;
      modelId?: string;
      projectId?: string;
    };
    const personaId = resolveTargetPersonaId(body.id, personasDir);
    if (!personaId) {
      return { status: 400, body: { error: "Missing required 'id' parameter." } };
    }
    let safeId: string;
    try {
      safeId = assertSafeId(personaId, "persona id");
    } catch (err: unknown) {
      return { status: 400, body: { error: toErrorMessage(err) } };
    }
    if (!personaExists(safeId, personasDir)) {
      return { status: 404, body: { error: `Persona '${safeId}' not found.` } };
    }
    if (body.reset || body.action === "reset") {
      try {
        const chat = await enqueueCompanionTurn(safeId, async () =>
          resetPersonaChatState(safeId, personasDir),
        );
        return { status: 200, body: { success: true, chat } };
      } catch (err: unknown) {
        if (err instanceof ChatArchiveError) return { status: err.status, body: { error: err.message, code: err.code } };
        return { status: 400, body: { error: toErrorMessage(err) } };
      }
    }
    const msgText = (body.message || body.text || "").trim();
    if (!msgText) {
      return { status: 400, body: { error: "Missing required 'message' parameter." } };
    }
    try {
      const res = await sendPersonaChatMessage(safeId, msgText, host, personasDir, {
        room: roomView(body.room),
        fromRoom: body.room != null,
        provider: body.provider,
        modelId: body.modelId,
        projectId: body.projectId,
        runtime,
        globalCfg,
      });
      return { status: 200, body: { success: true, ...res } };
    } catch (err: unknown) {
      if (err instanceof ChatArchiveError) return { status: err.status, body: { error: err.message, code: err.code } };
      const msg = toErrorMessage(err);
      const status = msg.includes("not found") ? 404 : msg.includes("Invalid") ? 400 : 500;
      return { status, body: { error: msg } };
    }
  }


  const archiveRes = await handleArchiveAndBackupRoute({
    req,
    routePath,
    personasDir,
    globalCfg,
    host,
    runtime,
  });
  if (archiveRes) return archiveRes;

  const worldBudgetRes = await handleWorldAndBudgetRoute({
    req,
    routePath,
    personasDir,
    globalCfg,
    runtime,
  });
  if (worldBudgetRes) return worldBudgetRes;

  return {
    status: 404,
    body: {
      error: `Route not found: ${req.method} ${req.path}`,
    },
  };
}
