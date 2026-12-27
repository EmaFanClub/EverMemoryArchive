import {
  DEFAULT_PENGUIN_PROJECT_ID, loadEmaGlobalConfig, type EmaGlobalConfig, type EmaInput,
  actorHistory, actorProjection, emptyMetrics, escapeXml, memoryScope, microDream, recallMemory, runActorSession, sceneWindow,
  type ActorAudience, type ActorSession, type PersistentSessionOptions, type PersistentSessionResponse,
} from "@prism-shadow/EverMemoryArchive";
import { realpathSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { join, basename, dirname } from "node:path";
import type { ActionReceipt, WorldObservation } from "../../../ema/runtime/actor/managed.mjs";
import { assembleActorTurn, resolveActorContext, type ActorContext, type SessionHost } from "./actor-context.js";
import { ChatArchiveError, chatStore, enqueueCompanionTurn, type PersonaChatSession, type ReceiptLookup } from "./chat-session.js";
import { presentOrigin } from "./origin-store.js";
import type { Choice, Speak } from "./actor-actions.js";
import type { Actors } from "./actor-host.js";

interface Observation {
  scene?: WorldObservation;
  choices?: readonly Choice[];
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

function describeChoices(choices: ReadonlyMap<string, Choice>) {
  return Array.from(choices, ([id, {label}]) => "choice: " + id + " " + label.replace(/[\r\n]+/g, " ")).join("\n");
}

// A completed move can put another object within reach. Offer the new
// scene on the receipt, without another model turn or an inspection command.
function sceneChoices(scene: WorldObservation) {
  const choices = new Map<string, Choice>();
  function bind(offers: WorldObservation["offers"]) {
    for (const {id, label} of offers)
      choices.set(ref(), { label, run: async () => update(await scene.act(id)) });
  }
  function update(receipt: ActionReceipt) {
    if (receipt.stage !== "completed" && receipt.stage !== "started") return receipt;
    const next = scene.current?.();
    choices.clear();
    bind(next?.offers ?? []);
    if (next?.receipt?.stage === "started") {
      // Observe a later World push without performing the same action again.
      choices.set(ref(), { label: "查看刚才行动的进展", run() {
        const live = scene.current?.()?.receipt;
        return live?.stage === "completed" ? update(live) : live;
      } });
    }
    return { ...(next?.receipt ?? receipt), choices: describeChoices(choices) };
  }
  bind(scene.offers);
  return choices;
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

/** One foreground task, including on a cold start or 404. Rebuild both wire
 * variants from the same evidence, never from the output of another model. */
export async function runForeground(ctx: ActorContext, view: Observation,
  controls: Pick<PersistentSessionOptions, "images" | "signal" | "beforeSubmit" | "onSubmitted"> = {},
) {
  const { directory, safeId, chat, transport, projectId, identity } = ctx;
  const store = chatStore(directory);
  const { audience, scene, reply } = view;
  const actions = ctx.mcpUrl ? ctx.actions : undefined;
  const now = Date.now(), installed = ctx.installation();
  // The actor's own state comes from the installation, never from the route.
  const frame = view.frame ?? (installed && assembleActorTurn(directory, projectId, "message", now,
    { ...installed, log:chat, audience }));
  const scenes = frame ? [] : sceneWindow({directory, persona:safeId});

  function checkGrant() {
    if (ctx.installation()?.source !== installed?.source ||
        (frame && (frame.fence !== installed?.source || !frame.valid()))) throw Error("invalid_binding");
  }

  const standalone = (active?:ActorSession) => ({
    actor:safeId, scenes, experience:[], dialogue:actorHistory(chat,safeId,now,audience,active),
  });
  // A real incoming text is a cue. Never ask the reader about tool offers,
  // time ticks, outgoing preferences, attachments or a pending private lens.
  const cue = view.batch?.filter(m=>m.content.trim()).map(m=>m.sender.name+"："+m.content).join("\n");
  async function associate() {
    if (!cue || !ctx.readMemory || view.transient || controls.images?.length) return;
    controls.signal?.throwIfAborted();
    checkGrant();
    view.validate?.();
    const full = frame ?? actorProjection(standalone(),"message");
    return microDream(chat,safeId,now,audience,cue,ctx.readMemory(controls.signal),full.visible)
      .catch(()=>undefined);
  }
  const dream = await associate();
  function render(active?: ActorSession) {
    const slice = frame ? (active || dream ? frame.refit(undefined, active, dream) : frame) :
      actorProjection(standalone(active), "message", undefined, dream, active);
    if (!slice) throw Error("invalid_binding");
    const known = active && slice.episodeKey && active.episodes === slice.episodeKey;
    const context = known ? slice.recentContext : slice.context;
    return {
      text: presentOrigin(ctx.origin, [view.header, context, view.prompt, ...references].filter(Boolean).join("\n")),
      included: known ? slice.recentIncluded! : slice.included,
      episodes: slice.episodeKey, recalled:slice.recalled, shared: slice.shared, canSay:slice.allowsUtterance,
    };
  }

  // One task owns the current scene, its own memories and zero or more
  // destinations. The transport handle and reference values never leave it.
  const references: string[] = [];
  const choices = scene ? sceneChoices(scene) : new Map<string, Choice>();
  const posts = new Map<string, Speak>();
  let speech = "";
  const recalled: string[] = [];
  const from = ref();
  const memory = { from, recall(query: string) {
    const result = recallMemory(directory, chat, query, frame?.experience);
    recalled.push(result);
    return result;
  } };
  const offerPost = (label: string, send: Speak) => {
    const to = ref();
    posts.set(to, send);
    references.push(label, "to: " + to);
  };
  if (actions) {
    references.push("from: " + from);
    for (const choice of view.choices ?? []) choices.set(ref(), choice);
    if (view.batch) {
      for (const choice of actions.mediaChoices?.(safeId, view.batch) ?? []) choices.set(ref(), choice);
    }
    if (choices.size) references.push(describeChoices(choices));
    if (view.local) offerPost(view.local === "presence" ? "在房间里说话（限一条）：" : "回复当前私聊（多段合为一句台词）：", async messages => {
      const text = messages.join("\n");
      if (speech || (view.local === "presence" && (messages.length !== 1 || !canSay(text))))
        return { stage: "rejected", reason: "message" };
      speech = text;
      return { stage: "queued" };
    });
    if (reply) offerPost("回复当前交谈对象：", reply);
    for (const {label, post} of scene?.recipient?.targets ?? []) {
      offerPost(label + "（限一条）：", async messages =>
        messages.length === 1 && canSay(messages[0])
          ? post(messages[0])
          : { stage: "rejected", reason: "message" });
    }
  }
  const cold = render();
  let sent = cold;
  // Resuming omits words already in the session, not their privacy.
  const canSay = (text:string) => sent.canSay(text, recalled) && (sent === cold || cold.canSay(text));
  async function submit(active?: ActorSession) {
    const used = active ? render(active) : cold;
    let close: (() => Promise<void>) | undefined;
    function validate() {
      controls.signal?.throwIfAborted();
      checkGrant();
      view.validate?.();
    }
    const beforeSubmit = (sessionId: string) => {
      validate();
      // Only now is the actual transport known: a missing handle falls back to cold.
      sent = active?.handle === sessionId ? used : cold;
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
    try {
      const options = { ...controls, beforeSubmit, sessionId:active?.handle };
      if (transport.kind === "host")
        return await runWorkbench(transport.client, chat.agentId, used.text, options);
      return await transport.client.runInPersistentSession(cold.text, {
        ...options, resumedPrompt:active ? used.text : undefined,
        projectId, agentId:chat.agentId, provider:ctx.provider, modelId:ctx.modelId, thinkingLevel:ctx.thinkingLevel,
        title: `${ctx.charName} · 常驻会话`,
      });
    } finally {
      await close?.();
    }
  }
  const turn = await runActorSession(chat, {
    transport:transport.kind, identity, project:projectId,
    grant:installed?.source,
    transient:view.transient || controls.images?.some(image => !!image.trim()),
  }, submit);

  function commit(append?: (log: PersonaChatSession, confirmed: ReceiptLookup) => void, receiptKey?: string) {
    checkGrant();
    return store.update(chat, (latest, confirmed) => {
      const start = latest.messages.length;
      const changed = turn.commit(latest, () => append?.(latest, confirmed), sent.episodes, sent.recalled);
      for (let i = start; i < latest.messages.length; i++) latest.messages[i].actorTurn = start + 1;
      if (!changed) return false;
      // Retire legacy handles only after a successful, authenticated turn.
      for (const key of ["worldRouteSessionId", "worldRouteStyleHash", "hostSessionId", "privateActor", "sessionId"]) {
        Reflect.deleteProperty(latest, key);
      }
      if (latest.messages.length !== start) latest.updatedAt = new Date().toISOString();
      return true;
    }, receiptKey);
  }
  // A final model message belongs to this session. Only World posts cross
  // into the conversation, including for a silent turn with a real action.
  const { sessionId, metrics, toolCallsCount, toolCalls } = turn.result;
  return { res: { sessionId, metrics, toolCallsCount, toolCalls }, commit, speech,
    included: sent.included, shared: sent.shared };
}

export type ObservationOwner = {
  role:string; root:string; dataRoot:string; configPath:string; signal:AbortSignal;
  model:{provider:string; model_id:string};
  actors?:Actors;
  reserve():void;
  settle(metrics:PersistentSessionResponse["metrics"]):void;
};

// No parallel conversation, parser or action executor. Whether someone spoke
// or a change caught her attention, the same actor owns the foreground.
export function runObservation(owner:ObservationOwner, observation:WorldObservation) {
  const {role, dataRoot, configPath, model, root}=owner;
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
      runtime:{dataRoot,actors:owner.actors},globalCfg:cfg,projectId:DEFAULT_PENGUIN_PROJECT_ID,registered:true,actorRoot:root,
      provider:model.provider,modelId:model.model_id,
    });
    const {event,contact,facts,recipient}=observation;
    const installed=ctx.installation();
    const actor=installed && assembleActorTurn(role,ctx.projectId,event,Date.now(),{root,offline:installed.offline,log:ctx.chat});
    if (!actor?.valid()) throw Error("invalid_binding");
    const peer=recipient?.current();
    if (recipient && !peer) throw Error("stale");
    function validate() {
      const fresh=loadEmaGlobalConfig(configPath);
      check(fresh);
      if (!actor?.valid()) throw Error("invalid_binding");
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
    const {res,commit,included,speech,shared}=await runForeground(ctx,{
      frame: actor, prompt, header: '<Event kind="' + event + '"/>', validate,
      local: contact ? "presence" : undefined,
      scene: observation,
    },{
      signal,
      beforeSubmit() { checkPending(); owner.reserve(); },
      onSubmitted() { observation.submitted?.(); },
    });
    owner.settle(res.metrics);
    validate();
    signal.throwIfAborted();
    // Room display and the device each own their own confirmation. A final
    // answer is never a command, an outbound message or a delivery receipt.
    commit();
    return { speech, included, shared };
  },dir,signal);
}
