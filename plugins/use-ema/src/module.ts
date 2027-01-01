// Public SDK. Browser and SDK calls share the same operations.
import { prepareWorldDelivery } from "./services/chat-session.js";
export { handleWorkbenchRequest, workbenchRoutePath } from "./routes/workbench.js";
export { buildCompanionChatPrompt, assembleActorTurn, sendPersonaChatMessage } from "./studio-chat.js";
export { computeAgentsStylePrefixHash, patchCompanionSystemConfigYaml, syncCompanionWorldSkill } from "./services/persona-sync.js";
export {
  buildWorldAgentTurnPrompt,
  buildWorldDeferElapsedPrompt,
} from "@prism-shadow/ema-cognition/world-turn.js";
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
  readAvatarDataUrl,
  resolvePersonaAvatarDataUrl,
  updatePersona,
  updatePersonaAvatar,
  updatePersonaProfile,
  type PersonaCardCatalogItem,
} from "./services/persona-store.js";
export const prepareQQDelivery = (personaDir: string, channel: string) => prepareWorldDelivery(personaDir, { world: "qqbot", channel });
export {
  getPersonaChatState,
  prepareWorldDelivery,
  resetPersonaChatState,
  type PersonaChatMessage, type PersonaChatSession,
} from "./services/chat-session.js";
export {
  createCompanionMicroDreamCoordinator,
  readCompanionDreamStatusSnapshot,
} from "./services/companion-lifecycle.js";
export {
  dispatchWorldDeferElapsedToAgentSession,
  dispatchWorldInputToAgentSession,
} from "./services/world-dispatch.js";
