// Bind the single Actor to one archive and a child World scene.
import { existsSync, lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { receiptWindow } from "../../src/cognition/continuous-memory.ts";
import { withSnapshot } from "../../src/cognition/history-window.ts";
import { ActorRuntime } from "./service.mjs";
import { body, gesture } from "./continuity.mjs";
import { handle } from "./gate.mjs";
import { reduceFrame } from "../hd0/frame.mjs";
import { digest, reject } from "../io.mjs";
export { readEpisodes } from "./continuity.mjs";

// One import, never a recovery source for a live archive. Old Life committed
// resume.receipts first; only earlier owners and migrated clocks need the file.
function legacyReceipts(s,{persona:actor,space,source,privateDir},now) {
  const scope={actor,space,source}, at=Math.trunc(now*1000);
  let rows=s.worldState?undefined:s.receipts, asOf=at;
  if (rows===undefined) {
    const file=["continuous-life.json","episodes.json"].map(name=>join(privateDir,name)).find(existsSync);
    if (!file) return [];
    const feed=lstatSync(file).isFile() && withSnapshot(file,true,(fd,size)=>
      size<=512*1024 && JSON.parse(readFileSync(fd,"utf8")));
    if (feed?.v!==1 || feed.actor!==actor || feed.space!==space || feed.source!==source ||
        !Number.isSafeInteger(feed.asOf) || feed.asOf<=0 || feed.asOf>at || typeof feed.truncated!=="boolean")
      throw Error("storage");
    rows=feed.events;
    asOf=feed.asOf;
  } else if (s.source!==source) throw Error("invalid_binding");
  if (!Array.isArray(rows) || rows.length>2048) throw Error("storage");
  return receiptWindow(rows.filter(e=>e?.at<=asOf).map(e=>({...scope,...e})),scope,at);
}

function restore(l,s,now) {
  const {privateDir,source}=l.binding;
  if (!s) {
    if (["continuous-life.json","episodes.json","experience.json"].some(name=>existsSync(join(privateDir,name))))
      throw Error("storage");
    return;
  }
  if (s.worldState) {
    if (s.source!==source) throw Error("invalid_binding");
    if (s.legacy===undefined) return;
  } else if (s.edition || s.link || s.activity!=="resting") throw Error("storage");
  const job=s.worldState ? undefined : s.dwelling?.current;
  const limit=s.worldState ? s.legacy : s.turn??l.habitat.revision;
  if (!Number.isSafeInteger(limit) || limit<0) throw Error("storage");
  // A newer physical revision reserves ids, not additional Life receipts.
  const high=Math.max(limit,l.habitat.revision,job?.key??0);
  l.journal.adopt(high,job,legacyReceipts(s,l.binding,now).filter(e=>Number(e.id.slice(5))<=limit));
  if (s.worldState) return;
  const memories=(s.reflections??[]).slice(-3).map((e,i)=>({id:i+1,at:e.at,feeling:e.text}));
  l.retrospect={memories,events:[],seq:memories.length};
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
  const privateGrant=()=>[binding.privateDir,{v:1,actor:persona,source,space}];
  return {
    directory:binding.directory,key:binding.key,source,
    close:()=>l.close(),
    input(ref,stage) { if (live()) l.input(ref,stage); },
    notice(world,valid) { return l.attention.notice(world,l.clock(),()=>live() && valid()); },
    body() {
      try { if (live()) return body(l,l.clock()); }
      catch { /* A missing live view does not invalidate the journal. */ }
    },
    glance(token,phase) {
      if (!live()) return false;
      const now=l.clock();
      if (!gesture(l,token,phase,now)) return false;
      l.emit(now);
      l.arm();
      return true;
    },
    world(request) {
      if (!live() || !["world.view","world.choose","world.device"].includes(request.op)) return reject("unbound");
      return handle(l,{...request,key:binding.key,source},privateGrant);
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
