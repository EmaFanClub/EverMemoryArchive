import { DEFAULT_PENGUIN_PROJECT_ID } from "@prism-shadow/ema-penguin/paths.js";
import { loadEmaGlobalConfig, type EmaGlobalConfig } from "@prism-shadow/ema-penguin/project.js";
import type { EmaInput } from "@prism-shadow/ema-world/interfaces.js";
import { runActorSession, type ActorSession, type SessionTurn } from "@prism-shadow/ema-actor";
import { actorEvidence, type ActorAudience } from "@prism-shadow/ema-cognition/evidence.js";
import type { WorldObservation } from "@prism-shadow/ema-penguin/observation.js";
import { DEFAULT_ACTOR_CONTEXT_BYTES, memoryScope } from "@prism-shadow/ema-memory/cognition/dialogue.js";
import { privateOrigin } from "@prism-shadow/ema-world/settings.js";
import { echoesPrivate } from "@prism-shadow/ema-action/private-quote.js";
import { emptyMetrics } from "@prism-shadow/ema-penguin/pricing.js";
import { escapeXml } from "@prism-shadow/ema-cognition/input-xml.js";
import type { PersistentSessionOptions, PersistentSessionResponse } from "@prism-shadow/ema-penguin/sse-stream.js";
import { randomBytes } from "node:crypto";
import { realpathSync } from "node:fs";
import { join, basename, dirname } from "node:path";
import { openMemory, type Reading } from "./session-memory.js";
import { assembleBoundTurn, resolveActorContext, type ActorContext, type SessionHost } from "./actor-context.js";
import { ChatArchiveError, chatStore, enqueueCompanionTurn, type PersonaChatMessage } from "./chat-session.js";
import { presentOrigin } from "./origin-store.js";
import { TurnActions, type PostTarget, type Worlds } from "@prism-shadow/ema-action";
import { mediaWorlds } from "./media-worlds.js";
import type { Actors } from "./actor-host.js";

const ref = () => randomBytes(12).toString("base64url");

interface Observation {
  scene?: WorldObservation;
  worlds?: Worlds;
  discover?: boolean;
  batch?: readonly EmaInput[];
  privateTurn?: boolean;
  targets?: readonly PostTarget[];
  /** Positions already written by this turn's confirmed World posts. */
  positions?: readonly number[];
  validate?(): void;
  audience?: ActorAudience;
  header?: string;
  prompt: string;
  transient?: boolean;
  frame?: ReturnType<typeof assembleBoundTurn>;
}

async function runWorkbench(host: SessionHost, agentId: string, prompt: string, options: PersistentSessionOptions): Promise<PersistentSessionResponse> {
  const { sessionId: id } = options;
  const sessionId = id || (await host.createSession({agentId})).sessionId;
  options.beforeSubmit?.(sessionId);
  await host.run(sessionId, [{text: prompt}]);
  options.onSubmitted?.();
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    await new Promise(r => setTimeout(r, 350));
    const reply = await host.sessionResult(sessionId);
    if (reply.status === "failed") throw Error(reply.error || "Session task failed");
    if (reply.status === "completed") return {
      text: reply.text, sessionId, createdNewSession: !id, toolCallsCount: 0,
      thinking: "", metrics: emptyMetrics(),
    };
  }
  throw Error("Host session timed out waiting for completion");
}

// A queued association needs this fence, not the observation or chat snapshot.
function grantCheck(installation:ActorContext["installation"], source?:string, fence?:string, valid?:()=>boolean) {
  return () => {
    if (installation()?.source !== source || (valid && (fence !== source || !valid()))) throw Error("invalid_binding");
  };
}

/** One foreground task, including on a cold start or 404. Rebuild both wire
 * variants from the same evidence, never from the output of another model. */
