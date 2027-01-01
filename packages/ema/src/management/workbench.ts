import {
  DEFAULT_EMA_CONFIG, DEFAULT_PERSONALITY_FEATURE_CONFIG, EMA_AGENT_PRESETS, PERSONALITY_FEATURE_PRESETS,
  buildPersonalityFeaturePrompt, generateEmaAgent, generatePenguinSystemConfigYaml, getAgentPreset,
  getPersonalityPreset, hasPersonalityFeature, installPersonalityFeatureToAgentsMd, validateEmaAgentConfig,
  type EmaAgentConfig, type EmaPersonalityFeatureConfig,
} from "@prism-shadow/ema-persona";
import type { EmaGlobalConfig } from "@prism-shadow/ema-penguin/project.js";
import type { EmaTtsSynthesizer } from "@prism-shadow/ema-cognition/senses/index.js";
import type { SessionHost } from "../actors/actor-context.js";
import type { Actors } from "../actors/actor-host.js";
import type { WorldClient } from "../world/world-client.js";
import type { BuiltinPersonaEntry } from "../personas/contract.js";
import type { EmaWorldContribution } from "../world/contract.js";
import { resolveEmaConfig, type EmaPaths } from "../environment.js";
import { asRecord } from "../shared.js";
import { listAvailableChatModels } from "../model-catalog.js";
import type { StudioScope } from "./studio-receipts.js";
import { setVoiceService, voiceStatus } from "./voice-setup.js";
import { edit, invalid, studioReceipts, type ApplyStudioEdit } from "./studio-edits.js";
import { studioModel } from "./studio-model.js";
import { archiveRoutes } from "./archive-backup.js";
import { backupRoutes } from "./backup-snapshot.js";
import { budgetApproval, worldBudgetRoutes } from "./world-budget.js";
import { personaRoutes } from "./persona.js";
import { provisionRoutes } from "./provision.js";
import { chatRoutes } from "./chat.js";

export interface WorkbenchHost extends Partial<SessionHost> {
  listAgents?: () => Array<{ agentId: string }>;
}

export interface WorkbenchRequest {
  method: string;
  path: string;
  query?: Record<string, string>;
  headers?: Record<string, string>;
  body?: unknown;
}

export interface WorkbenchResponse {
  status?: number;
  headers?: Record<string, string>;
  body?: unknown;
}

// Per-call values, not part of the wire request or the public SDK.
export interface WorkbenchContext extends WorkbenchRequest {
  query: Record<string, string>;
  service: { name: string; version: string; mount: string };
  personasDir: string;
  globalCfg: EmaGlobalConfig;
  runtime: UseEmaRuntimeOptions;
  host?: WorkbenchHost;
  studio?: StudioScope;
  studioEdit?: ApplyStudioEdit;
  onMotion?: (motion: object) => void;
  getTtsSynthesizer?: () => EmaTtsSynthesizer | null;
}

type Operation = (ctx: WorkbenchContext) => WorkbenchResponse | Promise<WorkbenchResponse>;
export interface WorkbenchOperation {
  handle: Operation;
  access?: "admin" | "scope" | "project";
  edit?: boolean;
  json?: boolean;
  studioOnly?: boolean;
  motion?: boolean;
  maxBytes?: number;
}
export type WorkbenchRoutes = Record<string, Operation | WorkbenchOperation>;

// The optional inputs accepted by SDK requests, not the running application.
export interface UseEmaRuntimeOptions extends EmaPaths {
  actors?: Actors;
  /** Built-in persona cards contributed via `UseEmaPlugin.personas`. */
  builtinPersonas?: readonly BuiltinPersonaEntry[];
  /** Horizontal world plugins contributed via `UseEmaPlugin.worlds`. */
  worldPlugins?: readonly EmaWorldContribution[];
  /** Parent routes and the port of the single owned World child. */
  worldClient?: WorldClient;
}

function health({ globalCfg, personasDir, runtime, service }: WorkbenchContext) {
  return { status: 200, body: {
    status: "ok", service: service.name, version: service.version,
    mission: "We build lifelong AI companions that grow, remember, and evolve with you.",
    worldHubMode: "plugin-host", worldApiPrefix: service.mount + "/world", worldDataDir: globalCfg.world.dataDir, personasDir,
    builtinPersonas: (runtime.builtinPersonas ?? []).map(({ personaId: id, name, displayName, packageName }) =>
      ({ id, name, displayName, packageName })),
  } };
}

function generated(config: Partial<EmaAgentConfig>) {
  return { agent: generateEmaAgent(config), systemConfigYaml: generatePenguinSystemConfigYaml(config) };
}

