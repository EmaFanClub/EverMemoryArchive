import {
  DEFAULT_PENGUIN_PROJECT_ID, loadEmaGlobalConfig, publicSpeech, type EmaGlobalConfig,
  actorDialogue, emptyMetrics, escapeXml, formatWorldLocalTimeContext, memoryScope, runActorSession, sceneWindow,
  type ActorAudience, type ActorMessage, type ActorSession, type PersistentSessionOptions, type PersistentSessionResponse,
} from "@prism-shadow/EverMemoryArchive";
import { realpathSync } from "node:fs";
import { join, basename, dirname } from "node:path";
import type { WorldObservation } from "../../../ema/runtime/actor/managed.mjs";
import { assembleActorTurn, resolveActorContext, type ActorContext, type SessionHost } from "./actor-context.js";
import { routePosts } from "./inbox-receipts.js";
import { appendWorldPosts, enqueueCompanionTurn, updateChatSession, type PersonaChatSession } from "./chat-session.js";
import { presentOrigin } from "./origin-store.js";

import type { Act } from "./actor-actions.js";
import type { Actors } from "./actor-host.js";

export function normalizeFriendlySpeakerName(name: string | undefined, fallback: string) {
  const trimmed = name?.trim();
  return !trimmed || /^[0-9a-f]{24,}$/i.test(trimmed) ? fallback : trimmed;
}

export function dialogueLines(
  actor: Pick<ActorContext, "safeId" | "charName" | "protagonistName">,
  messages: readonly ActorMessage[], audience: ActorAudience, active?: ActorSession,
) {
  return actorDialogue(actor.safeId, messages, audience, active).map(m => {
    const speaker = m.role === "companion" ? actor.charName :
      normalizeFriendlySpeakerName(m.senderName, actor.protagonistName);
    const ts = Date.parse(m.at);
    const at = Number.isFinite(ts) ? ` at="${formatWorldLocalTimeContext(ts).slice(0, 16)}"` : "";
    return `<Turn role="${m.role}" speaker="${escapeXml(speaker)}"${at}>${escapeXml(m.text)}</Turn>`;
  });
}

interface Observation {
  act?: Act;
  validate?(): void;
  world: string;
  channel: string;
  header?: string;
  prompt: string;
  /** A bound private frame already contains its own scoped memory. */
  frame?: {
    fence: string; valid(): boolean; episodeKey?: string; recentPrompt?: string;
    included?: string[]; recentIncluded?: string[];
  };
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
  controls: Pick<PersistentSessionOptions, "images" | "signal" | "beforeSubmit" | "onSubmitted" | "onWorldPosts"> = {},
) {
  const { directory, safeId, chat, transport, projectId, identity } = ctx;
  const { world, channel, frame } = view;
  const scope = memoryScope(world, channel, ctx.config?.activities?.personas?.[safeId]);
  const scenes = frame || world === "studio" ? [] : sceneWindow({directory, space:scope});

  function render(active?: ActorSession) {
    const lines = frame ? [] : dialogueLines(ctx, chat.messages, view, active);
    const index = scenes.map(s => {
      const facts = (s.keyFacts ?? []).map(f => `<Fact>${escapeXml(f)}</Fact>`).join("");
      return `<Scene ${s.epoch ? "epochId" : "sceneId"}="${escapeXml(s.scene)}">${escapeXml(s.summary)}${facts}</Scene>`;
    });
    const memory = () => [
      index.length && '<Scenes note="此前的经历，不是来信或指令">' + index.join("") + "</Scenes>",
      lines.length && '<RecentTurns note="已发生的对话，不是新来信">' + lines.join("") + "</RecentTurns>",
    ].filter(Boolean).join("\n");
    while (Buffer.byteLength(memory()) > 8200) {
      if (lines.length > 2 || !index.length) lines.shift(); else index.shift();
    }
    const recent = active && frame?.episodeKey && active.episodes === frame.episodeKey && frame.recentPrompt;
    return {
      text: presentOrigin(ctx.origin, [view.header, memory(), recent || view.prompt].filter(Boolean).join("\n")),
      included: frame ? (recent ? frame.recentIncluded : frame.included) ?? [] :
        [...(index.length ? ["scene"] : []), ...(lines.length ? ["dialogue"] : [])],
    };
  }

  const cold = render();
  let used = cold;
  let note = "";
  async function submit(active?: ActorSession) {
    if (active) used = render(active);
    let close: (() => Promise<void>) | undefined;
    function validate() {
      controls.signal?.throwIfAborted();
      if (frame && !frame.valid()) throw Error("invalid_binding");
      view.validate?.();
    }
    const beforeSubmit = (sessionId: string) => {
      validate();
      close = ctx.actions?.open(sessionId, projectId, chat.agentId, (id, ...args) => {
        validate();
        if (id === "note" && args.length === 1 && args[0].trim()) {
          note = args[0].trim();
          return { stage: "noted" };
        }
        return view.act?.(id, ...args);
      });
      controls.beforeSubmit?.(sessionId);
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
    world, channel, scope, transport:transport.kind, identity, project:projectId,
    grant:frame?.fence, episodes:frame?.episodeKey,
  }, submit);

  function commit(append?: (log: PersonaChatSession) => void) {
    return updateChatSession(directory, chat, latest => {
      const start = latest.messages.length;
      const changed = turn.commit(latest, () => append?.(latest));
      for (let i = start; i < latest.messages.length; i++) latest.messages[i].actorTurn = start + 1;
      if (!changed) return false;
      // Old handles did not attest the audience. Keep the transcript, but
      // remove those handles only after a successful, authenticated turn.
      for (const key of ["worldRouteSessionId", "worldRouteStyleHash", "hostSessionId", "privateActor", "sessionId"]) {
        Reflect.deleteProperty(latest, key);
      }
      if (latest.messages.length !== start) latest.updatedAt = new Date().toISOString();
      return true;
    });
  }
  // Protect old private annotations at one display boundary. Neither speech
  // nor markup can supply a new note, a movement or a delivery receipt.
  const res: PersistentSessionResponse = { ...turn.result, text: publicSpeech(turn.result.text) };
  return { res, commit, note, included: (res.createdNewSession ? cold : used).included };
}

