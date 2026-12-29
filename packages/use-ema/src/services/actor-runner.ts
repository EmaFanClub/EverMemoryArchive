import {
  DEFAULT_PENGUIN_PROJECT_ID, loadEmaGlobalConfig, type EmaGlobalConfig, type EmaInput,
  DEFAULT_ACTOR_CONTEXT_BYTES, actorEvidence, echoesPrivate, emptyMetrics, escapeXml, memoryScope, privateOrigin, runActorSession,
  type ActorAudience, type ActorSession, type PersistentSessionOptions, type PersistentSessionResponse,
} from "@prism-shadow/EverMemoryArchive";
import { realpathSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { join, basename, dirname } from "node:path";
import type { ActionReceipt, WorldObservation } from "../../../ema/runtime/actor/managed.mjs";
import { openMemory, type Reading } from "./session-memory.js";
import { assembleActorTurn, resolveActorContext, type ActorContext, type SessionHost } from "./actor-context.js";
import { ChatArchiveError, chatStore, enqueueCompanionTurn, type PersonaChatSession } from "./chat-session.js";
import { presentOrigin } from "./origin-store.js";
import type { Choice, Speak } from "./actor-actions.js";
import { offerMedia } from "./media-choices.js";
import type { Actors } from "./actor-host.js";

interface Observation {
  scene?: WorldObservation;
  choices?: readonly Choice[];
  discover?: boolean;
  batch?: readonly EmaInput[];
  local?: "chat" | "presence";
  reply?: Speak;
  validate?(): void;
  audience?: ActorAudience;
  header?: string;
  prompt: string;
  transient?: boolean;
  frame?: ReturnType<typeof assembleActorTurn>;
}

const ref = () => randomBytes(12).toString("base64url");

function describeChoices(choices: ReadonlyMap<string, Choice>, keys: Iterable<string> = choices.keys()) {
  return Array.from(keys, id => "choice: " + id + " " + choices.get(id)!.label.replace(/[\r\n\u2028\u2029]+/g, " ")).join("\n");
}

function grant(choices: Map<string, Choice>, choice: Choice) {
  const id = ref();
  choices.set(id, choice);
  return id;
}

// A failed or cancelled action can change the menu too. Only World
// receipts replace choices; a refusal or queued gesture is not a new scene.
function bindScene(scene: WorldObservation, choices: Map<string, Choice>) {
  // A change in the room replaces its own actions, not another World's offers.
  const keys = new Set<string>();
  const add = (choice: Choice) => keys.add(grant(choices, choice));
  function bind(offers: WorldObservation["offers"]) {
    for (const {id, label} of offers)
      add({ label, async run() {
        const receipt = await scene.act(id);
        return receipt.stage === "rejected" || receipt.stage === "queued" ? receipt : update(receipt);
      } });
  }
  function update(receipt: ActionReceipt, next = scene.current?.()) {
    for (const key of keys) choices.delete(key);
    keys.clear();
    if (next?.receipt && next.receipt.id !== receipt.id) return receipt;
    bind(next?.offers ?? []);
    if (next?.receipt?.stage === "started") {
      // Observe a later World push without performing the same action again.
      add({ label: "查看刚才行动的进展", run() {
        const current = scene.current?.(), live = current?.receipt;
        if (!live || live.id !== receipt.id) return;
        return live.stage === "started" ? live : update(live, current);
      } });
    }
    return { ...(next?.receipt ?? receipt), choices: describeChoices(choices, keys) };
  }
  bind(scene.offers);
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
  const { audience, scene, reply } = view;
  const actions = ctx.mcpUrl ? ctx.actions : undefined;
  const now = Date.now(), installed = ctx.installation();
  // The actor's own state comes from the installation, never from the route.
  const frame = view.frame ?? (installed && assembleActorTurn(directory, projectId, "message", now,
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
  function render(active?:ActorSession) {
    const slice = lookup.project ? lookup.project(active) : active && memoryView.refit ? memoryView.refit(undefined,active) : memoryView;
    if (!slice) throw Error("invalid_binding");
    const known = active && slice.episodeKey && active.episodes === slice.episodeKey;
    return {
      get text() {
        const context = known ? slice.recentContext : slice.context;
        return presentOrigin(ctx.origin,[view.header,memoryView.current,context,view.prompt,...references].filter(Boolean).join("\n"));
      },
      included: (known ? slice.recentIncluded : slice.included) ?? [],
      episodes: slice.episodeKey, recalled:slice.recalled, shared:slice.shared, privateWords:slice.privateWords ?? [],
    };
  }

  // One task owns the current scene, its own memories and zero or more
  // destinations. The transport handle and reference values never leave it.
  const references: string[] = [];
  const choices = new Map<string, Choice>();
  if (scene) bindScene(scene, choices);
  const posts = new Map<string, Speak>();
  let speech = "";
  const recalled: string[] = [];
  const memory = memoryView.recall && { from:ref(), recall(query:string) {
    const result = memoryView.recall!(query);
    recalled.push(result);
    return result;
  } };
  const offerPost = (label: string, send: Speak) => {
    const to = ref();
    posts.set(to, send);
    references.push(label, "to: " + to);
  };
  if (actions && view.discover) validate();
  const media = actions && await offerMedia(safeId, actions, view, {
    instance: ctx.instance, online: installed?.offline === false, signal: controls.signal,
  });
  if (actions) {
    if (memory) references.push("from: " + memory.from);
    for (const choice of view.choices ?? []) grant(choices, choice);
    if (media) {
      if (media.guidance) references.push(media.guidance);
      if (media.heading) references.push(media.heading);
      for (const choice of media.choices) grant(choices, choice);
      for (const { label, entries } of media.sections ?? []) {
        const key = grant(choices, { label, run(check) {
          check();
          choices.delete(key);
          const added = entries.map(entry => grant(choices, entry));
          return { stage: "completed", externalData: true, choices: media.heading + "\n" + describeChoices(choices, added) };
        } });
      }
    }
    if (choices.size) references.push(describeChoices(choices));
    if (view.local) offerPost(view.local === "presence" ? "在房间里说话（限一条）：" : "回复当前私聊（多段合为一句台词）：", async messages => {
      const text = messages.join("\n");
      if (speech || (view.local === "presence" && (messages.length !== 1 || !canSay(text))))
        return { stage: "rejected", reason: "message" };
      speech = text;
      return { stage: "queued" };
    });
    if (reply) offerPost("回复当前交谈对象：", async (messages,check) =>
      messages.every(canSay) && (messages.length < 2 || canSay(messages.join("")))
        ? reply(messages,check) : {stage:"rejected",reason:"message"});
    for (const {label, post} of scene?.recipient?.targets ?? []) {
      offerPost(label + "（限一条）：", async messages =>
        messages.length === 1 && canSay(messages[0])
          ? post(messages[0])
          : { stage: "rejected", reason: "message" });
    }
  }
  let cold:ReturnType<typeof render>, sent!:typeof cold;
  // A reused handle also heard the private turns directly, even without a
  // memory provider. Check only on outbound speech, never in its prompt.
  function priorWords() {
    if (sent===cold) return [];
    const words=[...cold.privateWords];
    const session=chat.actorSession;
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
  async function submit(active?: ActorSession, bound?: ActorSession) {
    const read = !view.transient && !controls.images?.length ? memoryView.prepare : undefined;
    if (read) validate();
    // A question may need a reader. Prepare the same actor session while it
    // runs, but give neither the actor nor its tools an incomplete prompt.
    const pair = read && view.batch?.length && transport.kind==="penguin" ? new AbortController() : undefined;
    const signal = pair && controls.signal ? AbortSignal.any([pair.signal,controls.signal]) : pair?.signal ?? controls.signal;
    const reading = read?.({now,batch:view.batch??[],active,bound,validate,signal,
      cue:scene?.association,associationUntil:scene?.associationUntil});
    async function prepare(sessionId?: string) {
      lookup = await reading ?? memoryView;
      signal?.throwIfAborted();
      cold = render();
      sent = active && (!sessionId || active.handle===sessionId) ? render(active) : cold;
      return sent.text;
    }
    if (!pair) await prepare();
    let close: (() => Promise<void>) | undefined;
    const beforeSubmit = (sessionId: string) => {
      validate();
      // Only now is the actual transport known: a missing handle falls back to cold.
      if (active?.handle !== sessionId) sent = cold;
      close = actions?.open(sessionId, { posts, choices, memory, validate });
      controls.beforeSubmit?.(sessionId);
      // Once the request leaves, even a lost response can mean the model
      // remembers it. Lend only the actual reused handle, until commit makes
      // it safe to resume again. A fresh session (including 404) is not saved yet.
      if (active?.handle === sessionId) {
        store.update(chat, latest => {
          const cursor = latest.actorSession;
          if (!cursor || latest.agentId !== chat.agentId || latest.messages.length < chat.messages.length ||
              JSON.stringify(cursor) !== JSON.stringify(active)) throw new ChatArchiveError("changed");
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
        return await runWorkbench(transport.client, chat.agentId, sent.text, options);
      task = transport.client.runInPersistentSession(pair ? prepare : cold.text, {
        ...options, resumedPrompt:!pair && active ? sent.text : undefined,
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
    } finally {
      await close?.();
    }
  }
  const turn = await runActorSession(chat, {
    transport:transport.kind, identity, project:projectId,
    grant:installed?.source, privateTurn:view.local==="chat",
    transient:view.transient || controls.images?.some(image => !!image.trim()),
  }, submit).catch(error=>{
    lookup.failed?.();
    throw error;
  }).finally(media?.close);

  function commit(append?: (log: PersonaChatSession) => void, receiptKey?: string) {
    checkGrant();
    const saved=store.update(chat, latest => {
      const start = latest.messages.length;
      const changed = turn.commit(latest, () => append?.(latest), sent.episodes, sent.recalled);
      for (let i = start; i < latest.messages.length; i++) latest.messages[i].actorTurn = start + 1;
      if (!changed) return false;
      // Retire legacy handles only after a successful, authenticated turn.
      for (const key of ["worldRouteSessionId", "worldRouteStyleHash", "hostSessionId", "privateActor", "sessionId"]) {
        Reflect.deleteProperty(latest, key);
      }
      if (latest.messages.length !== start) latest.updatedAt = new Date().toISOString();
      return true;
    }, receiptKey);
    lookup.commit?.(saved,turn.positions,checkGrant);
    return saved;
  }
  // A final model message belongs to this session. Only World posts cross
  // into the conversation, including for a silent turn with a real action.
  const { sessionId, metrics, toolCallsCount, toolCalls } = turn.result;
  return { res: { sessionId, metrics, toolCallsCount, toolCalls }, commit, speech, failed:lookup.failed,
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
      runtime:{dataRoot,actors:owner.actors},globalCfg:cfg,projectId:DEFAULT_PENGUIN_PROJECT_ID,registered:true,
      provider:model.provider,modelId:model.model_id,
    });
    const {event,contact,facts,recipient}=observation;
    const installed=ctx.installation();
    const actor=installed && assembleActorTurn(role,ctx.projectId,event,Date.now(),{...installed,log:ctx.chat});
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
      contact ? "有人在场。" : "现在没有人在和你说话。",
      facts !== undefined && "<Observation>" + escapeXml(JSON.stringify(facts)) + "</Observation>",
      peer?.outgoing && "对方欢迎你主动来聊天。",
    ].filter(Boolean).join("\n");
    const {res,commit,included,speech,shared,failed}=await runForeground(ctx,{
      frame: actor, prompt, header: '<Event kind="' + event + '"/>', validate: validateAudience,
      local: contact ? "presence" : undefined,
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
