import type { EmaTtsSynthesizer } from "@prism-shadow/ema-cognition/senses/index.js";
import { asRecord } from "@prism-shadow/ema-core/config.js";
import type { Actors, LocalWorld } from "@prism-shadow/ema-actor/host.js";
import type { SessionHost } from "@prism-shadow/ema-actor/connection.js";
import type { BuiltinPersonaEntry } from "@prism-shadow/ema-persona/card.js";
import { loadEmaGlobalConfig, type EmaGlobalConfig, type EmaPaths } from "@prism-shadow/ema-penguin/project.js";
import { listAvailableChatModels } from "@prism-shadow/ema-penguin/model-catalog.js";
import { setVoiceService, voiceStatus } from "@prism-shadow/ema-penguin/voice.js";
import type { WorldClient } from "@prism-shadow/ema-world/world-client.js";
import type { EmaWorldContribution } from "@prism-shadow/ema-world/world-ipc.js";
import { edit, invalid, studioReceipts, type ApplyStudioEdit } from "./edits.js";
import type { StudioScope } from "./receipts.js";
import { studioModel } from "./model.js";
import { archiveRoutes } from "./archive.js";
import { budgetApproval, worldBudgetRoutes } from "./world-budget.js";
import { personaRoutes } from "./persona.js";
import { chatRoutes } from "./chat.js";

export type WorkbenchHost = Partial<SessionHost>;
export interface UseEmaRuntimeOptions extends EmaPaths {
  actors?: Actors;
  builtinPersonas?: readonly BuiltinPersonaEntry[];
  worldPlugins?: readonly EmaWorldContribution[];
  worldClient?: WorldClient<LocalWorld>;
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

export interface WorkbenchContext extends WorkbenchRequest {
  query: Record<string, string>;
  globalCfg: EmaGlobalConfig;
  dataRoot?: string;
  studio?: StudioScope;
  studioEdit?: ApplyStudioEdit;
}

export interface ChatContext extends WorkbenchContext {
  actors?: Actors;
  host?: WorkbenchHost;
  onMotion?: (motion: object) => void;
}
export interface PersonaContext extends WorkbenchContext, Pick<UseEmaRuntimeOptions, "actors" | "builtinPersonas"> {
  getTtsSynthesizer?: () => EmaTtsSynthesizer | null;
}
export interface WorldContext extends WorkbenchContext, Pick<UseEmaRuntimeOptions, "worldClient" | "worldPlugins"> {
  worldApiPrefix: string;
}

type Operation = (ctx: ChatContext & PersonaContext & WorldContext & { service: { name: string; version: string } }) =>
  WorkbenchResponse | Promise<WorkbenchResponse>;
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

const health: Operation = ({ globalCfg, builtinPersonas, service, worldApiPrefix }) => {
  return { status: 200, body: {
    status: "ok", service: service.name, version: service.version,
    mission: "We build lifelong AI companions that grow, remember, and evolve with you.",
    worldHubMode: "plugin-host", worldApiPrefix, worldDataDir: globalCfg.world.dataDir, personasDir: globalCfg.personasDir,
    builtinPersonas: (builtinPersonas ?? []).map(({ personaId: id, name, displayName, packageName }) =>
      ({ id, name, displayName, packageName })),
  } };
};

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
  ...personaRoutes, ...chatRoutes, ...archiveRoutes, ...worldBudgetRoutes,
  "GET /": health,
  "GET /health": health,
  async "GET /models"({ dataRoot, globalCfg, query }) {
    const result = await listAvailableChatModels({ dataRoot }, query.projectId?.trim() || "default_project");
    const provider = globalCfg.model?.provider?.trim(), modelId = globalCfg.model?.modelId?.trim();
    const recommended = provider && modelId
      ? result.models.find(m => m.provider === provider && m.modelId === modelId) ??
        { provider, modelId, displayName: modelId, configured: true }
      : result.recommended;
    return { status: 200, body: { success: true, models: result.models, recommended } };
  },
  async "POST /persona/qq-screen"({ globalCfg, body, worldClient, actors }) {
    const { readDeviceScreen } = await import("@prism-shadow/ema-actor/receipts.js");
    // The device rechecks its live grant after the asynchronous screen read.
    const screen = await readDeviceScreen("qqbot", () => loadEmaGlobalConfig(globalCfg.configPath), body, uri => {
      if (!worldClient) throw Error("World offline");
      return worldClient.router.read(uri, { method: "GET" });
    }, actors);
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
