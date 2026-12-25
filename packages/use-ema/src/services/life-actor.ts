import { realpathSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import {
  DEFAULT_PENGUIN_PROJECT_ID, escapeXml, loadEmaGlobalConfig, memoryScope,
  type ActorEvent, type EmaGlobalConfig,
} from "@prism-shadow/EverMemoryArchive";
import { enqueueCompanionTurn } from "./chat-session.js";
import { runForeground } from "./actor-runner.js";
import { assembleActorTurn, resolveActorContext } from "./actor-context.js";

export type LifeAudience = { world: string; channel: string; outgoing: boolean };
type Counts = { cache_write: number; cache_read: number; output: number };
type PrivateView = {
  outside: false;
  actor: { fence:string; identity:string; episodeKey?:string; valid():boolean };
  image?: {type:"image_url.done"; image_url:string};
};
type Choice = ({ outside:true } | PrivateView) & {
  decision: { rules:string; view:string };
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
export function runLifeActor<T>(owner: Owner, decide: (
  run: (turn: Choice) => Promise<Answer>, assemble: typeof assembleActorTurn,
) => Promise<T>) {
  const { role, dataRoot, configPath, model } = owner;
  const id = basename(role), dir = dirname(role);
  const timeout = AbortSignal.timeout(44_000);
  const signal = owner.signal ? AbortSignal.any([owner.signal, timeout]) : timeout;
  return enqueueCompanionTurn(id, async () => {
    const cfg = loadEmaGlobalConfig(configPath);
    checkOwner(owner, cfg, id);
    const ctx = await resolveActorContext(id, dir, {
      runtime:{dataRoot}, globalCfg:cfg, projectId:DEFAULT_PENGUIN_PROJECT_ID, registered:true,
      provider:model.provider, modelId:model.model_id,
    });
    let accepted: (() => void) | undefined;
    const packet = await decide(async turn => {
      const audience = turn.outside ? owner.audience?.() : undefined;
      if (turn.outside && !audience) throw Error("invalid_binding");
      if (!turn.outside && turn.image) {
        // The same observation and grant, but the private camera must not
        // enter Penguin's persistent image scratchpad or a World task.
        if (!owner.see || !turn.actor.valid()) throw Error("invalid_binding");
        return owner.see(turn);
      }
      const header = '<Event type="life" kind="' + turn.event + '" />';
      const view = turn.outside && audience ? {
        world: audience.world, channel: audience.channel, header,
        prompt: [
          '<Target world="'+escapeXml(audience.world)+'" channel="'+escapeXml(audience.channel)+'"/>',
          audience.outgoing ? "对方欢迎你主动来聊天。" : "",
          turn.decision.rules, turn.decision.view,
        ].filter(Boolean).join("\n"),
      } : !turn.outside ? {
        world: "studio", channel: "studio:chat", header, frame:turn.actor,
        prompt: ["仅本次生活观察使用下面的动作格式，不调用工具。",
          turn.decision.rules, turn.decision.view].join("\n"),
      } : undefined;
      if (!view) throw Error("invalid_binding");
      const { res, commit, included } = await runForeground(ctx, view, {
        decisionOnly:true, timeoutMs:44_000, signal:AbortSignal.any([signal,turn.signal]),
        beforeSubmit() {
          const fresh = loadEmaGlobalConfig(configPath);
          checkOwner(owner, fresh, id);
          if (audience) {
            const live = owner.audience?.();
            const scope = (config: EmaGlobalConfig) => memoryScope(audience.world, audience.channel,
              config.activities?.personas?.[id]);
            if (live?.world !== audience.world || live.channel !== audience.channel ||
                live.outgoing !== audience.outgoing || scope(fresh) !== scope(cfg)) throw Error("invalid_binding");
          }
          owner.reserve?.();
        },
      });
      const {promptTokens, cachedTokens, responseTokens} = res.metrics;
      turn.usage({cache_write:promptTokens,cache_read:cachedTokens,output:responseTokens});
      const invalid = !!(res.toolCallsCount || res.blockedToolCalls?.length || res.worldPosts?.length);
      if (!invalid) accepted = commit;
      return {text:res.text, included:turn.outside ? included : undefined, invalid};
    }, (dir,project,event,now,options) => assembleActorTurn(dir,project,event,now,{...options, log:ctx.chat}));
    // A valid decision advances only the cursor. A later device ACK, not
    // this JSON draft, is the source of any spoken message.
    if (!(packet as {error?:unknown})?.error) accepted?.();
    return packet;
  }, dir, signal);
}
