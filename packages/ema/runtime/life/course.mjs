import { accessReady, outboundOpportunity } from "../../src/cognition/life-continuity.ts";
import { DURATION } from "./dwelling.mjs";
import { departure, current, inventory, reserve, posted } from "./device.mjs";
import { SCOPE } from "./identity.mjs";
import { record } from "./io.mjs";
import { day } from "./energy.mjs";
export { SCOPE };

export const valid = l => l.course?.v===1 && l.course.scope===SCOPE ? l.course : {};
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
  const away=departure(l);
  return Number.isSafeInteger(away) && away>0 && !c.client && away<=now && now-away<86400 ? "away" : "unknown";
}
function route(l,at,held=false) {
  const now=Math.trunc(at), lastAttempt=held ? 0 : l.lineAttempt;
  const presence=company(l,at);
  return {now,departed:departure(l),lastAttempt,localHour:Math.floor(now/3600+8)%24,
    dayUsed:!!lastAttempt && day(now)===day(lastAttempt),unique:!!l.channel,
    available:!!l.channel && presence!=="occupied" && !current(l,at*1000),
    anytime:l.channel?.anytime===true,active:presence!=="away",normal:true};
}
function offer(l,now,held=false) {
  if (l.prevent || l.errors) return;
  const candidate=route(l,now,held);
  if (!outboundOpportunity(candidate)) return;
  if (!held && l.channel.ready && l.channel.ready(candidate.now)!==true) return;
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

function propose(l,frame,plan,update,key,now) {
  if (frame.turn!==key || !frame.opening || frame.route?.departed!==departure(l) ||
      !okToSend(l,now) || l.pendingLine || plan.publicLine || plan.skill || plan.touch ||
      typeof update.outsideLine!=="string" || !/^[^\p{N}@#<>{}\[\]/\\:：\p{C}\p{Zl}\p{Zp}]{2,56}$/u.test(update.outsideLine)) return false;
  const t=reserve(l,frame,plan,update,key,now);
  if (!t) return false;
  l.pendingLine=t;
  l.lineAttempt=t.started;
  return true;
}

export function finish(l,q,answer,plan,j,now,normal) {
  const frame=q.courseFrame, update=answer.lifeUpdate;
  let x=update?.course, a=update?.audit;
  if (!frame || !record(x) || x.scope!==SCOPE || x.v!==1 || !record(a) || JSON.stringify(x).length>2400) return;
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

// Move, open, submit on different observations. A lost ACK is not authority
// to resend, and a process restart has neither a draft nor a live ticket.
export async function dispatch(l,now) {
  const t=l.pendingLine;
  if (!t) return;
  const age=now-t.started, last=valid(l).last;
  const live=()=>age>=0 && age<30 && departure(l)===t.departure && l.lineAttempt===t.started &&
    t.key===l.courseTurn && last?.via===t.via && last.result==="attempt" && okToSend(l,now,true) && t.valid();
  let result="cancelled";
  if (live()) {
    if (t.taken==null) {
      if (age<(t.choice.at!==l.habitat.at?3:1)) return;
      t.take(now); checkpoint(l,t,"acquired"); return;
    }
    if (t.opened==null) {
      if (now<t.taken+1) return;
      let ready;
      try { ready=await t.channel.open(); } catch {}
      if (ready===true && live()) {
        t.opened=Math.floor(now); t.openedRevision=l.habitat.revision;
        checkpoint(l,t,"opened"); return;
      }
    } else {
      if (age<8 || now<t.opened+1) return;
      const proof=t.proof();
      if (accessReady(proof,"message",t.started,Math.trunc(now))) {
        l.pendingLine=null;
        checkpoint(l,t,"submitting");
        result="uncertain";
        try {
          if (await t.channel(t.line,t.started,t.invitation,proof)===true) result="sent";
        } catch {}
      }
    }
  }
  l.pendingLine=null;
  if (result==="sent") posted(l,t,now);
  l.onceAway=0;
  receipt(l,t.key,result,now);
  l.journal.safe(l.journal.delivery,t.key,result,Math.floor(now));
}
