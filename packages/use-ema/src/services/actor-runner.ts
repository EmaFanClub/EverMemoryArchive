import {
  DEFAULT_PENGUIN_PROJECT_ID, loadEmaGlobalConfig, type EmaGlobalConfig, type EmaInput,
  actorHistory, actorProjection, emptyMetrics, escapeXml, memoryScope, recallMemory, runActorSession, sceneWindow,
  type ActorAudience, type ActorSession, type PersistentSessionOptions, type PersistentSessionResponse,
} from "@prism-shadow/EverMemoryArchive";
import { realpathSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { join, basename, dirname } from "node:path";
import type { ActionReceipt, WorldObservation } from "../../../ema/runtime/actor/managed.mjs";
import { assembleActorTurn, resolveActorContext, type ActorContext, type SessionHost } from "./actor-context.js";
import { ChatArchiveError, chatStore, enqueueCompanionTurn, type PersonaChatSession, type ReceiptLookup } from "./chat-session.js";
import { presentOrigin } from "./origin-store.js";
import { isDelivery, type Delivery } from "./delivery.js";
import type { Choice, PostInput, Speak } from "./actor-actions.js";
import type { Actors } from "./actor-host.js";

interface Observation {
  scene?: WorldObservation;
  choices?: readonly Choice[];
  batch?: readonly EmaInput[];
  local?: "chat" | "presence";
  post?(input: PostInput, check: () => void, canSay: (text: string) => boolean): Promise<unknown>;
  validate?(): void;
  audience?: ActorAudience;
  header?: string;
  prompt: string;
  transient?: boolean;
  frame?: ReturnType<typeof assembleActorTurn>;
}

const ref = () => randomBytes(12).toString("base64url");

function describeChoices(choices: ReadonlyMap<string, Choice>) {
  const rows: string[] = [];
  let focus: readonly string[] | undefined;
  for (const [id, choice] of choices) {
    if (choice.focus !== focus) {
      focus = choice.focus;
      rows.push(focus ? "以下选项的 focus：" + focus.join("、") : "以下选项不需要 focus。");
    }
    rows.push("choice: " + id + " " + choice.label.replace(/[\r\n]+/g, " "));
  }
  return rows.join("\n");
}

// A completed move can put another object within reach. Offer the new
// scene on the receipt, without another model turn or an inspection command.
function sceneChoices(scene: WorldObservation) {
  const choices = new Map<string, Choice>();
  function bind(offers: WorldObservation["offers"]) {
    for (const { id, label, via } of offers) {
      if (!via) choices.set(ref(), { label, run: async () => update(await scene.act(id)) });
    }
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

/** One model call, including on a cold start or 404. Rebuild both wire
 * variants from the same evidence, never from the output of another model. */
export async function runForeground(ctx: ActorContext, view: Observation,
  controls: Pick<PersistentSessionOptions, "images" | "signal" | "beforeSubmit" | "onSubmitted"> = {},
) {
  const { directory, safeId, chat, transport, projectId, identity } = ctx;
  const store = chatStore(directory);
  const { audience, post } = view;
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

  function render(active?: ActorSession) {
    const slice = frame ? (active ? frame.refit(undefined, active) : frame) :
      actorProjection({actor:safeId, scenes, experience:[], dialogue:actorHistory(chat,safeId,now,audience,active)}, "message");
    if (!slice) throw Error("invalid_binding");
    const known = active && slice.episodeKey && active.episodes === slice.episodeKey;
    const context = known ? slice.recentContext : slice.context;
    return {
      text: presentOrigin(ctx.origin, [view.header, context, view.prompt, ...references].filter(Boolean).join("\n")),
      included: known ? slice.recentIncluded! : slice.included,
      episodes: slice.episodeKey, shared: slice.shared, canSay:slice.allowsUtterance,
    };
  }

  // One task owns the current scene, its own memories and zero or more
  // destinations. The transport handle and reference values never leave it.
  const references: string[] = [];
  const choices = view.scene ? sceneChoices(view.scene) : new Map<string, Choice>();
  const posts = new Map<string, Speak>();
  const speech: { text: string; delivery?: Delivery } = { text: "" };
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
    if (view.local) offerPost(view.local === "presence" ? "向面前的人说话（限一条，不选设备）：" : "向面前的人说话（多段合为一句台词，不选设备）：", async ({ messages, via, delivery }) => {
      const text = messages.join("\n");
      if (via || speech.text || (delivery && !isDelivery(delivery)) ||
          (view.local === "presence" && (messages.length !== 1 || delivery || !canSay(text))))
        return { stage: "rejected", reason: "message" };
      speech.text = text;
      if (isDelivery(delivery)) speech.delivery = delivery;
      return { stage: "queued" };
    });
    if (post) offerPost(view.audience ? "回复当前交谈对象：" : "通过现场设备联系对方：",
      async (input, check) => input.delivery
        ? { stage: "rejected", reason: "delivery" } : post(input, check, canSay));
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
      const changed = turn.commit(latest, () => append?.(latest, confirmed), sent.episodes);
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
    const {event,offers,contact,facts,recipient}=observation;
    const installed=ctx.installation();
    const actor=installed && assembleActorTurn(role,ctx.projectId,event,Date.now(),{root,offline:installed.offline,log:ctx.chat});
    if (!actor?.valid()) throw Error("invalid_binding");
    const peer=recipient?.();
    if (recipient && !peer) throw Error("stale");
    function validate() {
      const fresh=loadEmaGlobalConfig(configPath);
      check(fresh);
      if (!actor?.valid()) throw Error("invalid_binding");
      if (peer) {
        const {world,channel}=peer;
        const live=recipient?.();
        const scope=(c:EmaGlobalConfig)=>memoryScope(world,channel,c.activities?.personas?.[id]);
        if (live?.world!==world || live.channel!==channel || live.outgoing!==peer.outgoing ||
            scope(fresh)!==scope(cfg)) throw Error("stale");
      }
    }
    const devices = offers.filter(o => o.via);
    const prompt = [
      contact ? "有人在场。想说话时用 mcp__ema__post，也可以不说。" : "现在没有人在和你说话。",
      facts !== undefined && "<Observation>" + escapeXml(JSON.stringify(facts)) + "</Observation>",
      peer?.outgoing && "对方欢迎你主动来聊天。",
      peer && ctx.mcpUrl && "想联系对方时，选设备目标的 to，via 选 " +
        devices.map(o => o.via).join(" 或 ") + "。只交给设备一条正文，排队不代表送达。",
      "用 mcp__ema__act 选择现场行动，按真实回执判断进展。普通文字留给自己。",
    ].filter(Boolean).join("\n");
    const {res,commit,included,speech,shared}=await runForeground(ctx,{
      frame: actor, prompt, header: '<Event kind="' + event + '"/>', validate,
      local: contact ? "presence" : undefined,
      scene: observation,
      post:peer ? async ({ messages, via }, _check, allowed) => {
        const device = via && devices.find(o => o.via === via);
        if (!device || messages.length !== 1 || !allowed(messages[0]))
          return { stage:"rejected", reason:"message" };
        return observation.act(device.id, messages[0]);
      } : undefined,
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
    return { speech: speech.text, included, shared };
  },dir,signal);
}