export async function runForeground(ctx: ActorContext, view: Observation,
  controls: Pick<PersistentSessionOptions, "images" | "signal" | "beforeSubmit" | "onSubmitted"> = {},
  store = chatStore(ctx.directory),
) {
  const { directory, safeId, chat, transport, projectId, identity } = ctx;
  const { audience, scene } = view;
  const actions = ctx.mcpUrl ? ctx.actions : undefined;
  const now = Date.now(), installed = ctx.installation();
  // The actor's own state comes from the installation, never from the route.
  const frame = view.frame ?? (installed && assembleBoundTurn(installed.binding, "message", now,
    { ...installed, log:chat, audience }));
  const memoryView = frame ?? openMemory(ctx.memory,{
    projectId, instance:ctx.instance, connection:ctx.connection,
    directory, actor:safeId, now, audience, log:chat, event:"message", budget:DEFAULT_ACTOR_CONTEXT_BYTES, elastic:true,
  });

  const checkGrant=grantCheck(ctx.installation, installed?.source, frame?.fence, frame?.valid);

  function validate() {
    controls.signal?.throwIfAborted();
    checkGrant();
    view.validate?.();
  }
  let lookup:Reading = memoryView;
  function render(active?:ActorSession, references: readonly string[] = []) {
    const slice = lookup.project ? lookup.project(active) : active && memoryView.refit ? memoryView.refit(undefined,active) : memoryView;
    if (!slice) throw Error("invalid_binding");
    const known = active && slice.episodeKey && active.episodes === slice.episodeKey;
    return {
      get text() {
        const context = known ? slice.recentContext : slice.context;
        return presentOrigin(ctx.origin,[view.header,memoryView.current,context,view.prompt,...(facts ?? []),...references].filter(Boolean).join("\n"));
      },
      active, included: (known ? slice.recentIncluded : slice.included) ?? [],
      presented: slice.presented, episodes: slice.episodeKey, recalled:slice.recalled,
      shared:slice.shared, privateWords:slice.privateWords ?? [],
    };
  }

  const facts: string[] | undefined = scene?.event === "clock" && !scene.addressed && view.discover &&
    actions?.requestWorld && ctx.instance && installed?.offline === false ? [] : undefined;
  const recalled: string[] = [];
  if (actions && view.discover) validate();
  const grants = actions && {
    validate,
    memory: memoryView.recall && { from: ref(), recall(query: string) {
      if (store.head()?.resetId !== chat.resetId) return "没有找到相关经历。";
      const result = memoryView.recall!(query);
      recalled.push(result);
      return result;
    } },
    turn: new TurnActions({
      worlds: {
        ...view.worlds,
        ...(scene?.room && { room: scene.room }),
        ...mediaWorlds(safeId, actions, view, {
          instance: ctx.instance, online: installed?.offline === false, signal: controls.signal, facts,
        }),
      },
      targets: view.privateTurn ? view.targets : view.targets?.map<PostTarget>(target => ({
        label: target.label,
        post: (messages, check) => messages.every(canSay) && (messages.length < 2 || canSay(messages.join("")))
          ? target.post(messages, check) : { stage: "rejected", reason: "message" },
      })),
    }, ref),
  };
  const refs: string[] = [];
  if (grants?.memory) refs.push("from: " + grants.memory.from);
  if (grants?.turn.here) refs.push(`here: ${grants.turn.here} (${grants.turn.names.join(", ")})`);
  for (const { label, to } of grants?.turn.targets ?? []) refs.push(label, "to: " + to);
  let sent!: ReturnType<typeof render>;
  // A reused handle also heard the private turns directly, even without a
  // memory provider. Check only on outbound speech, never in its prompt.
  function priorWords() {
    const session = sent.active;
    if (!session) return [];
    const words = [...render().privateWords];
    // A recalled position can represent both sides of an older private exchange.
    if (session?.recalled?.length) {
      const range={wanted:new Set(session.recalled),end:session.seen,retain:0};
      for (const {item} of actorEvidence(chat,safeId,now).lines(undefined,range))
        if (!item.world) words.push(item.visitor,item.self);
    }
    if (session?.privateFrom===undefined) return words;
    for (let i=session.privateFrom; i<session.seen; ++i) {
      const m=chat.messages[i];
      if (m.actorTurn && privateOrigin(m.world,m.channel)) words.push(m.text);
    }
    return words;
  }
  let prior:string[]|undefined;
  const canSay=(text:string)=>!echoesPrivate(text,sent.privateWords,recalled,prior??=priorWords());
  async function submit(session: SessionTurn) {
    const {active, bound} = session;
    const read = !view.transient && !controls.images?.length ? memoryView.prepare : undefined;
    if (read) validate();
    // Use the handshake to prepare the reader or collect timely World facts.
    // Only the reader is awaited; a late fact stays in this turn.
    const pair = (facts || (read && view.batch?.length)) && transport.kind==="penguin" ? new AbortController() : undefined;
    const signal = pair && controls.signal ? AbortSignal.any([pair.signal,controls.signal]) : pair?.signal ?? controls.signal;
    const reading = read?.({now,batch:view.batch??[],active,bound,validate,signal,
      cue:scene?.association});
    if (!pair) lookup = await reading ?? memoryView;
    // Penguin resolves the handle (including a 404 replacement) before asking
    // for the prompt. Project the snapshot for that handle only.
    async function prepare(sessionId?: string) {
      if (pair) lookup = await reading ?? memoryView;
      signal?.throwIfAborted();
      sent = render(session.current(sessionId), refs);
      return sent.text;
    }
    const beforeSubmit = (sessionId: string) => {
      validate();
      const borrowed = session.bind(sessionId);
      controls.beforeSubmit?.(sessionId);
      // Once the request leaves, even a lost response can mean the model
      // remembers it. Lend only the actual reused handle, until commit makes
      // it safe to resume again. A fresh session (including 404) is not saved yet.
      if (borrowed) {
        store.update(chat, latest => {
          const cursor = latest.actorSession;
          if (!cursor || latest.agentId !== chat.agentId || latest.messages.length < chat.messages.length ||
              JSON.stringify(cursor) !== JSON.stringify(borrowed)) throw new ChatArchiveError("changed");
          delete cursor.handle;
          return true;
        });
      }
    };
    let task: Promise<PersistentSessionResponse> | undefined;
    try {
      const options = { ...controls, signal, beforeSubmit, sessionId:active?.handle, onSubmitted() {
        controls.onSubmitted?.();
        if (view.scene && controls.onSubmitted) lookup.submitted?.(checkGrant);
      } };
      if (transport.kind === "host")
        return await runWorkbench(transport.client, chat.agentId, await prepare(active?.handle), options);
      task = transport.client.runInPersistentSession(pair || active ? prepare : await prepare(), {
        ...options,
        projectId, agentId:chat.agentId, provider:ctx.provider, modelId:ctx.modelId, thinkingLevel:ctx.thinkingLevel,
        title: `${ctx.charName} · 常驻会话`,
      });
      return pair ? (await Promise.all([task,reading]))[0] : await task;
    } catch (error) {
      if (pair) {
        pair.abort();
        await Promise.allSettled([task,reading]);
      }
      throw error;
    }
  }
  const turn = await runActorSession(chat, {
    transport:transport.kind, identity, project:projectId,
    open: actions && grants ? id => actions.open(id, grants) : undefined,
    grant:installed?.source, privateTurn:view.privateTurn,
    transient:view.transient || controls.images?.some(image => !!image.trim()),
  }, submit).catch(error=>{
    lookup.failed?.();
    throw error;
  });

  function commit(lines: readonly PersonaChatMessage[] = [], receiptKey?: string) {
    checkGrant();
    const positions = [...(view.positions ?? [])];
    const saved=store.update(chat, latest => {
      const actorTurn = latest.messages.length + 1;
      for (const line of lines) {
        positions.push(latest.messages.length);
        latest.messages.push({ ...line, actorTurn });
      }
      if (!turn.commit(latest, positions, sent)) return false;
      // Retire legacy handles only after a successful, authenticated turn.
      for (const key of ["worldRouteSessionId", "worldRouteStyleHash", "hostSessionId", "privateActor", "sessionId"]) {
        Reflect.deleteProperty(latest, key);
      }
      if (lines.length) latest.updatedAt = new Date().toISOString();
      return true;
    }, receiptKey);
    lookup.commit?.(saved,positions,checkGrant);
    return saved;
  }
  // A final model message belongs to this session. Only World posts cross
  // into the conversation, including for a silent turn with a real action.
  const { sessionId, metrics, toolCallsCount, toolCalls } = turn.result;
  return { res: { sessionId, metrics, toolCallsCount, toolCalls }, commit, failed:lookup.failed,
    included: sent.included, shared: sent.shared };
}

