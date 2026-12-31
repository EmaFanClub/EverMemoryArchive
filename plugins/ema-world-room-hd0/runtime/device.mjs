import { isDeepStrictEqual as same } from "node:util";
import { openWorldAccess } from "@prism-shadow/EverMemoryArchive/scene";
import { hd0DeviceBusy as busy } from "../src/hd0-actions.ts";
import { exact, key, reject } from "@prism-shadow/EverMemoryArchive/actor";
export { busy };

const devicesInWorld = [
  {id:"phone",kind:"portable",provides:["message"],needs:["touch"],alongside:true},
  {id:"computer",kind:"station",at:"desk",provides:["message"],needs:["screen"]},
];
const focus = {rest:"free",meal:"shared",drink:"shared",music:"shared"};

export const pocket = l => l.dwelling.current?.id==="shower" ? "dry" : "pocket";
function free(l) {
  const job=l.dwelling.current;
  if (pocket(l)==="dry" || job && focus[job.id]!=="shared") return [];
  return !job && l.habitat.hand==null ? ["touch","screen"] : ["touch"];
}
export function inventory(l,actions) {
  return {operation:"message",at:l.habitat.at,revision:l.habitat.revision,free:free(l),media:structuredClone(devicesInWorld),
    activities:Object.entries(focus).filter(([id])=>actions.includes(id)).map(([id,attention])=>({id,attention}))};
}
export function devices(l,medium) {
  if (busy(medium)) return [];
  const resources=free(l);
  return devicesInWorld.filter(d=>d.needs.every(r=>resources.includes(r))).map(d=>d.id);
}

const stamp=l=>[l.habitat.revision,l.habitat.at,l.since,l.dwelling.current?.start];
export const live=(s,now)=>s && s.begin<=now && now<s.until ? s : undefined;
function current(l,now) {
  const s=live(l.device_use,now);
  if (s && same(s.stamp,stamp(l))) return s;
}
export const view=(via,phase,begin,until)=>({world:"qqbot",via,phase,begin,until});
export function project(l,now,held) {
  if (pocket(l)==="dry") return;
  const s=live(held,now)??current(l,now);
  if (s) return view(s.via,s.phase,s.begin,s.until);
}

// Both foreground and self-initiated QQ use one live medium and the same
// physical transitions. The World knows neither a recipient nor a draft.
export function handle(l,req,seconds,revision) {
  const outgoing=revision!=null;
  if (!exact(req,outgoing?["via","phase","token"]:["via","phase","token","route","since"]) ||
      !["phone","computer"].includes(req.via) || !key(req.token)) return reject("invalid");
  const {via,phase,token}=req, now=Math.trunc(seconds*1000), s=current(l,now);
  if (!devices(l,phase==="opening"?s:null).includes(via)) return reject("busy");
  let delay=0;
  if (phase==="opening") {
    const use={via,token,phase,begin:now,until:now+33000};
    const resume=!outgoing && s?.phase==="posted" && s.via===via && now-s.begin<60000;
    if (resume) use.begin=s.begin;
    if (outgoing) {
      if (revision!==l.habitat.revision) return reject("stale");
      const action=l.dwelling.current?.id??"rest";
      const snapshot=inventory(l,[action]);
      const choice=openWorldAccess(snapshot,true,[action]).choose(via,action);
      if (!choice) return reject("busy");
      use.proof={snapshot,choice};
      if (l.activity==="reading") l.pose(seconds,"resting");
    }
    delay=resume?0:via==="phone"?1150:l.habitat.at==="desk"?450:3000;
    l.device_use={...use,stamp:stamp(l),ready:now+delay};
  } else if (!s || s.token!==token || s.via!==via || outgoing!==!!s.proof) return reject("stale");
  else if (phase==="cancelled" && s.phase!=="posted") l.device_use=null;
  else if (phase==="active" && s.phase==="opening" && s.ready<=now) {
    if (via==="computer" && l.habitat.at!=="desk") {
      l.habitat.at="desk";
      l.habitat.revision++;
      s.stamp=stamp(l);
    }
    if (outgoing) s.proof.taken=Math.floor(seconds);
    s.phase=phase;
  } else if (phase==="opened" && outgoing && s.phase==="active" && !s.proof.opened) {
    Object.assign(s.proof,{opened:Math.floor(seconds),openedRevision:l.habitat.revision});
  } else if (phase==="proof" && outgoing && s.proof.opened && s.phase==="active") {
    return {ok:true,proof:{...s.proof,at:l.habitat.at,revision:l.habitat.revision}};
  } else if (phase==="posted" && s.phase==="active") Object.assign(s,{phase,until:now+26000});
  else return reject("stale");
  return {ok:true,device:project(l,now),delay};
}
