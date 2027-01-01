import * as fs from "node:fs";
import * as path from "node:path";
import { ACTOR_TOOLS } from "@prism-shadow/ema-persona";
import { hash } from "node:crypto";
import type { ActorBinding, WorldObservation } from "@prism-shadow/ema-penguin/observation.js";
import { actorCurrent, type ActorEvent, type Episode } from "@prism-shadow/ema-cognition/context-perception.js";
import { priorWords, scanDialogue, type DialogueItem, type ActorAudience } from "@prism-shadow/ema-cognition/evidence.js";
import { ActorReader, ActorStoreError } from "@prism-shadow/ema-transcript/reader.js";
import { DEFAULT_ACTOR_CONTEXT_BYTES, dialogueRow, sizeOf, suffix } from "@prism-shadow/ema-memory/cognition/dialogue.js";
import { actorBinding, currentBinding, managedBinding } from "./actor-binding.js";
import { buildPersonaStyleAnchorBlock, renderCompanionAgentsMd } from "@prism-shadow/ema-persona/sync.js";
import { PenguinServerLLMClient } from "@prism-shadow/ema-penguin/llm-client.js";
import { loadEmaGlobalConfig, type EmaGlobalConfig } from "@prism-shadow/ema-penguin/project.js";
import { DEFAULT_PENGUIN_PROJECT_ID } from "@prism-shadow/ema-penguin/paths.js";
import { assertSafeId, type UseEmaRuntimeOptions, type WorkbenchHost } from "../shared.js";
import { actorArchive, chatStore, type PersonaChatSession } from "./chat-session.js";
import { actorModelPreference, listAvailableChatModels, projectChatModel, resolvePenguinServerConnection } from "./model-catalog.js";
import { refreshDialoguePrefix } from "./persona-sync.js";
import { publishedInstance, readActorProfile } from "./persona-store.js";
import { presentOrigin, withOrigin, currentOrigin } from "./origin-store.js";
import { existingActorConfig } from "./actor-mcp-config.js";
import { archiveFor, memoryIdentity, openMemory, unmountedMemory, type Connection, type Memory } from "./session-memory.js";
import type { Actors } from "./actor-host.js";
import type { ActorConnection, ActorSession } from "@prism-shadow/ema-actor";
import type { EmaInput } from "@prism-shadow/ema-world/interfaces.js";
import type { PostTarget, Worlds } from "@prism-shadow/ema-action";
import type { PersistentSessionResponse } from "@prism-shadow/ema-penguin/sse-stream.js";
import { emptyMetrics } from "@prism-shadow/ema-penguin/pricing.js";
import { mediaWorlds } from "./media-worlds.js";

const toolContract = hash("sha256", JSON.stringify(ACTOR_TOOLS));

type TurnOptions = {
  ceiling?: number; offline?: boolean; log?: PersonaChatSession; audience?: ActorAudience;
  snapshot?: Actors["snapshot"]; memory?: Memory; connection?: Connection; instance?: string;
};

/** The public entry accepts a location, never a caller-asserted grant. */
export function assembleActorTurn(
  directory: string, project: string, event: ActorEvent, now = Date.now(),
  options: TurnOptions & { root?: string } = {},
) {
  const binding = actorBinding(directory, project, "studio:chat", options.root);
  if (!binding) return;
  const { memory, reserved, ...frame } = assembleBoundTurn(binding, event, now, options);
  const { forSession, prepare, refit, ...initial } = memory;
  // The published preview includes the same live observation after each fitted history.
  function preview(slice: ReturnType<typeof forSession>, limit = Infinity) {
    const {context, recentContext, ...facts} = slice === memory ? initial : slice;
    const current = reserved - 1 <= limit ? frame.current : undefined;
    const complete = (text: string) => [text, current].filter(Boolean).join("\n");
    return { ...facts, context:complete(context),
      ...(recentContext !== undefined && {recentContext:complete(recentContext)}) };
  }
  return { ...frame, ...initial, ...preview(initial),
    prepare:prepare && (async ({active, ...request}: Parameters<typeof prepare>[0] & {active?:ActorSession}) => {
      const read = await prepare({...request, bound:request.bound ?? active});
      if (!read) return;
      const {forSession:select, ...callbacks} = read;
      return {...callbacks, project:(active?: ActorSession) => preview(select(active))};
    }),
    refit(limit?: number, active?: ActorSession) {
      if (!frame.valid()) return;
      const slice = refit ? refit(limit === undefined ? undefined : limit - reserved, active) : initial;
      return slice && preview(slice, limit);
    },
  };
}