export type ObservationOwner = {
  role:string; dataRoot:string; configPath:string; signal:AbortSignal;
  model:{provider:string; model_id:string};
  actors:Actors;
  reserve():void;
  settle(metrics:PersistentSessionResponse["metrics"]):void;
};

// No parallel conversation, parser or action executor. Whether someone spoke
// or a change caught her attention, the same actor owns the foreground.
export function runObservation(owner:ObservationOwner, observation:WorldObservation) {
  const {role, dataRoot, configPath, model}=owner;
  const id=basename(role), dir=dirname(role);
  const {signal}=owner;
  const check=(cfg:EmaGlobalConfig)=>{
    if (realpathSync(join(cfg.personasDir,id))!==realpathSync(role)) throw Error("invalid_binding");
    const local=cfg.model?.personas?.[id];
    const provider=local?.provider || cfg.model?.provider, name=local?.modelId || cfg.model?.modelId;
    if (provider && provider!==model.provider || name && name!==model.model_id) throw Error("model_missing");
  };
  function checkPending() {
    if (observation.valid?.() === false) throw Error("expired");
  }
  return enqueueCompanionTurn(id,async()=>{
    checkPending();
    const cfg=loadEmaGlobalConfig(configPath);
    check(cfg);
    const ctx=await resolveActorContext(id,dir,{
      runtime:{dataRoot,actors:owner.actors},globalCfg:cfg,projectId:DEFAULT_PENGUIN_PROJECT_ID,
      provider:model.provider,modelId:model.model_id,
    });
    const {event,addressed,facts,recipient}=observation;
    const installed=ctx.installation();
    const actor=installed && assembleBoundTurn(installed.binding,event,Date.now(),{...installed,log:ctx.chat});
    if (!actor?.valid()) throw Error("invalid_binding");
    const peer=recipient?.current();
    if (recipient && !peer) throw Error("stale");
    // The foreground grant already owns frame validity, including at commit.
    function validateAudience() {
      const fresh=loadEmaGlobalConfig(configPath);
      check(fresh);
      if (peer) {
        const {world,channel}=peer;
        const live=recipient?.current();
        const scope=(c:EmaGlobalConfig)=>memoryScope(world,channel,c.activities?.personas?.[id]);
        if (live?.world!==world || live.channel!==channel || live.outgoing!==peer.outgoing ||
            scope(fresh)!==scope(cfg)) throw Error("stale");
      }
    }
    const prompt = [
      event==="call" ? "有人在叫你。" : event==="arrival" ? "有人来访。" : undefined,
      facts !== undefined && "<Observation>" + escapeXml(JSON.stringify(facts)) + "</Observation>",
      peer?.outgoing && "对方欢迎你主动来聊天。",
    ].filter(Boolean).join("\n");
    let speech = "";
    const targets: PostTarget[] = [];
    if (addressed && observation.room) targets.push({
      label: "在房间里说话（限一条）：",
      post(messages) {
        if (speech || messages.length !== 1) return { stage: "rejected", reason: "message" };
        speech = messages[0];
        return { stage: "queued" };
      },
    });
    targets.push(...recipient?.targets ?? []);
    const {res,commit,included,shared,failed}=await runForeground(ctx,{
      frame: actor, prompt, header: '<Event kind="' + event + '"/>', validate: validateAudience,
      targets,
      scene: observation, discover: event === "clock" && cfg.activities?.personas[id]?.publicShelf,
    },{
      signal,
      beforeSubmit() { checkPending(); owner.reserve(); },
      onSubmitted() { observation.submitted?.(); },
    });
    try {
      owner.settle(res.metrics);
      validateAudience();
      signal.throwIfAborted();
      // Room display and the device each own their own confirmation.
      commit();
      return { speech, included, shared };
    } catch (error) {
      failed?.();
      throw error;
    }
  },dir,signal);
}
