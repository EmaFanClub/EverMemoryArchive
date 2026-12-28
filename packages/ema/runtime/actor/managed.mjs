// Bind the single Actor to one archive and a child World scene.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { episodePath, readEpisodeFeed } from "../../src/cognition/continuous-memory.ts";
import { ActorRuntime } from "./service.mjs";
import { handle } from "./gate.mjs";
import { reduceFrame } from "../hd0/frame.mjs";
import { digest, read, reject } from "../io.mjs";


function restore(l,s,now) {
  const {persona:actor,space,privateDir,source}=l.binding;
  const feed=episodePath(privateDir);
  if (!s) {
    if ([feed,join(privateDir,"experience.json"),l.store].some(existsSync)) throw Error("storage");
    return;
  }
  if (Number.isSafeInteger(s.legacy)) l.legacy=s.legacy;
  if (s.worldState) {
    if (s.source!==source) throw Error("invalid_binding");
    return;
  }
  // Import only existing, scoped receipts. Do not replay the previous clock.
  if (s.edition || s.link || s.activity!=="resting") throw Error("storage");
  const prior=readEpisodeFeed(read(feed),{actor,space,source},Math.trunc(now*1000)+999);
  if (existsSync(feed) && !prior) throw Error("storage");
  const old=prior?.events.filter(e=>e.world==="life" && /^life:\d{1,14}$/.test(e.id))??[];
  const job=s.dwelling?.current;
  const high=Math.max(0,s.turn??0,l.habitat.revision,...old.map(e=>Number(e.id.slice(5))));
  if (!Number.isSafeInteger(high)) throw Error("storage");
  l.legacy=high;
  const memories=(s.reflections??[]).slice(-3).map((e,i)=>({id:i+1,at:e.at,feeling:e.text}));
  l.retrospect={memories,events:[],seq:memories.length};
  l.journal.adopt(high,job);
}

export async function startActor(home,binding,observe,active,report,fail,openScene,channel=null,idleUntil) {
  const {persona,project,space,source}=binding;
  if (digest(home)!==source || !active()) throw Error("invalid_binding");
  let l;
  try {
    l=await ActorRuntime.open(home,Date.now()/1000,{
      binding,active,report,observe,idleUntil,restore,openScene,offline:()=>fail("disconnected"),
      scope:digest(JSON.stringify(["personas/"+persona,project,space])),
    });
    if (!active()) throw Error("invalid_binding");
    l.channel=channel;
    l.persist();
    l.emit(l.clock());
  } catch(e) {
    await l?.close();
    if (e?.message==="Child IPC disconnected" || e?.message==="HD0 disconnected") throw Error("disconnected");
    throw Error(["busy","invalid_binding","disconnected"].includes(e?.message)?e.message:"storage");
  }
  l.start(fail);
  const live=()=>!l.closed && active();
  const projection=()=>[join(binding.privateDir,"experience.json"),{v:1,actor:persona,source,space}];
  return {
    directory:binding.directory,key:binding.key,source,
    close:()=>l.close(),
    input(ref,stage) { if (live()) l.input(ref,stage); },
    notice(world,valid) { return l.attention.notice(world,l.clock(),()=>live() && valid()); },
    refresh() { if (live()) { l.emit(l.clock()); l.arm(); } },
    world(request) {
      if (!live() || !["world.view","world.choose","world.device"].includes(request.op)) return reject("unbound");
      return handle(l,{...request,key:binding.key,source},projection);
    },
    room(packet) {
      if (!live() || packet?.op?.startsWith?.("world.")) return reject("unbound");
      return handle(l,packet,null);
    },
    watch(listener) {
      if (!live()) throw Error("disconnected");
      const send=frame=>listener(frame && live() ? reduceFrame(frame,true) : null);
      l.viewer=send;
      l.emit(l.clock());
      l.arm();
      return ()=>{
        if (l.viewer!==send) return;
        l.viewer=null;
        l.contact.clear();
        l.attention.visible(l,l.clock());
        l.arm();
      };
    },
  };
}