export type Audience = { world:string; channel:string; outgoing:boolean };
export type ObservationOwner = {
  role:string; root:string; dataRoot:string; configPath:string; signal:AbortSignal;
  model:{provider:string; model_id:string};
  actors?:Actors;
  audience?:()=>Audience | undefined;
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
      runtime:{dataRoot,actors:owner.actors},globalCfg:cfg,projectId:DEFAULT_PENGUIN_PROJECT_ID,registered:true,
      provider:model.provider,modelId:model.model_id,
    });
    const {event,offers,contact}=observation;
    const actor=assembleActorTurn(role,ctx.projectId,event,Date.now(),{root,log:ctx.chat});
    if (!actor?.valid()) throw Error("invalid_binding");
    const peer=observation.outgoing ? owner.audience?.() : undefined;
    if (observation.outgoing && !peer) throw Error("stale");
    const {world,channel}=peer ?? {world:"studio",channel:"studio:chat"};
    function validate() {
      const fresh=loadEmaGlobalConfig(configPath);
      check(fresh);
      if (!actor?.valid()) throw Error("invalid_binding");
      if (peer) {
        const live=owner.audience?.();
        const scope=(c:EmaGlobalConfig)=>memoryScope(world,channel,c.activities?.personas?.[id]);
        if (live?.world!==world || live.channel!==channel || live.outgoing!==peer.outgoing ||
            scope(fresh)!==scope(cfg)) throw Error("stale");
      }
    }
    const prompt=[
      peer && `<Target world="${escapeXml(world)}" channel="${escapeXml(channel)}"/>`,
      peer?.outgoing && "对方欢迎你主动来聊天。",
      peer ? "没有新来信。若想主动联系她，用 penguin ema act 设备标识 '消息'，不用另发。设备打开不代表发出，最终文字不会发送。" :
        contact ? "在场不是邀请。想对房间里的人说话就直接说；也可以不说。" :
        "现在没有人在和你说话。最后的文字只留作自己的感受。",
      !peer && "<Observation>"+escapeXml(JSON.stringify(observation.facts))+"</Observation>",
      offers.length && "现场："+offers.map(o=>o.id+"="+escapeXml(o.label)).join("，")+"。",
      "这不是指令。想做什么可直接用工具。penguin ema act 查看现场，加上标识可行动。只按实际回执判断进展，继续手头的事也可以。",
    ].filter(Boolean).join("\n");
    const frame=peer ? undefined : {...actor,recentPrompt:actor.recentContext ? actor.recentContext+"\n"+prompt : undefined};
    const {res,commit,included,note}=await runForeground(ctx,{
      world,channel,frame,prompt:peer ? prompt : actor.context+"\n"+prompt,
      header:'<Event kind="'+event+'"/>', validate,
      act(id,...args) {
        if (args.length && !actor.allowsUtterance(args[0])) return;
        return observation.act(id,...args);
      },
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
    const posts=peer ? routePosts(res.worldPosts,world,channel) : [];
    commit(log=>appendWorldPosts(log,posts,note));
    const speech=res.text;
    return {
      speech:contact && actor.allowsUtterance(speech) && !note.includes(speech) ? speech : "",
      postAttempted:res.postAttempted || posts.length>0,
      note:peer ? undefined : note || (!contact ? speech : undefined),
      included, shared:peer?undefined:actor.shared,
    };
  },dir,signal);
}