async function voice(ctx: WorkbenchContext): Promise<WorkbenchResponse> {
  const path = ctx.globalCfg.configPath;
  const headers = { "Cache-Control": "no-store" };
  if (ctx.method === "GET") {
    try { return { status: 200, headers, body: voiceStatus(path) }; }
    catch { return { status: 503, headers }; }
  }
  const { action, key, revision } = asRecord(ctx.body);
  if (ctx.method !== "POST" || (action !== "link" && action !== "unlink"))
    return ctx.studioEdit ? invalid() : { status: 400, headers };
  return edit(ctx, "voice", "", () => {
    try {
      const result = setVoiceService(path, action, key, revision);
      if (result.stage !== "saved") return { status: result.stage === "stale" ? 409 : 400, headers };
      const summary = action === "link" ? "已连接语音服务" : "已断开语音服务";
      return { status: 200, headers, body: result.state, change: { summary } };
    } catch { return { status: 503, headers }; } // Never return credentials, paths or provider errors.
  });
}

// A single operation owns both its HTTP policy and its implementation.
// Direct SDK calls cannot acquire a Studio-only operation by supplying a user id.
const routes: WorkbenchRoutes = {
  ...personaRoutes, ...provisionRoutes, ...chatRoutes, ...archiveRoutes, ...backupRoutes, ...worldBudgetRoutes,
  "GET /": health,
  "GET /health": health,
  "GET /agents": ({ host }) => ({ status: 200, body: { agents: host?.listAgents?.() ?? [] } }),
  "GET /presets": () => ({ status: 200, body: {
    agentPresets: EMA_AGENT_PRESETS, personalityPresets: PERSONALITY_FEATURE_PRESETS,
    defaultAgentConfig: DEFAULT_EMA_CONFIG, defaultPersonalityConfig: DEFAULT_PERSONALITY_FEATURE_CONFIG,
  } }),
  "POST /generate-agent"({ body }) {
    const config = (body || {}) as Partial<EmaAgentConfig>;
    const { valid, errors } = validateEmaAgentConfig(config);
    return valid ? { status: 200, body: { success: true, ...generated(config) } }
      : { status: 400, body: { error: errors.join("; "), errors } };
  },
  "POST /install-personality"({ body }) {
    const input = (body || {}) as { existingAgentsMd?: string; config?: Partial<EmaPersonalityFeatureConfig> };
    const existing = input.existingAgentsMd || "", config = input.config || {};
    return { status: 200, body: {
      success: true, updatedAgentsMd: installPersonalityFeatureToAgentsMd(existing, config),
      featurePrompt: buildPersonalityFeaturePrompt(config), wasUpdated: hasPersonalityFeature(existing),
    } };
  },
  "POST /quick-setup"({ body }) {
    const { presetId, type } = (body || {}) as { presetId: string; type: string };
    if (type === "agent") {
      const preset = getAgentPreset(presetId);
      if (preset) return { status: 200, body: { success: true, preset, ...generated(preset.config) } };
    } else {
      const preset = getPersonalityPreset(presetId);
      if (preset) return { status: 200, body: { success: true, preset, featurePrompt: buildPersonalityFeaturePrompt(preset.config) } };
    }
    return { status: 404, body: { error: `Preset '${presetId}' not found.` } };
  },
  async "GET /models"({ runtime, globalCfg, query }) {
    const result = await listAvailableChatModels(runtime, query.projectId?.trim() || "default_project");
    const provider = globalCfg.model?.provider?.trim(), modelId = globalCfg.model?.modelId?.trim();
    const recommended = provider && modelId
      ? result.models.find(m => m.provider === provider && m.modelId === modelId) ??
        { provider, modelId, displayName: modelId, configured: true }
      : result.recommended;
    return { status: 200, body: { success: true, models: result.models, recommended } };
  },
  async "POST /persona/qq-screen"({ runtime, body }) {
    const { readQQScreen } = await import("../inbox/qq-screen.js");
    // The device rechecks its live grant after the asynchronous screen read.
    const screen = await readQQScreen(() => resolveEmaConfig(runtime), body, uri => {
      if (!runtime.worldClient) throw Error("World offline");
      return runtime.worldClient.router.read(uri, { method: "GET" });
    }, runtime.actors);
    return { status: 200, body: screen };
  },
  "* /settings/voice": { access: "admin", studioOnly: true, edit: true, maxBytes: 4096, handle: voice },
  "* /persona/model": { access: "scope", studioOnly: true, edit: true, handle: studioModel },
  "* /studio/receipts": {
    access: "scope", studioOnly: true, maxBytes: 4096,
    handle: ctx => ({ ...studioReceipts(ctx), headers: { "Cache-Control": "no-store" } }),
  },
};

export function operation(method: string, path: string): WorkbenchOperation | undefined {
  const approval = method === "POST" && path.match(/^\/budget\/approvals\/([^/]+)$/);
  if (approval) return { handle: ctx => budgetApproval(ctx, approval[1]) };
  const entry = routes[`${method} ${path}`] ?? routes[`* ${path}`];
  return typeof entry === "function" ? { handle: entry } : entry;
}
