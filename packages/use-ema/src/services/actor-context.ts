import * as fs from "node:fs";
import * as path from "node:path";
import {
  actorBinding, actorDigest, actorFrame, actorProjection, buildPersonaStyleAnchorBlock,
  renderCompanionAgentsMd, PenguinServerLLMClient, loadEmaGlobalConfig,
  type ActorEvent, type EmaGlobalConfig,
} from "@prism-shadow/EverMemoryArchive";
import { assertSafeId, type UseEmaRuntimeOptions, type WorkbenchHost } from "../shared.js";
import { ensureRegisteredPenguinAgent, actorArchive, type PersonaChatSession } from "./chat-session.js";
import { listAvailableChatModels, resolvePenguinServerConnection } from "./model-catalog.js";
import { refreshDialoguePrefix } from "./persona-sync.js";
import { getPersona } from "./persona-store.js";
import { withOrigin, currentOrigin } from "./origin-store.js";

/** One actor, independent transports. Permission comes from the installed
 * binding, never a client-provided room flag, message or model output. */
export function assembleActorTurn(
  directory: string, project: string, event: ActorEvent, now = Date.now(),
  options: { root?: string; ceiling?: number; deferMemory?: boolean; offline?: boolean; log?: PersonaChatSession } = {},
) {
  const binding = actorBinding(directory, project, "studio:chat", options.root);
  if (!binding) return;
  // A newly published companion already has a compiled identity, not necessarily training.
  const checkpoint = path.join(directory, "trained-checkpoint.json");
  const anchor = buildPersonaStyleAnchorBlock(path.join(directory, "persona.toml"), "native");
  const source = fs.existsSync(checkpoint)
    ? renderCompanionAgentsMd(JSON.parse(fs.readFileSync(checkpoint, "utf8")).personality, undefined, {
        dialogue: "native", preservedProtocolBlocks: anchor ? [anchor] : [],
      })
    : fs.readFileSync(path.join(directory, "AGENTS.md"), "utf8");
  const profile = source.split("## 7. 情景记忆索引")[0].trimEnd();
  const identity = withOrigin(directory, profile);
  const frame = actorFrame(binding, now, options.log);
  if (options.offline) delete frame.current;
  const projectView = (room: number) => actorProjection(frame, event, Math.min(8200, room), options.deferMemory);
  const view = projectView((options.ceiling ?? 24000) - Buffer.byteLength(identity));
  const fence = actorDigest([binding.key, binding.project, binding.space, binding.source, identity].join(":"));
  // Refit the same observation. A slow lens or a tight transport must not read a later turn.
  const valid = () => {
    const grant = actorBinding(directory, project, binding.space, options.root);
    return grant?.source === binding.source && grant.key === binding.key;
  };
  return { identity, ...view, fence, valid, refit: (room:number) => valid() ? projectView(room) : undefined };
}

export function computeAgentsStylePrefixHash(agentsMdPath: string): string | undefined {
  if (!agentsMdPath || !fs.existsSync(agentsMdPath)) return undefined;
  try {
    const raw = fs.readFileSync(agentsMdPath, "utf8");
    const memIdx = raw.indexOf("## 7.");
    const stylePrefix = (memIdx >= 0 ? raw.slice(0, memIdx) : raw).trim();
    if (!stylePrefix) return undefined;
    return actorDigest(stylePrefix).slice(0, 16);
  } catch {
    return undefined;
  }
}

export interface ActorOptions {
  provider?: string;
  modelId?: string;
  projectId?: string;
  runtime?: UseEmaRuntimeOptions;
  globalCfg?: EmaGlobalConfig;
  /** An existing resident must not be provisioned again on a clock tick. */
  registered?: boolean;
}

export interface ActorContext {
  safeId: string;
  directory: string;
  origin: ReturnType<typeof currentOrigin>;
  config?: EmaGlobalConfig;
  host?: Required<Pick<WorkbenchHost, "createSession" | "run" | "sessionResult">>;
  chat: PersonaChatSession;
  charName: string;
  noStageBrackets: boolean;
  protagonistName: string;
  projectId: string;
  provider: string;
  modelId: string;
  thinkingLevel: "low" | "medium" | "high" | "xhigh" | "max";
  client: PenguinServerLLMClient;
  identity: string;
}

export async function resolveActorContext(
  personaId: string,
  personasDir: string,
  options?: ActorOptions,
  workbench?: WorkbenchHost,
): Promise<ActorContext> {
  const safeId = assertSafeId(personaId, "persona id");
  const directory = path.join(personasDir, safeId);
  const chat = actorArchive(safeId, personasDir);
  const host = workbench?.createSession && workbench.run && workbench.sessionResult
    ? { createSession: workbench.createSession.bind(workbench), run: workbench.run.bind(workbench),
        sessionResult: workbench.sessionResult.bind(workbench) } : undefined;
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

  if (!host && !options?.registered) await ensureRegisteredPenguinAgent(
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
  if (!host && (!provider || !modelId)) {
    const available = await listAvailableChatModels(options?.runtime, projectId);
    provider = provider || available.recommended?.provider || "penguin-go";
    modelId = modelId || available.recommended?.modelId || "gemini-4-argon";
  }

  provider ??= "workbench";
  modelId ??= "default";
  const effectiveAppDataDir =
    options?.globalCfg?.appDataDir ||
    (options?.runtime?.dataRoot
      ? path.join(options.runtime.dataRoot, "projects", projectId)
      : host ? "" : loadEmaGlobalConfig().appDataDir);
  const agentsMdPath = effectiveAppDataDir && path.join(
    effectiveAppDataDir,
    "agents",
    chat.agentId,
    "agent_state",
    "AGENTS.md",
  );
  // A resident or Workbench can be the first entry after an upgrade.
  if ((host || options?.registered) && options?.globalCfg && fs.existsSync(agentsMdPath)) {
    refreshDialoguePrefix(options.globalCfg, safeId, chat.agentId, directory, agentsMdPath);
  }
  const origin = currentOrigin(directory);
  const identity = JSON.stringify([directory, computeAgentsStylePrefixHash(agentsMdPath), origin?.revision, provider, modelId]);
  return {
    safeId, directory, origin, config: options?.globalCfg, host, chat, identity,
    charName, noStageBrackets: Object.hasOwn(persona?.profile?.invariants ?? {}, "no_stage_brackets"),
    protagonistName,
    projectId,
    provider,
    modelId,
    thinkingLevel,
    client: new PenguinServerLLMClient({ baseUrl, token, projectId }),
  };
}
