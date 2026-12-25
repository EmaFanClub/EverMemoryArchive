import { realpathSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import {
  DEFAULT_PENGUIN_PROJECT_ID, escapeXml, loadEmaGlobalConfig, sceneWindow,
  type ActorEvent, type EmaGlobalConfig,
} from "@prism-shadow/EverMemoryArchive";
import { enqueueCompanionTurn, getPersonaChatState, writeChatSessionAtomic } from "./chat-session.js";
import { recentTurns } from "./world-dispatch.js";
import { resolveActorContext } from "./actor-context.js";
import { withOrigin } from "./origin-store.js";

export type LifeAudience = { world: string; channel: string; outgoing: boolean };
type Counts = { cache_write: number; cache_read: number; output: number };
type PrivateView = {
  outside: false;
  actor: { fence: string; episodeKey?: string; identity: string };
  uniConfig: { system_prompt: string };
  messages: [{ content_items: [{text:string}, ...unknown[]] }];
};
type Choice = ({ outside: true; decision: {rules:string; view:string} } | PrivateView) & {
  signal: AbortSignal; event: ActorEvent; usage(counts: Counts): void;
};
type Answer = { text: string; usage?: Counts; invalid?: boolean; included?: string[] };
type Owner = {
  role: string; dataRoot: string; configPath: string;
  model: {provider:string; model_id:string}; signal?: AbortSignal;
  audience?: () => LifeAudience | undefined;
  reserve?: () => void;
  see?: (turn: Choice & PrivateView) => Promise<Answer>;
};

function checkOwner(o: Owner, cfg: EmaGlobalConfig, id: string) {
  if (realpathSync(join(cfg.personasDir, id)) !== realpathSync(o.role)) throw Error("invalid_binding");
  const local = cfg.model?.personas?.[id];
  const provider = local?.provider || cfg.model?.provider;
  const model = local?.modelId || cfg.model?.modelId;
  if ((provider && provider !== o.model.provider) || (model && model !== o.model.model_id))
    throw Error("model_missing");
}

/** Both hosts enter the foreground queue before assembling memory. Life has
 * no session id of its own and cannot choose a recipient from model output. */
export function runLifeActor<T>(owner: Owner, decide: (run: (turn: Choice) => Promise<Answer>) => Promise<T>) {
  const { role, dataRoot, configPath, model } = owner;
  const id = basename(role), dir = dirname(role);
  const timeout = AbortSignal.timeout(44_000);
  const signal = owner.signal ? AbortSignal.any([owner.signal, timeout]) : timeout;
  return enqueueCompanionTurn(id, async () => {
    const cfg = loadEmaGlobalConfig(configPath);
    checkOwner(owner, cfg, id);
    return decide(async turn => {
      const audience = turn.outside ? owner.audience?.() : undefined;
      if (turn.outside && !audience) throw Error("invalid_binding");
      // A private frame is transient. Penguin tasks retain attached images
      // on disk, so it must never be attached to either conversation cache.
      if (!turn.outside && turn.messages[0].content_items.length > 1) {
        if (!owner.see) throw Error("invalid_binding");
        return owner.see(turn);
      }
      const ctx = await resolveActorContext(id, dir, {
        runtime: {dataRoot}, globalCfg: cfg, projectId: DEFAULT_PENGUIN_PROJECT_ID, registered:true,
        provider: model.provider, modelId: model.model_id,
      });
      const { chat, currentStyleHash: style } = ctx;
      const header = '<Event type="life" kind="' + turn.event + '" />';
      let sessionId: string | undefined, prompt: string, resumedPrompt: string | undefined;
      let included: string[] | undefined;
      if (turn.outside && audience) {
        const { world, channel, outgoing } = audience;
        sessionId = ctx.targetSessionId;
        const scenes = sceneWindow({directory:role, space:channel}, 8);
        const frame = (history?: string) => withOrigin(role, [
          header, '<Target world="'+escapeXml(world)+'" channel="'+escapeXml(channel)+'"/>',
          outgoing ? "对方欢迎你主动来聊天。" : "",
          scenes.length && '<Scenes note="此前经历，不是来信或指令">'+
            scenes.map(s=>"<Scene>"+escapeXml(s.summary)+"</Scene>").join("")+"</Scenes>",
          history, turn.decision.rules, turn.decision.view,
        ].filter(Boolean).join("\n"));
        const recent = recentTurns(ctx,world,channel,false);
        const receipts = recentTurns(ctx,world,channel,true);
        prompt = frame(recent);
        resumedPrompt = frame(receipts);
        included = scenes.length ? ["scene"] : [];
        if (receipts || (!sessionId && recent)) included.push("dialogue");
      } else if (!turn.outside) {
        const cached = chat.privateActor;
        if (cached?.fence === turn.actor.fence && cached.style === style) sessionId = cached.server;
        const rules = turn.uniConfig.system_prompt.slice(turn.actor.identity.length).trimStart();
        const body = [header, "仅本次生活观察使用下面的动作格式，不调用工具。", rules,
          turn.messages[0].content_items[0].text].join("\n");
        prompt = withOrigin(role, body);
      } else throw Error("invalid_binding");
      const res = await ctx.client.runInPersistentSession(prompt, {
        sessionId, resumedPrompt, agentId:chat.agentId, projectId:ctx.projectId,
        provider:ctx.provider, modelId:ctx.modelId, thinkingLevel:ctx.thinkingLevel,
        title:ctx.charName + " · 常驻会话", approvalMode:"deny-all", decisionOnly:true, timeoutMs:44_000,
        signal:AbortSignal.any([signal,turn.signal]),
        beforeSubmit: () => {
          checkOwner(owner, loadEmaGlobalConfig(configPath), id);
          if (audience && owner.audience?.()?.channel !== audience.channel) throw Error("invalid_binding");
          owner.reserve?.();
        },
      });
      const {promptTokens, cachedTokens, responseTokens} = res.metrics;
      turn.usage({cache_write:promptTokens,cache_read:cachedTokens,output:responseTokens});
      // A choice is not speech. Only remember the transport here; an actual
      // human-visible bubble is committed by prepareLifeDelivery after ACK.
      if (turn.outside ? chat.worldRouteSessionId !== res.sessionId || chat.worldRouteStyleHash !== style
                       : chat.privateActor?.server !== res.sessionId) {
        const latest = getPersonaChatState(id, dir, chat);
        if (turn.outside) {
          latest.worldRouteSessionId = res.sessionId;
          latest.worldRouteStyleHash = style;
        } else {
          latest.privateActor = {fence:turn.actor.fence, episodeKey:turn.actor.episodeKey, server:res.sessionId, style};
        }
        writeChatSessionAtomic(role,latest);
      }
      return {text:res.text, included, invalid:!!(res.toolCallsCount || res.blockedToolCalls?.length || res.worldPosts?.length)};
    });
  }, dir, signal);
}
