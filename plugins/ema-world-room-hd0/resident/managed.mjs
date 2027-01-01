// Bind an HD0 resident to one archive and its child scene.
import { existsSync, lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { receiptWindow } from "@prism-shadow/ema-memory";
import { withSnapshot } from "@prism-shadow/ema-core/snapshot.js";
import { reject } from "./io.ts";
import { ResidentRuntime } from "./service.mjs";
import { body, gesture, readEpisodes } from "./continuity.mjs";
import { handle, privateOp } from "./gate.mjs";
import { reply, shows } from "./reply.ts";
import { openResidentRoom } from "./resident-room.ts";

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

function port(l) {
  const {binding}=l, {persona,source,space}=binding;
  const privateGrant=()=>[binding.privateDir,{v:1,actor:persona,source,space}];
  function glance(token,phase) {
    if (!l.live()) return false;
    const now=l.clock();
    if (!gesture(l,token,phase,now)) return false;
    l.emit(now);
    return true;
  }
  const room={
    reply(...args) { return reply(this,binding,glance,...args); },
    shows(...args) { return shows(this,binding,...args); },
    body() {
      try { if (l.live()) return body(l,l.clock()); }
      catch { /* A missing live view does not invalidate the journal. */ }
    },
    world(request) {
      if (!l.live() || !privateOp(request?.op)) return reject("unbound");
      return handle(l,{...request,key:binding.key,source},privateGrant);
    },
    open:peer=>l.open(peer),
    watch(listener,monitor=true) {
      return l.watch(frame=>listener(l.live() ? frame : null),monitor);
    },
  };
  if (binding.resident) room.openResidentRoom=()=>openResidentRoom(l.home,room);
  return room;
}

export const residence=Object.freeze({ Runtime:ResidentRuntime, restore, port, readEpisodes });
