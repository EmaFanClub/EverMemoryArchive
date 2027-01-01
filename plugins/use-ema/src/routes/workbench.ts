import {
  DEFAULT_EMA_CONFIG, DEFAULT_PERSONALITY_FEATURE_CONFIG, EMA_AGENT_PRESETS, PERSONALITY_FEATURE_PRESETS,
  buildPersonalityFeaturePrompt, generateEmaAgent, generatePenguinSystemConfigYaml, getAgentPreset,
  getPersonalityPreset, hasPersonalityFeature, installPersonalityFeatureToAgentsMd, validateEmaAgentConfig,
  type EmaAgentConfig, type EmaPersonalityFeatureConfig,
} from "@prism-shadow/ema-persona";
import {
  asRecord, resolveEmaConfig, toErrorMessage, USE_EMA_SERVICE, USE_EMA_VERSION,
  type UseEmaRuntimeOptions, type WorkbenchHost, type WorkbenchRequest, type WorkbenchResponse,
  type WorkbenchContext, type WorkbenchOperation, type WorkbenchRoutes,
} from "../shared.js";
import { listAvailableChatModels } from "../services/model-catalog.js";
import type { StudioScope } from "../services/studio-receipts.js";
import { setVoiceService, voiceStatus } from "../services/voice-setup.js";
import { edit, invalid, studioReceipts } from "./studio-edits.js";
import { studioModel } from "./studio-model.js";
import { archiveRoutes } from "./archive-backup.js";
import { backupRoutes } from "./backup-snapshot.js";
import { budgetApproval, worldBudgetRoutes } from "./world-budget.js";
import { personaRoutes } from "./persona.js";
import { provisionRoutes } from "./provision.js";
import { chatRoutes } from "./chat.js";
import { checkPost, postTarget } from "./world-post.js";

export const mount = `/api/plugins/${USE_EMA_SERVICE}`;
export function workbenchRoutePath(path: string): string {
  if (path === mount || path.startsWith(mount + "/")) path = path.slice(mount.length);
  return path.replace(/\/$/, "").replace(/^\/api(?=\/|$)/, "") || "/";
}

function health({ globalCfg, personasDir, runtime }: WorkbenchContext) {
  return { status: 200, body: {
    status: "ok", service: USE_EMA_SERVICE, version: USE_EMA_VERSION,
    mission: "We build lifelong AI companions that grow, remember, and evolve with you.",
    worldHubMode: "plugin-host", worldApiPrefix: mount + "/world", worldDataDir: globalCfg.world.dataDir, personasDir,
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
    const { readQQScreen } = await import("../services/qq-screen.js");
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

export function isWorld(path: string) { return path === "/world" || path.startsWith("/world/"); }

// The published JS API supplies structured values; it is not a second
// transport for signed World requests or the authenticated Studio routes.
export async function handleWorkbenchRequest(
  req: WorkbenchRequest & { onMotion?: (motion: object) => void; studio?: StudioScope },
  host?: WorkbenchHost, runtime: UseEmaRuntimeOptions = {},
): Promise<WorkbenchResponse> {
  const path = workbenchRoutePath(req.path);
  if (isWorld(path)) {
    if (!runtime.worldClient) return { status: 503, body: { error: "World offline" } };
    try {
      const target = postTarget(req.method, new URL(path, "http://world").pathname);
      const decision = target ? checkPost(target, req.body, runtime) : undefined;
      if (decision?.status) return decision;
      const query = new URLSearchParams(req.query).toString();
      const init: RequestInit = { method: req.method || "GET" };
      if (["POST", "PUT", "PATCH"].includes(req.method)) {
        init.headers = { "Content-Type": "application/json" };
        init.body = JSON.stringify(req.body ?? {});
      }
      const body = await runtime.worldClient.router.read(query ? path + "?" + query : path, init);
      await decision?.accepted?.(body);
      return { status: 200, body };
    } catch (err) {
      const error = toErrorMessage(err);
      return { status: error.startsWith("Route not found:") ? 404 : 500, body: { error } };
    }
  }
  const entry = operation(req.method, path);
  if (!entry || entry.studioOnly) return { status: 404, body: { error: `Route not found: ${req.method} ${req.path}` } };
  const globalCfg = resolveEmaConfig(runtime);
  return entry.handle({
    method: req.method, path, body: req.body, query: req.query ?? {}, headers: req.headers,
    studio: req.studio, onMotion: req.onMotion, runtime, globalCfg, personasDir: globalCfg.personasDir, host,
  });
}