export function assembleBoundTurn(binding: ActorBinding, event: ActorEvent, now: number, options: TurnOptions) {
  const { directory, project } = binding;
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
  const memory = options.memory ?? unmountedMemory;
  const archive = archiveFor(memory);
  const snapshot = options.snapshot?.(binding, now);
  const experience: Episode[] | undefined = archive ? [] : undefined;
  const live = actorCurrent(binding, now, snapshot?.body, experience);
  const block = live && !options.offline
    ? "<ActorContext>" + JSON.stringify({current:live}).replaceAll("<","\\u003c") + "</ActorContext>" : undefined;
  const available = (options.ceiling ?? DEFAULT_ACTOR_CONTEXT_BYTES) - Buffer.byteLength(identity);
  const size = block ? Buffer.byteLength(block) : 0;
  const current = size <= available ? block : undefined;
  const reserved = current ? size + 1 : 0;
  const budget = Math.max(0, available - reserved);
  // Both entry points have already bound studio:chat to this directory.
  // Only standalone reads need a bounded tail; never open it for another provider.
  let dialogue: DialogueItem[] | undefined;
  if (!log && archive) {
    const tail = suffix<DialogueItem>(budget, (item, next) => sizeOf(dialogueRow(item, next)));
    try {
      if (scanDialogue(new ActorReader(directory), binding.persona, now, audience, tail.add)) dialogue = tail.items;
    } catch (error) {
      if (!(error instanceof ActorStoreError)) throw error;
    }
  }
  const turn = openMemory(memory, {
    directory, actor:binding.persona, projectId:project, binding, event, now, log, dialogue, audience, budget,
    instance:options.instance, connection:options.connection, elastic:options.ceiling===undefined,
    experience, recorded:archive ? snapshot?.recorded : undefined,
  });
  return { identity, fence:binding.source, valid:() => currentBinding(binding),
    current, reserved, memory:turn, shared:turn.shared };
}

export function computeAgentsStylePrefixHash(agentsMdPath: string): string | undefined {
  if (!agentsMdPath || !fs.existsSync(agentsMdPath)) return undefined;
  try {
    const raw = fs.readFileSync(agentsMdPath, "utf8");
    const memIdx = raw.indexOf("## 7.");
    const stylePrefix = (memIdx >= 0 ? raw.slice(0, memIdx) : raw).trim();
    if (!stylePrefix) return undefined;
    return hash("sha256", stylePrefix).slice(0, 16);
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
  options: ActorOptions = {},
  workbench?: WorkbenchHost,
) {
  const safeId = assertSafeId(personaId, "persona id");
  const directory = path.join(personasDir, safeId);
  const profile = readActorProfile(directory);
  const chat = actorArchive(safeId, personasDir, profile.charName);
  const host = workbench?.createSession && workbench.run && workbench.sessionResult
    ? workbench as SessionHost : undefined;
  const { globalCfg: config, runtime } = options;
  const projectId = options.projectId || DEFAULT_PENGUIN_PROJECT_ID;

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
  const instance = publishedInstance(personasDir, safeId);
  const existing = existingActorConfig(runtime, config, directory, projectId, chat.agentId, instance);
  const memory = runtime?.actors?.memory?.(safeId) ?? unmountedMemory;
  const archive = archiveFor(memory);
  if (config && existing?.prefix) {
    refreshDialoguePrefix(config, safeId, chat.agentId, directory, existing.prefix, profile.charName, archive?.readPersonaCognition ?? null);
  }
  const origin = currentOrigin(directory);
  const mcpUrl = existing?.mcpUrl;
  const connection = !host && runtime?.dataRoot && config && projectId===DEFAULT_PENGUIN_PROJECT_ID
    ? {dataRoot:runtime.dataRoot,config,provider,modelId} : undefined;
  // Penguin discovers tools at handle creation. A new signature changes the
  // binding, not the actor's history; changing scenes does neither.
  const identity = JSON.stringify([directory, instance, computeAgentsStylePrefixHash(agentsMdPath), origin?.revision,
    provider, modelId, ...memoryIdentity(memory), ...(mcpUrl ? [mcpUrl, toolContract] : [])]);
  // The installation owns the actor's experience, not a particular audience.
  // A revoked managed grant must not fall through to a standalone installation.
  function installation() {
    if (publishedInstance(personasDir, safeId) !== instance) throw Error("invalid_binding");
    const owner = runtime?.actors;
    if (!owner) return;
    const managed = managedBinding(directory, projectId, owner);
    if (!managed?.binding) return;
    const { root, binding, offline } = managed;
    return { root, binding, memory, connection, instance, source: binding.source, offline, snapshot: owner.snapshot };
  }
  const transport = host
    ? { kind: "host" as const, client: host }
    : {
        kind: "penguin" as const,
        client: new PenguinServerLLMClient({ ...resolvePenguinServerConnection(runtime?.dataRoot), projectId }),
      };
  return {
    safeId, directory, origin, config, chat, identity, installation, ...profile,
    memory, encounter:archive?.encounter, connection, instance, projectId, provider, modelId, thinkingLevel,
    transport, actions:runtime?.actors?.actions, mcpUrl,
  };
}

type TaskResult = Pick<PersistentSessionResponse, "sessionId" | "metrics" | "toolCallsCount" | "toolCalls">;
type Session = ActorConnection<PersonaChatSession, TaskResult, ReturnType<typeof openMemory>["shared"]>;

type Observation = Session["turn"] & Pick<Session["perception"], "header" | "prompt"> & {
  beforeSubmit?(sessionId: string): void;
  onSubmitted?(): void;
  scene?: WorldObservation;
  worlds?: Worlds;
  discover?: boolean;
  batch?: readonly EmaInput[];
  images?: string[];
  targets?: readonly PostTarget[];
  validate?(): void;
  audience?: ActorAudience;
  frame?: ReturnType<typeof assembleBoundTurn>;
};

// Workbench is an alternate transport, not a second session owner.
async function runWorkbench(host: SessionHost, agentId: string, text: string,
  options: Parameters<Session["run"]>[1]): Promise<TaskResult> {
  const sessionId = options.sessionId || (await host.createSession({agentId})).sessionId;
  options.beforeSubmit(sessionId);
  await host.run(sessionId, [{text}]);
  options.onSubmitted();
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    await new Promise(r => setTimeout(r, 350));
    const reply = await host.sessionResult(sessionId);
    if (reply.status === "failed") throw Error(reply.error || "Session task failed");
    if (reply.status === "completed") return { sessionId, toolCallsCount: 0, metrics: emptyMetrics() };
  }
  throw Error("Host session timed out waiting for completion");
}

