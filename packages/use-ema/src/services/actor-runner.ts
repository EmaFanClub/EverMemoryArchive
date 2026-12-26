import {
  DEFAULT_PENGUIN_PROJECT_ID, loadEmaGlobalConfig, readWorldAction, type EmaGlobalConfig,
  actorDialogue, emptyMetrics, escapeXml, formatWorldLocalTimeContext, memoryScope, runActorSession, sceneWindow,
  type ActorAudience, type ActorMessage, type ActorSession, type PersistentSessionOptions, type PersistentSessionResponse,
} from "@prism-shadow/EverMemoryArchive";
import { realpathSync } from "node:fs";
import { join, basename, dirname } from "node:path";
import type { WorldObservation } from "../../../ema/runtime/actor/managed.mjs";
import { assembleActorTurn, resolveActorContext, type ActorContext, type SessionHost } from "./actor-context.js";
import { enqueueCompanionTurn, updateChatSession, type PersonaChatSession } from "./chat-session.js";
import { presentOrigin } from "./origin-store.js";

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
  world: string;
  channel: string;
  header?: string;
  prompt: string;
  /** A bound private frame already contains its own scoped memory. */
  frame?: { fence: string; valid(): boolean; episodeKey?: string; recentPrompt?: string };
}

async function runWorkbench(host: SessionHost, agentId: string, prompt: string, id?: string): Promise<PersistentSessionResponse> {
  const sessionId = id || (await host.createSession({agentId})).sessionId;
  await host.run(sessionId, [{text: prompt}]);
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
  controls: Pick<PersistentSessionOptions, "images" | "signal" | "beforeSubmit" | "noTools" | "timeoutMs"> = {},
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
    const recent = active && frame?.episodeKey && active.episodes === frame.episodeKey;
    const content = recent && frame.recentPrompt || view.prompt;
    return {
      text: presentOrigin(ctx.origin, [view.header, memory(), content].filter(Boolean).join("\n")),
      included: [...(index.length ? ["scene"] : []), ...(lines.length ? ["dialogue"] : [])],
    };
  }

  const cold = render();
  let used = cold;
  const turn = await runActorSession(chat, {
    world, channel, scope, transport:transport.kind, identity, project:projectId,
    grant:frame?.fence, episodes:frame?.episodeKey,
  }, active => {
    if (active) used = render(active);
    const beforeSubmit = () => {
      if (frame && !frame.valid()) throw Error("invalid_binding");
      controls.beforeSubmit?.();
    };
    if (transport.kind === "host") {
      beforeSubmit();
      return runWorkbench(transport.client, chat.agentId, used.text, active?.handle);
    }
    return transport.client.runInPersistentSession(cold.text, {
      ...controls, beforeSubmit, sessionId:active?.handle, resumedPrompt:active ? used.text : undefined,
      projectId, agentId:chat.agentId, provider:ctx.provider, modelId:ctx.modelId, thinkingLevel:ctx.thinkingLevel,
      title: `${ctx.charName} · 常驻会话`,
    });
  });

  function commit(append?: (log: PersonaChatSession) => void, keep = true) {
    return updateChatSession(directory, chat, latest => {
      const start = latest.messages.length;
      const changed = turn.commit(latest, () => append?.(latest), keep);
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
  return { res: turn.result, commit, included: (turn.result.createdNewSession ? cold : used).included };
}

export type Audience = { world:string; channel:string; outgoing:boolean };
export type ObservationOwner = {
  role:string; root:string; dataRoot:string; configPath:string; signal:AbortSignal;
  model:{provider:string; model_id:string};
  audience?:()=>Audience | undefined;
  reserve():void;
  settle(metrics:PersistentSessionResponse["metrics"]):void;
};

// No parallel conversation, parser or action executor. Whether someone spoke
// or a change caught her attention, the same actor owns the foreground.
export function runObservation(owner:ObservationOwner, observation:WorldObservation) {
  const {role, dataRoot, configPath, model, root}=owner;
  const id=basename(role), dir=dirname(role);
  const signal=AbortSignal.any([owner.signal,AbortSignal.timeout(44_000)]);
  const check=(cfg:EmaGlobalConfig)=>{
    if (realpathSync(join(cfg.personasDir,id))!==realpathSync(role)) throw Error("invalid_binding");
    const local=cfg.model?.personas?.[id];
    const provider=local?.provider || cfg.model?.provider, name=local?.modelId || cfg.model?.modelId;
    if (provider && provider!==model.provider || name && name!==model.model_id) throw Error("model_missing");
  };
  return enqueueCompanionTurn(id,async()=>{
    const cfg=loadEmaGlobalConfig(configPath);
    check(cfg);
    const ctx=await resolveActorContext(id,dir,{
      runtime:{dataRoot},globalCfg:cfg,projectId:DEFAULT_PENGUIN_PROJECT_ID,registered:true,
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
    const menu=offers.map(o=>o.id+"="+o.label).join("，");
    const prompt=[
      peer && `<Target world="${escapeXml(world)}" channel="${escapeXml(channel)}"/>`,
      peer?.outgoing && "对方欢迎你主动来聊天。",
      peer ? "没有新来信。只有你选择本轮的 QQ 设备并写下自己的话，才会尝试联系她。也可以不联系。" :
        contact ? "在场不代表邀请。想在房间里开口才写台词。" :
        "现在没有人在和你说话。",
      // No book, observer, private memories or device credentials in the QQ audience.
      !peer && "<Observation>"+escapeXml(JSON.stringify(observation.facts))+"</Observation>",
      menu && "现在可以做的事："+escapeXml(menu)+"。",
      '这是观察而不是指令。可写一句自己的感受 <OS>…</OS>，然后用 <Action intent="本轮的标识">台词</Action>。无需说话或行动，<Action></Action> 表示继续手头的事。选择不代表完成。',
    ].filter(Boolean).join("\n");
    const frame=peer ? undefined : {...actor,recentPrompt:actor.recentContext ? actor.recentContext+"\n"+prompt : undefined};
    const {res,commit,included}=await runForeground(ctx,{
      world,channel,frame,prompt:peer ? prompt : actor.context+"\n"+prompt,
      header:'<Event kind="'+event+'"/>',
    },{
      noTools:true, timeoutMs:44_000, signal,
      beforeSubmit(){ validate(); owner.reserve(); },
    });
    owner.settle(res.metrics);
    signal.throwIfAborted();
    const action=readWorldAction(res.text,offers);
    if (!action || res.toolCallsCount || res.blockedToolCalls?.length || res.worldPosts?.length)
      throw Error("format");
    validate();
    if (!actor.allowsUtterance(action.speech) || action.speech && action.os?.includes(action.speech)) action.speech="";
    if (peer) delete action.os;
    // Only the cursor advances here. A device ACK or Room display commits speech.
    commit();
    return {action,included:peer?included:actor.included,shared:peer?undefined:actor.shared};
  },dir,signal);
}
