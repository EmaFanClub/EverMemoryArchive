import {
  DEFAULT_PENGUIN_PROJECT_ID, loadEmaGlobalConfig, publicSpeech, type EmaGlobalConfig,
  actorHistory, actorProjection, emptyMetrics, escapeXml, memoryScope, runActorSession, sceneWindow,
  type ActorAudience, type ActorSession, type PersistentSessionOptions, type PersistentSessionResponse,
} from "@prism-shadow/EverMemoryArchive";
import { realpathSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { join, basename, dirname } from "node:path";
import type { WorldObservation } from "../../../ema/runtime/actor/managed.mjs";
import { assembleActorTurn, resolveActorContext, type ActorContext, type SessionHost } from "./actor-context.js";
import { ChatArchiveError, chatStore, enqueueCompanionTurn, type PersonaChatSession, type ReceiptLookup } from "./chat-session.js";
import { presentOrigin } from "./origin-store.js";

import type { Act, PostInput } from "./actor-actions.js";
import type { Actors } from "./actor-host.js";

interface Observation {
  actions?: Act;
  post?(input: PostInput, check: () => void, canSay: (text: string) => boolean): Promise<unknown>;
  validate?(): void;
  audience?: ActorAudience;
  header?: string;
  prompt: string;
  transient?: boolean;
  frame?: ReturnType<typeof assembleActorTurn>;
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
  const to = ctx.mcpUrl && post ? randomBytes(16).toString("base64url") : undefined;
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
      text: presentOrigin(ctx.origin, [view.header, context, view.prompt, to && "to: " + to].filter(Boolean).join("\n")),
      included: known ? slice.recentIncluded! : slice.included,
      episodes: slice.episodeKey, shared: slice.shared, canSay:slice.allowsUtterance,
    };
  }

  const cold = render();
  let sent = cold;
  // Resuming omits words already in the session, not their privacy.
  const canSay = (text:string) => sent.canSay(text) && (sent === cold || cold.canSay(text));
  let note = "";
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
      close = ctx.actions?.open(sessionId, projectId, chat.agentId, (id, ...args) => {
        validate();
        if (id === "note" && args.length === 1 && args[0].trim()) {
          note = args[0].trim();
          return { stage: "noted" };
        }
        return view.actions?.(id, ...args);
      }, to && post ? {
        to, send(input, check) {
          validate();
          return post(input, () => { check(); validate(); }, canSay);
        },
      } : undefined);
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
  // Protect old private annotations at one display boundary. Neither speech
  // nor markup can supply a new note, a movement or a delivery receipt.
  const res: PersistentSessionResponse = { ...turn.result, text: publicSpeech(turn.result.text) };
  return { res, commit, note, included: sent.included, shared: sent.shared, canSay };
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
    const prompt=[
      contact ? "在场不是邀请。想对房间里的人说话就直接说；也可以不说。" :
        "现在没有人在和你说话。最后的文字只留作自己的感受。",
      facts!==undefined && "<Observation>"+escapeXml(JSON.stringify(facts))+"</Observation>",
      offers.length && "现场："+offers.map(o=>o.id+"="+escapeXml(o.label)).join("，")+"。",
      peer && `<Target world="${escapeXml(peer.world)}" channel="${escapeXml(peer.channel)}"/>`,
      peer?.outgoing && "对方欢迎你主动来聊天。",
      peer && ctx.mcpUrl && "想联系对方可用 mcp__ema__post，to 取末尾的值，via 选现场提供的 phone 或 computer，messages 放一条正文。queued 只是交给设备，不能当成已发出。",
      "这不是指令。想做什么可直接用工具。penguin ema act 查看现场，加上标识可行动。只按实际回执判断进展，继续手头的事也可以。",
    ].filter(Boolean).join("\n");
    const {res,commit,included,note,shared,canSay}=await runForeground(ctx,{
      frame:actor,prompt,
      header:'<Event kind="'+event+'"/>', validate,
      actions:(id,...args)=>args.length ? undefined : observation.act(id),
      post:peer ? async ({ messages, via }, _check, allowed) => {
        const device = via && offers.find(o => o.via === via);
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
    const speech=res.text;
    return {
      speech:contact && canSay(speech) && !note.includes(speech) ? speech : "",
      note:note || (!contact ? speech : undefined),
      included, shared,
    };
  },dir,signal);
}
