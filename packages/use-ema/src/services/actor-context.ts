import * as fs from "node:fs";
import * as path from "node:path";
import {
  ACTOR_TOOLS, actorBinding, actorDigest, actorFrame, actorHistory, actorProjection, buildPersonaStyleAnchorBlock,
  renderCompanionAgentsMd, PenguinServerLLMClient, loadEmaGlobalConfig,
  cognitionFor, DEFAULT_PENGUIN_PROJECT_ID, DEFAULT_ACTOR_CONTEXT_BYTES, sceneWindow, type ActorFrame, type MicroDream,
  type ActorAudience, type ActorEvent, type ActorSession, type EmaGlobalConfig,
} from "@prism-shadow/EverMemoryArchive";
import { assertSafeId, type UseEmaRuntimeOptions, type WorkbenchHost } from "../shared.js";
import { ensureRegisteredPenguinAgent, actorArchive, type PersonaChatSession } from "./chat-session.js";
import { actorModelPreference, listAvailableChatModels, projectChatModel, resolvePenguinServerConnection } from "./model-catalog.js";
import { refreshDialoguePrefix } from "./persona-sync.js";
import { publishedInstance, readActorProfile } from "./persona-store.js";
import { withOrigin, currentOrigin } from "./origin-store.js";
import { actorMcpConfig } from "./actor-mcp-config.js";
import { memoryReader } from "./memory-reader.js";
import type { Actors } from "./actor-host.js";

const toolContract = actorDigest(JSON.stringify(ACTOR_TOOLS));

/** One actor, independent transports. Permission comes from the installed
 * binding, never a client-provided room flag, message or model output. */
export function assembleActorTurn(
  directory: string, project: string, event: ActorEvent, now = Date.now(),
  options: { root?: string; ceiling?: number; offline?: boolean; log?: PersonaChatSession; audience?: ActorAudience;
    snapshot?: Actors["snapshot"] } = {},
) {
  const { root } = options;
  const binding = actorBinding(directory, project, "studio:chat", root);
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
  const {log, audience} = options;
  const budget = (options.ceiling ?? DEFAULT_ACTOR_CONTEXT_BYTES) - Buffer.byteLength(identity);
  const frame = actorFrame(binding, now, log, audience, budget, options.snapshot?.(binding, now));
  if (options.offline) delete frame.current;
  const valid = () => {
    const grant = actorBinding(directory, project, binding.space, root);
    return grant?.source === binding.source && grant.key === binding.key;
  };
  return { identity, experience:frame.experience, fence:binding.source, valid,
    ...projection(frame,event,now,budget,log,audience,valid,options.ceiling===undefined) };
}

// Installed and standalone actors refit the same snapshot for a resumed
// session or the cold fallback, without asking the model a second time.
function projection(frame:ActorFrame, event:ActorEvent, now:number, budget:number,
  log?:PersonaChatSession, audience?:ActorAudience, valid?:()=>boolean, elastic=true) {
  const {complete,...direct}=actorProjection(frame,event,budget);
  function expand(credit:number, chat:PersonaChatSession, readAt:number, to:ActorAudience|undefined, active?:ActorSession) {
    if (!elastic || chat!==log || (active && !active.recalled?.length)) return;
    if (to?.world!==audience?.world || to?.channel!==audience?.channel || to?.scope!==audience?.scope) return;
    // Only the context changes. The identity has already been charged to
    // the 32 KiB budget; neither it nor the rest of this task is rebuilt.
    const limit=Math.min(budget+8*1024,Buffer.byteLength(direct.context)+credit);
    // Studio can have prepared this frame before a new row became eligible.
    const full=complete(chat,readAt,to,limit);
    if (!full?.recalled.length) return;
    // Never infer delivery from 'seen'. On a live handle, every additional
    // position must already be suppressed by its actual recall cursor.
    if (active && !full.recalled.every(i=>active.recalled?.includes(i))) return;
    return full;
  }
  function refit(room=budget, active?:ActorSession, dream?:MicroDream) {
    if (valid && !valid()) return;
    const limit=Math.min(room,budget);
    const dialogue=active && log ? actorHistory(log,frame.actor,now,audience,active,limit) : frame.dialogue;
    return actorProjection({...frame,dialogue},event,limit,dream,active);
  }
  function visibleAfter(saved:PersonaChatSession, at:number) {
    const dialogue=actorHistory(saved,frame.actor,at,audience,undefined,budget);
    // Activity receipts spend only the space left after the dialogue fits.
    // Counting the committed suffix must not project that feed again.
    return actorProjection({...frame,dialogue,recorded:undefined},event,budget).visible;
  }
  return {...direct,refit,visibleAfter,expand};
}

