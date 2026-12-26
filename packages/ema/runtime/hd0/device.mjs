import { isDeepStrictEqual as same } from "node:util";
import { exact, key, reject } from "../io.mjs";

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
export function devices(l) {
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
export function project(l,now) {
  if (pocket(l)==="dry") return;
  const s=current(l,now);
  if (s) return view(s.via,s.phase,s.begin,s.until);
}
export function posted(l,t,now) {
  if (now>=t.started && now-t.started<=60)
    l.device_use={via:t.via,begin:t.started*1000,until:Math.floor(now*1000)+26000,phase:"posted",stamp:stamp(l)};
}
export function handle(l,req,seconds) {
  if (!exact(req,["via","phase","token","route","since"]) ||
      !["phone","computer"].includes(req.via) || !key(req.token)) return reject("invalid");
  const {via,phase,token}=req, now=Math.trunc(seconds*1000), s=current(l,now);
  if (!devices(l).includes(via)) return reject("busy");
  let delay=0;
  if (phase==="opening") {
    if (s && s.phase!=="posted") return reject("busy");
    const resume=s?.phase==="posted" && s.via===via && now-s.begin<60000;
    delay=resume?0:via==="phone"?1150:l.habitat.at==="desk"?450:3000;
    l.device_use={via,token,phase,stamp:stamp(l),begin:resume?s.begin:now,ready:now+delay,until:now+33000};
  } else if (!s || s.token!==token || s.via!==via) return reject("stale");
  else if (phase==="active" && s.phase==="opening" && s.ready<=now) {
    if (via==="computer" && l.habitat.at!=="desk") {
      l.habitat.at="desk";
      l.habitat.revision++;
      s.stamp=stamp(l);
    }
    s.phase=phase;
  } else if (phase==="posted" && s.phase==="active") Object.assign(s,{phase,until:now+26000});
  else return reject("stale");
  return {ok:true,device:project(l,now),delay};
}
