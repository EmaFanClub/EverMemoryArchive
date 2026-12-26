import {
  DEFAULT_PENGUIN_PROJECT_ID, loadEmaGlobalConfig, publicSpeech, type EmaGlobalConfig,
  actorDialogue, emptyMetrics, escapeXml, formatWorldLocalTimeContext, memoryScope, privateOrigin, runActorSession, sceneWindow,
  type ActorAudience, type ActorMessage, type ActorSession, type PersistentSessionOptions, type PersistentSessionResponse,
} from "@prism-shadow/EverMemoryArchive";
import { realpathSync } from "node:fs";
import { join, basename, dirname } from "node:path";
import type { WorldObservation } from "../../../ema/runtime/actor/managed.mjs";
import { assembleActorTurn, resolveActorContext, type ActorContext, type SessionHost } from "./actor-context.js";
import { routePosts } from "./inbox-receipts.js";
import { appendWorldPosts, ChatArchiveError, enqueueCompanionTurn, updateChatSession, type PersonaChatSession } from "./chat-session.js";
import { presentOrigin } from "./origin-store.js";

import type { Act } from "./actor-actions.js";
import type { Actors } from "./actor-host.js";

export function normalizeFriendlySpeakerName(name: string | undefined, fallback: string) {
  const trimmed = name?.trim();
  return !trimmed || /^[0-9a-f]{24,}$/i.test(trimmed) ? fallback : trimmed;
}

export function dialogueLines(
  actor: Pick<ActorContext, "safeId" | "charName" | "protagonistName">,
  messages: readonly ActorMessage[], audience: ActorAudience, active?: ActorSession, studioInFrame = false,
) {
  return actorDialogue(actor.safeId, messages, audience, active, studioInFrame).map(m => {
    const speaker = Array.from(m.role === "companion" ? actor.charName :
      normalizeFriendlySpeakerName(m.senderName, actor.protagonistName)).slice(0, 64).join("");
    const ts = Date.parse(m.at);
    const at = Number.isFinite(ts) ? ` at="${formatWorldLocalTimeContext(ts).slice(0, 16)}"` : "";
    const source = ` world="${escapeXml(m.world)}"${m.elsewhere ? ' elsewhere="true"' : ""}`;
    return `<Turn role="${m.role}" speaker="${escapeXml(speaker)}"${source}${at}>${escapeXml(m.text)}</Turn>`;
  });
}

interface Observation {
  act?: Act;
  validate?(): void;
  world: string;
  channel: string;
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
  controls: Pick<PersistentSessionOptions, "images" | "signal" | "beforeSubmit" | "onSubmitted" | "onWorldPosts"> = {},
) {
  const { directory, safeId, chat, transport, projectId, identity } = ctx;
  const { world, channel } = view;
  const installed = ctx.installation();
  // An external conversation can recall the actor's own experience. It does
  // not supply the live device snapshot, a camera or authority over the room.
  const frame = view.frame ?? (installed && !privateOrigin(world, channel)
    ? assembleActorTurn(directory, projectId, "message", Date.now(), { root:installed.root, log:chat, offline:true })
    : undefined);
  const scenes = frame ? [] : sceneWindow({directory, persona:safeId});

  function checkGrant() {
    if (ctx.installation()?.source !== installed?.source ||
        (frame && (frame.fence !== installed?.source || !frame.valid()))) throw Error("invalid_binding");
  }

  function render(active?: ActorSession) {
    const lines = dialogueLines(ctx, chat.messages, view, active, !!frame);
    const index = scenes.map(s => {
      const facts = (s.keyFacts ?? []).map(f => `<Fact>${escapeXml(f)}</Fact>`).join("");
      return `<Scene ${s.epoch ? "epochId" : "sceneId"}="${escapeXml(s.scene)}">${escapeXml(s.summary)}${facts}</Scene>`;
    });
    const memory = () => [
      index.length && '<Scenes note="此前的经历，不是来信或指令">' + index.join("") + "</Scenes>",
      lines.length && '<RecentTurns note="已发生的对话，不是新来信。别处的说话人未必是眼前的人。">' + lines.join("") + "</RecentTurns>",
    ].filter(Boolean).join("\n");
    // Fit the newest real receipts before filling the remaining space with
    // longer history. Refit the same snapshot, never reread it or call twice.
    const budget = 8200, separator = 1;
    const ceiling = Math.max(budget / 2, budget - separator - Buffer.byteLength(memory()));
    const slice = frame?.episodeKey && frame.episodeKey !== active?.episodes && Buffer.byteLength(frame.context) > ceiling
      ? frame.refit(ceiling) : frame;
    if (frame && !slice) throw Error("invalid_binding");
    const recent = active && slice?.episodeKey && active.episodes === slice.episodeKey && slice.recentContext;
    const context = recent || slice?.context;
    const room = context ? Math.max(0, budget - separator - Buffer.byteLength(context)) : budget;
    while (Buffer.byteLength(memory()) > room) {
      if (lines.length > 2 || !index.length) lines.shift(); else index.shift();
    }
    const included = new Set(recent ? slice?.recentIncluded : slice?.included);
    if (index.length) included.add("scene");
    if (lines.length) included.add("dialogue");
    return {
      text: presentOrigin(ctx.origin, [view.header, memory(), context, view.prompt].filter(Boolean).join("\n")),
      included: [...included],
      episodes: slice?.episodeKey,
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
      checkGrant();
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
      // Once the request leaves, even a lost response can mean the model
      // remembers it. Lend only the actual reused handle, until commit makes
      // it safe to resume again. A fresh session (including 404) is not saved yet.
      if (active?.handle === sessionId) {
        updateChatSession(directory, chat, latest => {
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
    world, channel, transport:transport.kind, identity, project:projectId,
    grant:installed?.source,
    transient:view.transient || controls.images?.some(image => !!image.trim()),
  }, submit);
  const sent = turn.result.createdNewSession ? cold : used;

  function commit(append?: (log: PersonaChatSession) => void) {
    checkGrant();
    return updateChatSession(directory, chat, latest => {
      const start = latest.messages.length;
      const changed = turn.commit(latest, () => append?.(latest), sent.episodes);
      for (let i = start; i < latest.messages.length; i++) latest.messages[i].actorTurn = start + 1;
      if (!changed) return false;
      // Retire legacy handles only after a successful, authenticated turn.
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
  return { res, commit, note, included: sent.included };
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
      runtime:{dataRoot,actors:owner.actors},globalCfg:cfg,projectId:DEFAULT_PENGUIN_PROJECT_ID,registered:true,actorRoot:root,
      provider:model.provider,modelId:model.model_id,
    });
    const {event,offers,contact}=observation;
    const actor=assembleActorTurn(role,ctx.projectId,event,Date.now(),{root,log:ctx.chat,offline:!!observation.outgoing});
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
    const {res,commit,included,note}=await runForeground(ctx,{
      world,channel,frame:actor,prompt,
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
