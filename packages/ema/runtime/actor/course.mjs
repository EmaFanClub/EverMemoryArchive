import { isDeepStrictEqual as same } from "node:util";
import { openWorldAccess, accessReady, outboundOpportunity } from "../../src/cognition/life-continuity.ts";
import { DURATION } from "../hd0/dwelling.mjs";
import { inventory, pocket, live, view } from "../hd0/device.mjs";
import { SCOPE } from "./identity.mjs";
import { record } from "../io.mjs";
import { outsideText } from "./life-frame.mjs";
export { SCOPE };

export const valid = l => l.course?.v===1 && l.course.scope===l.scope ? l.course : {};
export function idea(l,now) {
  const s=valid(l).social;
  return Number.isSafeInteger(s?.born) && s.born<=now && now-s.born<86400 &&
    Number.isSafeInteger(s.id) && s.id>0 ? s.id : null;
}
export function company(l,now) {
  const c=l.contact;
  if (c.client && c.until>now && c.place===l.habitat.at && ["room","near","beside"].includes(c.cue) &&
      now>=c.sampled && now-c.sampled<10) {
    if (c.occupied || l.dwelling.current?.id==="sleep") return "occupied";
    if (!c.enabled) return "unknown";
    if (c.cue==="room") return "present";
    if (c.visitor) return "near";
  }
  const away=l.departed;
  return Number.isSafeInteger(away) && away>0 && !c.client && away<=now && now-away<86400 ? "away" : "unknown";
}
// Only the visible device phase may cross into an HD0 observation. The
// draft, destination, ticket and bedside permission stay with this actor.
const lifted=g=>g.begin+2350;
export function heldDevice(l,now) {
  if (pocket(l)==="dry") return;
  const g=l.glance, t=l.pendingLine;
  if (g && g.begin<=now && now<g.until)
    return view("phone",g.posted?"posted":now<lifted(g)?"opening":"active",g.begin,g.until);
  if (t && now>=t.started*1000 && now<(t.started+30)*1000)
    return view(t.via,t.opened!=null?"active":"opening",t.started*1000,(t.started+30)*1000);
}
const observed=(l,now)=>live(l.view.display.home.device,now);
export const deviceView=(l,now)=>heldDevice(l,now)??observed(l,now);
export function displayDeadline(l) {
  const d=l.projected_device;
  if (!d) return Infinity;
  return (l.glance && d.phase==="opening" ? lifted(l.glance) : d.until)/1000;
}

function route(l,at) {
  const now=Math.trunc(at), lastAttempt=l.lineAttempt;
  const presence=company(l,at);
  return {now,departed:l.departed,lastAttempt,localHour:Math.floor(now/3600+8)%24,
    unique:!!l.channel,
    available:!!l.channel && presence!=="occupied" && !observed(l,at*1000),
    anytime:l.channel?.anytime===true,active:presence!=="away",normal:true};
}
function offer(l,now,held=false) {
  if (l.prevent || l.errors || (!held && l.pendingLine)) return;
  const candidate=route(l,now);
  if (!outboundOpportunity(candidate)) return;
  if (l.channel.ready && l.channel.ready(candidate.now)!==true) return;
  return candidate;
}
export const okToSend = (l,now,held=false) => !!offer(l,now,held);

export function attach(l,q,now,key,normal) {
  if (!key) return;
  const frame={now:Math.floor(now),turn:key,company:company(l,now),prior:valid(l)};
  if (normal) {
    frame.spans=Object.fromEntries(q.allowed.filter(k=>Object.hasOwn(DURATION,k)).map(k=>[k,DURATION[k]]));
    // A route grants a choice for this turn, not a request or a new wake.
    const candidate=offer(l,now);
    if (candidate) {
      frame.opening=true;
      frame.route=candidate;
      frame.access=inventory(l,q.allowed);
    }
  }
  q.courseFrame=frame;
}

export function receipt(l,key,result,now) {
  const last=valid(l).last;
  if (key && key===l.courseTurn && last?.result==="attempt" &&
      ["displayed","uncertain","completed","cancelled","sent"].includes(result)) {
    Object.assign(last,{result,at:Math.floor(now)});
    l.persist();
  }
}