// A queued association keeps this fence, not the observation or the chat snapshot.
function grantCheck(installation: ActorContext["installation"], source?: string, fence?: string, valid?: () => boolean) {
  return () => {
    if (installation()?.source !== source || (valid && (fence !== source || !valid()))) throw Error("invalid_binding");
  };
}

/** Bind the installation's resources and live permissions. The actor owns the turn. */
export function actorConnection(ctx: ActorContext, view: Observation, store = chatStore(ctx.directory)): Session {
  const { directory, safeId, chat, transport, projectId, identity } = ctx;
  const { audience, scene, signal, images } = view;
  const now = Date.now(), installed = ctx.installation();
  const frame = view.frame ?? (installed && assembleBoundTurn(installed.binding, "message", now,
    { ...installed, log:chat, audience }));
  const memory = frame?.memory ?? openMemory(ctx.memory, {
    projectId, instance:ctx.instance, connection:ctx.connection,
    directory, actor:safeId, now, audience, log:chat, event:"message", budget:DEFAULT_ACTOR_CONTEXT_BYTES, elastic:true,
  });
  const checkGrant = grantCheck(ctx.installation, installed?.source, frame?.fence, frame?.valid);
  function validate() {
    signal?.throwIfAborted();
    checkGrant();
    view.validate?.();
  }

  const actions = ctx.mcpUrl ? ctx.actions : undefined;
  const online = installed?.offline === false;
  const facts: string[] | undefined = scene?.event === "clock" && !scene.addressed && view.discover &&
    actions?.requestWorld && ctx.instance && online ? [] : undefined;
  if (actions && view.discover) validate();
  const tools = actions?.grant({
    validate, privateTurn:view.privateTurn, targets:view.targets,
    worlds: {
      ...view.worlds,
      ...(scene?.room && { room:scene.room }),
      ...mediaWorlds(safeId, actions, view, { instance:ctx.instance, online, signal, facts }),
    },
    recall: memory.recall && (query => store.head()?.resetId === chat.resetId
      ? memory.recall!(query) : "没有找到相关经历。"),
    priorWords: active => priorWords(chat, safeId, now, active),
  });
  const read = !view.transient && !images?.length ? memory.prepare : undefined;
  return {
    transport:transport.kind, identity, project:projectId, grant:installed?.source, store,
    checkGrant, actions:tools,
    perception: {
      origin:presentOrigin(ctx.origin, ""), header:view.header, current:frame?.current, prompt:view.prompt, hints:facts,
    },
    turn: {
      privateTurn:view.privateTurn, transient:view.transient || images?.some(image => !!image.trim()),
      signal, finish:view.finish, receipts:view.receipts, receiptKey:view.receiptKey,
    },
    async memory(bound, signal) {
      if (!read) return memory;
      validate();
      return await read({ now, batch:view.batch ?? [], bound, validate, signal, cue:scene?.association }) ?? memory;
    },
    async run(prompt, {sessionId, signal, beforeSubmit, onSubmitted}) {
      const options = {
        sessionId, signal,
        beforeSubmit(id: string) { validate(); beforeSubmit(id, view.beforeSubmit); },
        onSubmitted() { view.onSubmitted?.(); onSubmitted(); },
      };
      if (transport.kind === "host")
        return runWorkbench(transport.client, chat.agentId, await prompt(sessionId), options);
      // Let Penguin resolve a warm handle (including a 404) or overlap a useful lookup.
      const input = sessionId || facts || (read && view.batch?.length) ? prompt : await prompt();
      const { sessionId:id, metrics, toolCallsCount, toolCalls } = await transport.client.runInPersistentSession(input, {
        ...options, images, projectId, agentId:chat.agentId,
        provider:ctx.provider, modelId:ctx.modelId, thinkingLevel:ctx.thinkingLevel,
        title: ctx.charName + " · 常驻会话",
      });
      // Model prose is private. Only an actual post can reach the conversation.
      return { sessionId:id, metrics, toolCallsCount, toolCalls };
    },
  };
}
