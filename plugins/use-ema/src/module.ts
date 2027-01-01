// Public SDK. Browser and SDK calls share the same operations.
import { prepareWorldDelivery } from "@prism-shadow/EverMemoryArchive/actors/chat-session";
import { resolveEmaConfig } from "@prism-shadow/EverMemoryArchive/environment";
import { toErrorMessage } from "@prism-shadow/EverMemoryArchive/shared";
import { checkPost, isWorld, postTarget } from "@prism-shadow/EverMemoryArchive/world/post";
import {
  operation, type UseEmaRuntimeOptions, type WorkbenchHost, type WorkbenchRequest, type WorkbenchResponse,
} from "@prism-shadow/EverMemoryArchive/management/workbench";
import type { StudioScope } from "@prism-shadow/EverMemoryArchive/management/studio-receipts";
import { service, workbenchRoutePath } from "./service.js";

export const USE_EMA_SERVICE = service.name;
export const USE_EMA_VERSION = service.version;
export { workbenchRoutePath, resolveEmaConfig };
export type { UseEmaRuntimeOptions, WorkbenchHost, WorkbenchRequest, WorkbenchResponse };
export { assertSafeId } from "@prism-shadow/EverMemoryArchive/shared";
export { getPersonasDir } from "@prism-shadow/EverMemoryArchive/environment";
export { buildCompanionChatPrompt } from "@prism-shadow/ema-actor/context.js";
export { assembleActorTurn } from "@prism-shadow/EverMemoryArchive/actors/actor-context";
export { sendPersonaChatMessage } from "@prism-shadow/EverMemoryArchive/actors/private-chat";
export { readAvatarDataUrl, resolvePersonaAvatarDataUrl } from "@prism-shadow/ema-persona/card.js";
export { computeAgentsStylePrefixHash, patchCompanionSystemConfigYaml, syncCompanionWorldSkill } from "@prism-shadow/EverMemoryArchive/personas/persona-sync";
export {
  buildWorldAgentTurnPrompt,
  buildWorldDeferElapsedPrompt,
} from "@prism-shadow/ema-cognition/world-turn.js";
export {
  openBudgetLedger,
  recordSessionBudgetSpend,
} from "@prism-shadow/EverMemoryArchive/budget-ledger";
export {
  isChatCapableModelId,
  listAvailableChatModels,
  rankChatModel,
  resolvePenguinServerConnection,
  sortChatModels,
  type ChatModelOption,
} from "@prism-shadow/EverMemoryArchive/model-catalog";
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
} from "@prism-shadow/EverMemoryArchive/personas/persona-store";
export const prepareQQDelivery = (personaDir: string, channel: string) => prepareWorldDelivery(personaDir, { world: "qqbot", channel });
export {
  getPersonaChatState,
  prepareWorldDelivery,
  resetPersonaChatState,
  type PersonaChatMessage, type PersonaChatSession,
} from "@prism-shadow/EverMemoryArchive/actors/chat-session";
export {
  createCompanionMicroDreamCoordinator,
  readCompanionDreamStatusSnapshot,
} from "@prism-shadow/EverMemoryArchive/actors/companion-lifecycle";
export {
  dispatchWorldDeferElapsedToAgentSession,
  dispatchWorldInputToAgentSession,
} from "@prism-shadow/EverMemoryArchive/inbox/world-dispatch";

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
  const globalCfg = resolveEmaConfig(runtime);
  return entry.handle({
    service, method: req.method, path, body: req.body, query: req.query ?? {}, headers: req.headers,
    studio: req.studio, onMotion: req.onMotion, runtime, globalCfg, personasDir: globalCfg.personasDir, host,
  });
}