export function standaloneMemory(ctx:ActorContext, now:number, audience?:ActorAudience) {
  const {directory,chat,safeId:actor}=ctx;
  return projection({actor,scenes:sceneWindow({directory,persona:actor}),experience:[],
    dialogue:actorHistory(chat,actor,now,audience)},"message",now,DEFAULT_ACTOR_CONTEXT_BYTES,chat,audience);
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
}

export type SessionHost = Required<Pick<WorkbenchHost, "createSession" | "run" | "sessionResult">>;

export type ActorContext = Awaited<ReturnType<typeof resolveActorContext>>;

export async function resolveActorContext(
  personaId: string,
  personasDir: string,
  // The resident clock never provisions an agent on a tick.
  options: ActorOptions & { registered?: boolean } = {},
  workbench?: WorkbenchHost,
) {
  const safeId = assertSafeId(personaId, "persona id");
  const directory = path.join(personasDir, safeId);
  const profile = readActorProfile(directory);
  const chat = actorArchive(safeId, personasDir, profile.charName);
  const host = workbench?.createSession && workbench.run && workbench.sessionResult
    ? workbench as SessionHost : undefined;
  const { globalCfg: config, runtime, registered } = options;
  const projectId = options.projectId || DEFAULT_PENGUIN_PROJECT_ID;
  const attach = actorMcpConfig(runtime, config, directory, projectId, chat.agentId);
  if (!host && !registered) {
    await ensureRegisteredPenguinAgent(safeId, profile.charName, personasDir, config, runtime, projectId);
  }

  const preferred = actorModelPreference(config, safeId, options);
  const { thinkingLevel } = preferred;
  let { provider, modelId } = preferred;
  if (!host && (!provider || !modelId)) {
    const project = runtime?.dataRoot
      ? await projectChatModel(runtime.dataRoot, projectId, preferred).catch(() => undefined)
      : undefined;
    if (project) {
      provider = project.entry.provider;
      modelId = project.entry.model_id;
    } else {
      const available = await listAvailableChatModels(runtime, projectId);
      provider = provider || available.recommended?.provider || "penguin-go";
      modelId = modelId || available.recommended?.modelId || "gemini-4-argon";
    }
  }

  provider ??= "workbench";
  modelId ??= "default";
  const appData = config?.appDataDir || (runtime?.dataRoot
    ? path.join(runtime.dataRoot, "projects", projectId)
    : host ? "" : loadEmaGlobalConfig().appDataDir);
  const agentsMdPath = appData && path.join(appData, "agents", chat.agentId, "agent_state", "AGENTS.md");
  // A resident or Workbench can be the first entry after an upgrade.
  if ((host || registered) && config && fs.existsSync(agentsMdPath)) {
    refreshDialoguePrefix(config, safeId, chat.agentId, directory, agentsMdPath, profile.charName);
  }
  const origin = currentOrigin(directory);
  const instance = publishedInstance(personasDir, safeId);
  const mcpUrl = attach?.(instance);
  // Penguin discovers tools at handle creation. A new signature changes the
  // binding, not the actor's history; changing scenes does neither.
  const identity = JSON.stringify([directory, instance, computeAgentsStylePrefixHash(agentsMdPath), origin?.revision,
    provider, modelId, ...(mcpUrl ? [mcpUrl, toolContract] : [])]);
  // The installation owns the actor's experience, not a particular audience.
  // A revoked managed grant must not fall through to a standalone installation.
  function installation() {
    if (publishedInstance(personasDir, safeId) !== instance) throw Error("invalid_binding");
    const owner = runtime?.actors;
    if (!owner) return;
    const { state } = owner.status(safeId);
    if (state === "unmanaged") return;
    const root = owner.space(safeId);
    if (!root) return;
    const binding = actorBinding(directory, projectId, "studio:chat", root);
    return binding && { root, source: binding.source, offline: state !== "online", snapshot: owner.snapshot };
  }
  const transport = host
    ? { kind: "host" as const, client: host }
    : {
        kind: "penguin" as const,
        client: new PenguinServerLLMClient({ ...resolvePenguinServerConnection(runtime?.dataRoot), projectId }),
      };
  return {
    safeId, directory, origin, config, chat, identity, installation, ...profile,
    readMemory: !host && runtime?.dataRoot && runtime.actors?.readers && config && projectId===DEFAULT_PENGUIN_PROJECT_ID &&
      cognitionFor(config,safeId).memory==="actor"
      ? memoryReader(runtime.actors.readers,runtime.dataRoot,config,safeId,provider,modelId,instance) : undefined,
    projectId, provider, modelId, thinkingLevel, transport, actions:runtime?.actors?.actions, mcpUrl,
  };
}
