import { basename, dirname, join } from "node:path";
import { isDeepStrictEqual as same } from "node:util";
import { openWorldAccess } from "../../src/cognition/life-continuity.ts";
import { exact, key, owned, read, record, reject } from "./io.mjs";

const devicesInWorld = [
  {id:"phone",kind:"portable",provides:["message"],needs:["touch"],alongside:true},
  {id:"computer",kind:"station",at:"desk",provides:["message"],needs:["screen"]},
];
const focus = {rest:"free",meal:"shared",drink:"shared",music:"shared"};

export const pocket = l => l.dwelling.current?.id==="shower" ? "dry" : "pocket";
export const departure = l => l.departed || l.onceAway || 0;
function free(l) {
  const job=l.dwelling.current;
  if (l.pendingLine || pocket(l)==="dry" || job && focus[job.id]!=="shared") return [];
  return !job && l.habitat.hand==null ? ["touch","screen"] : ["touch"];
}
export function inventory(l,actions) {
  return {operation:"message",at:l.habitat.at,revision:l.habitat.revision,free:free(l),media:structuredClone(devicesInWorld),
    activities:Object.entries(focus).filter(([id])=>actions.includes(id)).map(([id,attention])=>({id,attention}))};
}
export function devices(l) {
  if (l.pause || l.prevent || l.pendingLine) return [];
  const resources=free(l);
  return devicesInWorld.filter(d=>d.needs.every(r=>resources.includes(r))).map(d=>d.id);
}

// Only in RAM. No draft, route or device token enters a saved experience.
export function reserve(l,frame,plan,update,id,now) {
  const scene=frame.access, choice=update.access;
  if (typeof l.channel?.open!=="function" || !record(scene) || !record(choice) ||
      scene.operation!=="message" || !same(scene.media,devicesInWorld) ||
      choice.via!==update.course.last?.via || l.habitat.revision!==scene.revision+1) return;
  const step=openWorldAccess(scene,true,[plan.action]).choose(choice.via,plan.action,plan.to);
  // This is the writer's own in-flight decision, not a second device request.
  const medium=devicesInWorld.find(m=>m.id===step?.via);
  if (!medium || l.prevent || !same(step,choice) || !medium.needs.every(r=>free(l).includes(r))) return;
  const {via}=step;
  const snapshot={...scene,after:plan.to||scene.at};
  const ticket={
    key:id,departure:departure(l),started:Math.floor(now),snapshot,choice:step,revision:l.habitat.revision,
    via,line:update.outsideLine,invitation:update.invitation??null,channel:l.channel,
    trace() {
      return {via,started:this.started,attention:step.attention,travel:step.from!==step.at,
        ...(this.taken!=null&&{taken:this.taken}),...(this.opened!=null&&{opened:this.opened})};
    },
    valid() {
      const job=l.dwelling.current, h=l.habitat;
      const action=job ? job.key===id && job.id : l.activity==="resting" && "rest";
      return this.channel===l.channel && action===step.action && h.revision===this.revision &&
        (h.hand==null || via==="phone" && pocket(l)==="pocket") &&
        h.at===(this.taken==null?snapshot.after:step.at);
    },
    take(at) {
      if (l.habitat.at!==step.at) {
        l.habitat.at=step.at;
        l.habitat.revision++;
        this.revision++;
      }
      this.taken=Math.floor(at);
    },
    proof() {
      return {choice:step,snapshot,taken:this.taken,opened:this.opened,at:l.habitat.at,
        revision:l.habitat.revision,openedRevision:this.openedRevision};
    },
  };
  if (ticket.valid()) return ticket;
}

const stamp=l=>[l.habitat.revision,l.habitat.at,l.since,l.dwelling.current?.start];
export function current(l,now) {
  const s=l.device_use;
  if (s && s.begin<=now && now<s.until && same(s.stamp,stamp(l))) return s;
  l.device_use=null;
}
const view=(via,phase,begin,until)=>({world:"qqbot",via,phase,begin,until});
export function project(l,now) {
  if (pocket(l)==="dry") { l.device_use=null; return; }
  const g=l.glance, t=l.pendingLine;
  if (g && g.begin<=now && now<g.until)
    return view("phone",g.posted?"posted":now<g.begin+2350?"opening":"active",g.begin,g.until);
  if (t && now>=t.started*1000 && now<(t.started+30)*1000)
    return view(t.via,t.opened?"active":"opening",t.started*1000,(t.started+30)*1000);
  const s=current(l,now);
  if (s) return view(s.via,s.phase,s.begin,s.until);
}
export function posted(l,t,now) {
  if (now>=t.started && now-t.started<=60)
    l.device_use={via:t.via,begin:t.started*1000,until:Math.floor(now*1000)+26000,phase:"posted",stamp:stamp(l)};
}
export function permitted([path,binding],request,now) {
  const grant=join(dirname(path),"shared-access.json");
  if (!record(request)||!owned(grant)) return false;
  const g=read(grant);
  return record(g) && Object.keys(binding).every(k=>g[k]===binding[k]) && g.key===basename(dirname(path)) &&
    g.project==="default_project" && key(g.route) && g.route===request.route &&
    Number.isSafeInteger(g.since) && g.since>0 && g.since<=now && request.since===g.since;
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
      const prev=l.habitat.at;
      l.habitat.at="desk";
      l.habitat.revision++;
      s.stamp=stamp(l);
      try { l.persist(); }
      catch (e) { l.habitat.at=prev; l.habitat.revision--; l.device_use=null; throw e; }
    }
    s.phase=phase;
  } else if (phase==="posted" && s.phase==="active") Object.assign(s,{phase,until:now+26000});
  else return reject("stale");
  l.emit(seconds);
  if (!l.publish(seconds)) return reject("unconfirmed");
  return {ok:true,device:project(l,now),delay};
}
