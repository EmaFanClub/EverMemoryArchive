import { resolveEmaConfig } from "@prism-shadow/ema-penguin/project.js";
import { service, worldApiPrefix } from "../service.js";
import { archiveRoutes } from "./archive.js";
import { budgetApproval, budgetRoutes } from "./budget.js";
import { chatRoutes } from "./chat.js";
import { studioReceipts } from "./edits.js";
import { memoryRoutes } from "./memory.js";
import { personaRoutes } from "./persona.js";
import { settingsRoutes } from "./settings.js";
import { worldRoutes } from "./world.js";
import type { Operation, OperationContext, Route, Routes, UseEmaRuntimeOptions, WorkbenchRequest } from "./types.js";

const health: Operation = ({ globalCfg, builtinPersonas }) => {
  return { status: 200, body: {
    status: "ok", service: service.name, version: service.version,
    mission: "We build lifelong AI companions that grow, remember, and evolve with you.",
    worldHubMode: "plugin-host", worldApiPrefix, worldDataDir: globalCfg.world.dataDir, personasDir: globalCfg.personasDir,
    builtinPersonas: (builtinPersonas ?? []).map(({ personaId: id, name, displayName, packageName }) =>
      ({ id, name, displayName, packageName })),
  } };
};

// HTTP and structured SDK calls select the same operation. Studio authorization stays on HTTP.
const routes: Routes = {
  ...personaRoutes, ...chatRoutes, ...archiveRoutes, ...memoryRoutes, ...worldRoutes, ...budgetRoutes, ...settingsRoutes,
  "GET /": health,
  "GET /health": health,
  "* /studio/receipts": {
    access: "scope", studioOnly: true, maxBytes: 4096,
    handle: ctx => ({ ...studioReceipts(ctx), headers: { "Cache-Control": "no-store" } }),
  },
};

export function operation(method: string, path: string): Route | undefined {
  const approval = method === "POST" && path.match(/^\/budget\/approvals\/([^/]+)$/);
  if (approval) return { handle: ctx => budgetApproval(ctx, approval[1]) };
  const entry = routes[`${method} ${path}`] ?? routes[`* ${path}`];
  return typeof entry === "function" ? { handle: entry } : entry;
}

export function operationContext(
  runtime: UseEmaRuntimeOptions,
  request: WorkbenchRequest & Pick<OperationContext, "body" | "studio" | "host" | "onMotion" | "getTtsSynthesizer">,
): OperationContext {
  const { dataRoot, actors, builtinPersonas, worldClient, worldPlugins } = runtime;
  return {
    ...request, query: request.query ?? {}, globalCfg: resolveEmaConfig(runtime),
    dataRoot, actors, builtinPersonas, worldClient, worldPlugins,
  };
}
