// One owner for the archive, clock and contact channel, even without a scene.
import { actorDigest } from "../../cognition/actor-session.js";
import { ActorLoop } from "./service.mjs";

export async function startActor(home,binding,observe,active,report,fail,residence,channel=null,idleUntil,memory) {
  const {persona,project,space,source}=binding;
  if (actorDigest(home)!==source || !active()) throw Error("invalid_binding");
  const code=residence?.code;
  let l;
  try {
    l=await ActorLoop.open.call(code?.Runtime ?? ActorLoop,home,Date.now()/1000,{
      binding,active,report,observe,idleUntil,memory,offline:()=>fail("disconnected"),
      residence:residence?.id ?? null,openScene:residence?.openScene,restore:code?.restore,
      scope:actorDigest(JSON.stringify(["personas/"+persona,project,space])),
    });
    if (!active()) throw Error("invalid_binding");
    l.channel=channel;
    l.persist();
    l.emit(l.clock());
    const port=code?.port?.(l) ?? {};
    Object.assign(port,{
      directory:binding.directory,key:binding.key,source,
      close:()=>l.close(),
      input(ref,stage) { if (l.live()) l.input(ref,stage); },
      notice(world,valid) { return l.hear(world,()=>l.live() && valid()); },
    });
    l.start(fail);
    return port;
  } catch(e) {
    await l?.close();
    if (typeof e?.message==="string" && e.message.endsWith(" disconnected")) throw Error("disconnected");
    throw Error(["busy","invalid_binding","disconnected"].includes(e?.message)?e.message:"storage");
  }
}