// Only in RAM. No draft, route or device token enters a saved experience.
function reserve(l,frame,plan,update,id,now) {
  const {media,free}=inventory(l,[]);
  const scene=frame.access, choice=update.access;
  if (typeof l.channel?.open!=="function" || !record(scene) || !record(choice) ||
      scene.operation!=="message" || !same(scene.media,media) ||
      choice.via!==update.course.last?.via || l.habitat.revision!==scene.revision+1) return;
  const step=openWorldAccess(scene,true,[plan.action]).choose(choice.via,plan.action,plan.to);
  // This is the writer's own in-flight decision, not a second device request.
  const medium=media.find(m=>m.id===step?.via);
  if (!medium || l.prevent || !same(step,choice) || !medium.needs.every(r=>free.includes(r))) return;
  const {via}=step;
  const snapshot={...scene,after:plan.to||scene.at};
  const ticket={
    key:id,started:Math.floor(now),snapshot,choice:step,revision:l.habitat.revision,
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
    async take(at) {
      if (l.habitat.at!==step.at) {
        const res=await l.command({op:"reach",req:{revision:this.revision,to:step.at}},at);
        if (!res?.ok) throw Error("stale");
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

function propose(l,frame,plan,update,key,now) {
  if (frame.turn!==key || !frame.opening ||
      !okToSend(l,now) || l.pendingLine || plan.publicLine || plan.skill || plan.touch ||
      !outsideText(update.outsideLine)) return false;
  const t=reserve(l,frame,plan,update,key,now);
  if (!t) return false;
  l.pendingLine=t;
  return true;
}

export function finish(l,q,answer,plan,j,now,normal) {
  const frame=q.courseFrame, update=answer.lifeUpdate;
  let x=update?.course, a=update?.audit;
  if (!frame || !record(x) || x.scope!==l.scope || x.v!==1 || !record(a) || JSON.stringify(x).length>2400) return;
  if (a.change==="attempt") {
    const effect=l.contact.effect;
    let confirmed=effect?.id===j.key && (a.channel==="voice" && effect?.remark || a.channel==="motion" && effect?.skill);
    if (a.channel==="outside") {
      confirmed=normal && update.external===true && propose(l,frame,plan,update,j.key,now);
      if (confirmed) a={...a,medium:l.pendingLine.trace()};
    }
    if (confirmed) l.courseTurn=j.key;
    else {
      a={...a,change:"unavailable"};
      x={...x};
      for (const name of ["social","last"]) {
        if (Object.hasOwn(valid(l),name)) x[name]=valid(l)[name];
        else delete x[name];
      }
    }
  }
  l.course=x;
  j.safe(j.course,a,frame.company,q.socialWindow===true);
  l.persist();
  if (normal) return {delay:a.delay,duration:a.duration};
}
function checkpoint(l,t,phase) {
  Object.assign(l.course.last,{phase,opened:t.opened!=null});
  l.persist();
  l.journal.safe(l.journal.access,t.key,t.trace(),l);
}
export function recover(l,now) {
  const last=valid(l).last;
  if (!last?.via || last.result!=="attempt") return;
  const result=last.phase==="submitting"?"uncertain":"cancelled";
  receipt(l,l.courseTurn,result,now);
  l.journal.safe(l.journal.delivery,l.courseTurn,result,Math.floor(now));
}

export function deadline(l) {
  const t=l.pendingLine;
  if (!t) return Infinity;
  if (t.opened!=null) return t.opened+1;
  if (t.taken!=null) return t.taken+1;
  return t.started+(t.choice.at!==l.habitat.at?3:1);
}

// Move, open, submit on different observations. A lost ACK is not authority
// to resend, and a process restart has neither a draft nor a live ticket.
export async function dispatch(l,now) {
  const t=l.pendingLine;
  if (!t) return;
  const last=valid(l).last;
  const live=()=>now>=t.started && now-t.started<30 && !l.closed &&
    t.key===l.courseTurn && last?.via===t.via && last.result==="attempt" && okToSend(l,now,true) && t.valid();
  let result="cancelled";
  if (live()) {
    if (t.taken==null) {
      if (now<deadline(l)) return;
      await t.take(now); checkpoint(l,t,"acquired"); return;
    }
    if (t.opened==null) {
      if (now<deadline(l)) return;
      let ready;
      try { ready=await t.channel.open(); } catch {}
      if (ready===true && live()) {
        t.opened=Math.floor(now); t.openedRevision=l.habitat.revision;
        checkpoint(l,t,"opened"); return;
      }
    } else {
      if (now<deadline(l)) return;
      const proof=t.proof();
      if (accessReady(proof,"message",t.started,Math.trunc(now))) {
        l.pendingLine=null;
        // Only an attempt that could leave this process consumes the rolling limit.
        const previous=l.lineAttempt;
        l.lineAttempt=Math.floor(now);
        checkpoint(l,t,"submitting");
        result="uncertain";
        try {
          const ack=await t.channel(t.line,t.started,t.invitation,proof);
          if (ack===true) result="sent";
          else if (ack==="rejected") { l.lineAttempt=previous; result="cancelled"; }
        } catch {}
      }
    }
  }
  l.pendingLine=null;
  receipt(l,t.key,result,now);
  l.journal.safe(l.journal.delivery,t.key,result,Math.floor(now));
  if (result==="sent") {
    const {via,started,revision}=t;
    await l.command({op:"posted",req:{via,started,revision}},now);
  }
}
