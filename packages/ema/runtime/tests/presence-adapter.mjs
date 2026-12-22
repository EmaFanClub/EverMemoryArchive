// Exercise the real turn adapter and EMA policies in-process. The only
// "stream" is the chosen offline JSON; no SDK client, account or subprocess.
import "./resolve.mjs";
import { decide } from "../../../use-ema/life/turn.mjs";
import * as actions from "../../src/world-actions.ts";
import * as hd0 from "../../src/worlds/hd0-actions.ts";
import { ACTOR, BINDING, INSTALLED } from "../life/identity.mjs";

export function adapter(choose, options = {}) {
  if (INSTALLED) throw Error("offline adapter only");
  return async state => {
    let failed;
    const core = {
      mapThinkingLevel:x => x, usageToTokenCounts:x => x,
      async *streamProjectModel(args,finish) {
        const item = args.messages[0].content_items[0];
        const serialized = item.text.split("\n").findLast(s => s.startsWith("{") && s.endsWith("}") && s.includes('"event":'));
        let plan;
        try { plan = await choose(state, JSON.parse(serialized), args); }
        catch (error) { failed = error; throw error; }
        const text = typeof plan === "string" ? plan : JSON.stringify({...plan, revision:-1});
        yield {content_items:[{type:"text.done",text}]};
        yield {event_type:"stop",finish_reason:"stop"};
        finish({status:"completed",usage:{cache_write:50,cache_read:2,output:10}});
      },
      ...options.core,
    };
    const assembleActorTurn = (_role,_project,event) => ({
      identity:"x".repeat(5000), included:["dialogue"],
      context:'<ActorContext>{"dialogue":[],"scenes":[],"experience":[]}</ActorContext>'+event,
      allowsUtterance:s => !s.includes("offline-private"),
      ...options.actor,
    });
    const result = await (options.decide ?? decide)({state,role:"offline",actorId:ACTOR,sub:BINDING.root,core,
      config:{},model:{},assembleActorTurn,sdk:{...actions,...hd0},checking:!!options.checking});
    if (failed) throw failed;
    // Preserve the wire shape: optional undefined fields are omitted.
    return JSON.parse(JSON.stringify(result));
  };
}
