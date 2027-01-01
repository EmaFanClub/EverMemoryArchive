// Public SDK. Browser and SDK calls share the same operations.
import { prepareWorldDelivery } from "@prism-shadow/ema-actor/chat.js";
import { resolveEmaConfig } from "@prism-shadow/ema-penguin/project.js";
import { toErrorMessage } from "@prism-shadow/ema-core/config.js";
import { checkPost, isWorld, postTarget } from "@prism-shadow/ema-world/world-http.js";
import {
  operation, type UseEmaRuntimeOptions, type WorkbenchHost, type WorkbenchRequest, type WorkbenchResponse,
} from "@prism-shadow/ema-workbench/workbench.js";
import type { StudioScope } from "@prism-shadow/ema-workbench/receipts.js";
import { service, workbenchRoutePath } from "./service.js";

export const USE_EMA_SERVICE = service.name;
export const USE_EMA_VERSION = service.version;
export { workbenchRoutePath, resolveEmaConfig };
export type { UseEmaRuntimeOptions, WorkbenchHost, WorkbenchRequest, WorkbenchResponse };
export { assertSafeId } from "@prism-shadow/ema-core/config.js";
export { getPersonasDir } from "@prism-shadow/ema-penguin/project.js";
export { buildCompanionChatPrompt } from "@prism-shadow/ema-actor/context.js";
export { assembleActorTurn } from "@prism-shadow/ema-actor/connection.js";
export { sendPersonaChatMessage } from "@prism-shadow/ema-actor/private-chat.js";
export { readAvatarDataUrl, resolvePersonaAvatarDataUrl } from "@prism-shadow/ema-persona/card.js";
export { computeAgentsStylePrefixHash, patchCompanionSystemConfigYaml, syncCompanionWorldSkill } from "@prism-shadow/ema-persona/sync.js";
export {
  buildWorldAgentTurnPrompt,
  buildWorldDeferElapsedPrompt,
} from "@prism-shadow/ema-cognition/world-turn.js";
export {
  openBudgetLedger,
  recordSessionBudgetSpend,
} from "@prism-shadow/ema-penguin/meter.js";
export {
  isChatCapableModelId,
  listAvailableChatModels,
  rankChatModel,
  resolvePenguinServerConnection,
  sortChatModels,
  type ChatModelOption,
} from "@prism-shadow/ema-penguin/model-catalog.js";
export {
  appendChapterLine,
  compileAndSyncPersona,
  createPersona,
  getPersona,
  getSpeakerAvatarsMap,
  importPersonaCard,
  listPersonaCards,
  listPersonas,
  updatePersona,
  updatePersonaAvatar,
  updatePersonaProfile,
  type PersonaCardCatalogItem,
} from "@prism-shadow/ema-persona/store.js";
export const prepareQQDelivery = (personaDir: string, channel: string) => prepareWorldDelivery(personaDir, { world: "qqbot", channel });
export {
  getPersonaChatState,
  prepareWorldDelivery,
  resetPersonaChatState,
  type PersonaChatMessage, type PersonaChatSession,
} from "@prism-shadow/ema-actor/chat.js";
export {
  createCompanionMicroDreamCoordinator,
  readCompanionDreamStatusSnapshot,
} from "@prism-shadow/ema-persona/dreaming/micro-dream.js";
export {
  dispatchWorldDeferElapsedToAgentSession,
  dispatchWorldInputToAgentSession,
} from "@prism-shadow/ema-actor/world-dispatch.js";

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
      const decision = target ? checkPost(target, req.body, runtime.worldClient) : undefined;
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
  const { dataRoot, actors, builtinPersonas, worldPlugins, worldClient } = runtime;
  return entry.handle({
    service, method: req.method, path, body: req.body, query: req.query ?? {}, headers: req.headers,
    studio: req.studio, onMotion: req.onMotion, host, dataRoot, actors, builtinPersonas, worldPlugins, worldClient,
    globalCfg: resolveEmaConfig(runtime), worldApiPrefix: service.mount + "/world",
  });
}
