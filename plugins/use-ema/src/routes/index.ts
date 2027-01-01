import { PatternRouter } from "hono/router/pattern-router";
import { asRecord, SAFE_SEGMENT_RE } from "@prism-shadow/ema-core/config.js";
import { DEFAULT_PENGUIN_PROJECT_ID } from "@prism-shadow/ema-penguin/paths.js";
import { resolveEmaConfig } from "@prism-shadow/ema-penguin/project.js";
import { service, worldApiPrefix } from "../service.js";
import { archiveRoutes } from "./archive.js";
import { budgetRoutes } from "./budget.js";
import { chatRoutes } from "./chat.js";
import { denied, invalid, receiptRoutes } from "./edits.js";
import { memoryRoutes } from "./memory.js";
import { personaRoutes } from "./persona.js";
import { preferenceRoutes } from "./preferences.js";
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

const routes: Routes = {
  ...personaRoutes, ...preferenceRoutes, ...chatRoutes, ...archiveRoutes, ...memoryRoutes, ...worldRoutes, ...budgetRoutes,
  ...receiptRoutes,
  "GET /health": health,
};

// Match the encoded path before decoding any resource segment, for both transports.
const router = new PatternRouter<Route>();
for (const [key, entry] of Object.entries(routes)) {
  const [method, path] = key.split(" ");
  router.add(method, path, typeof entry === "function" ? { handle: entry } : entry);
}
export function operation(method: string, path: string) {
  const hit = router.match(method, path)[0].at(0);
  return hit && { ...hit[0], captures: hit[1] };
}

export function operationContext(
  runtime: UseEmaRuntimeOptions,
  { access, captures }: NonNullable<ReturnType<typeof operation>>,
  request: WorkbenchRequest & Pick<OperationContext, "studio" | "host" | "onMotion" | "getTtsSynthesizer">,
  scoped = access === "project",
): OperationContext | ReturnType<typeof invalid> {
  const { query = {} } = request, body = asRecord(request.body), params: Record<string, string> = {};
  if (request.body !== undefined && body !== request.body) return invalid();
  if (scoped && [query.projectId, body.projectId].some(id => id !== undefined && id !== DEFAULT_PENGUIN_PROJECT_ID)) return denied();
  const repeated = (key: string) => key in query || key in body;
  try {
    for (const [key, value] of Object.entries(captures)) {
      if (repeated(key)) return invalid();
      params[key] = decodeURIComponent(String(value));
    }
  } catch { return invalid(); }
  if (params.id && (!SAFE_SEGMENT_RE.test(params.id) || ["personaId", "persona", "targetPersonaId"].some(repeated))) return invalid();
  const { dataRoot, actors, builtinPersonas, worldClient, worldPlugins } = runtime;
  let config: OperationContext["globalCfg"] | undefined;
  return {
    ...request, query, body, params, get globalCfg() { return config ??= resolveEmaConfig(runtime); },
    dataRoot, actors, builtinPersonas, worldClient, worldPlugins,
  };
}
