// The actor hears changes even while busy. Only the chosen foreground sees a
// snapshot. No session, model, motor, or timer lives in a sense adapter.
import { Perception } from "../../src/cognition/world-attention.ts";
import { attentionDue, retryAttention } from "../../src/cognition/attention.ts";
import * as association from "./association.mjs";
import { reject } from "../io.mjs";
import { FAULTS, reflection } from "./memory.mjs";
import { hd0Labels } from "../../src/worlds/hd0-actions.ts";
import { company, publicLine } from "./contact.mjs";

const nearby = cue => cue==="near" || cue==="beside";
const empty = {rows:[],links:[],at:Infinity};

export class Attention {
  scene = new Perception();
  notices = new Set();
  foreground = new Set();

  // A normal input already owns an Actor turn. A passive signal, by contrast,
  // carries neither its text nor permission to send or to purchase a turn.
  input(ref,stage) {
    if (stage==="queued" || stage==="batched") this.foreground.add(ref);
    if (["done","failed","unrouted","changed"].includes(stage)) this.foreground.delete(ref);
  }

  notice(world,now,valid) {
    const ref={world,until:now+45,valid};
    this.notices.add(ref);
    if (this.notices.size>16) this.notices.delete(this.notices.values().next().value);
    return ()=>this.notices.delete(ref);
  }

  present(l,now) {
    const c=l.contact;
    return (c.enabled || c.occupied) && c.until>now && c.place===l.habitat.at &&
      (c.cue==="room" || nearby(c.cue) && c.visitor!=null);
  }

  // Witness and action permission have different lifetimes. Never connect
  // facts across a departure, a change of visitor, or loss of visibility.
  visible(l,now) {
    const c=l.contact;
    const seen=this.present(l,now) && nearby(c.cue);
    if (this.session!==c.session || !seen) {
      this.scene.clear();
      this.session=c.session;
      this.skippedAt=null;
    }
    return seen;
  }

  changed(l,client,now,changes) {
    const c=l.contact;
    if (!this.visible(l,now) || client!==c.client ||
        now<c.sampled || now-c.sampled>11 || l.dwelling.current?.id==="sleep") return;
    for (const delta of changes) this.scene.add(delta,now,l.dwelling.rev);
  }

  sample(l,now) {
    return this.visible(l,now) ? association.sample(l,this.scene,now) : empty;
  }

  next(l,now) {
    const change=this.sample(l,now), c=l.contact;
    // Free time is permission to interrupt, not a prerequisite to see.
    // A self-chosen reading focus defers a weak cluster, not a related fact.
    const at=!c.enabled || change.at===this.skippedAt || (l.until && change.kind==="group")
      ? Infinity : change.at;
    return attentionDue({
      now,next:l.next,blocked:l.prevent,occupied:!!l.dwelling.current,foreground:!!l.delivery || this.foreground.size>0,
      backoff:l.errors>0 || l.fault==="budget_limit" || l.dwelling.current?.id==="sleep",
      lastCall:Math.max(l.last_visit,l.last_attention,l.last_call),slots:l.pulseSlots,
      changedAt:at,
    });
  }

  observe(l,q,now,turn) {
    const {rows,links}=this.sample(l,now);
    if (rows.length) {
      q.nearbyChanges=rows;
      association.annotate(l,q,links,now);
    }
    for (const ref of this.notices.values()) {
      if (now>=ref.until || !ref.valid()) { this.notices.delete(ref); continue; }
      const heard=q.heard??=Object.create(null);
      heard[ref.world]=(heard[ref.world]??0)+1;
    }
    if (turn) {
      turn.links=links;
      turn.notices=[...this.notices];
    }
  }

  // A refused budget did not buy an observation. Do not consume its causes.
  attended(l,turn) {
    const {kind,start:now,links,q}=turn;
    if (kind==="ambient") {
      l.pulseSlots=[...l.pulseSlots.filter(t=>now-t<3600),Math.ceil(now)];
    }
    if (!turn.view.outgoing && q.nearbyChanges) {
      l.attended=[...l.attended.filter(x=>x.until>now),
        ...links.filter(x=>x.kind!=="delivery").map(({key,until})=>({key,until}))].slice(-24);
      if (turn.serial===l.dwelling.rev && turn.session===l.contact.session) this.scene.clear();
    }
    if (!turn.view.outgoing) for (const ref of turn.notices) this.notices.delete(ref);
  }

  skip(l) {
    this.skippedAt=this.sample(l,l.clock()).at;
  }

  status(l,now) {
    if (!this.visible(l,now)) return;
    const active=l.turn?.kind==="ambient" && l.turn.session===this.session;
    const rows=active ? l.turn.q?.nearbyChanges : this.sample(l,now).rows;
    if (rows?.length) return {phase:active?"thinking":"batch", count:rows.reduce((n,x)=>n+x.count,0),
      objects:[...new Set(rows.map(x=>x.object))]};
  }
}

// Retain the concrete operations inside this turn. The session sees a label
// and an opaque id; selecting it can never supply a different target.
function observation(l,turn,now) {
  const {q,kind}=turn, normal=kind==="timer";
  const presence=company(l,now);
  // A scene change merged into this opportunity already has a local audience.
  const mail=normal && !q.nearbyChanges && l.journal.key ? l.channel?.offers(l,now,presence)??[] : [];
  const outgoing=mail.length>0;
  const options=q.offers.filter(o=>q.allowed.includes(o.action));
  const inRoom=!outgoing && q.contact && (!normal || presence!=="occupied");
  if (inRoom) options.push(...l.contact.options(q));
  options.push(...mail);
  turn.options=options;
  const offers=options.map(({id,label,action,index})=>({
    id,label:outgoing && index!=null ? hd0Labels[action] : label,
  }));
  if (outgoing) return {event:q.event,offers,outgoing};
  if (normal) turn.recalled=association.recall(l,q,now);
  const {habitat,book,current,time,position,home,lines,items,desk,notice,atEndOfSpread,
    previous,heard,nearbyChanges,recentNearby,visitor,roomActivity,onMind,review}=q;
  const facts={time,current,home,habitat,book,position,atEndOfSpread,desk,notice,
    lines:lines?.slice(0,24).map(x=>x.slice(0,120)),items,previous,heard,nearbyChanges,
    recentNearby,visitor,roomActivity,onMind:Object.values(onMind),memories:q.memories,
    review:review && {events:review.events.map(({id,...fact})=>fact),
      previous:review.previous && {feeling:review.previous.feeling,ago:review.previous.ago}},
    company:presence,sky:l.contact.sky??undefined};
  return {event:q.event,contact:inRoom?q.contact:undefined,offers,facts};
}

// A scene command runs here, while Penguin is still in the same task. Only
// the current World snapshot resolves an id to an object and its revision.
// Room captions and QQ openings are queued until the turn is committed.
async function act(l,turn,clock,id,...args) {
  const {q,view,revision,serial}=turn;
  if (l.closed || l.turn!==turn || turn.interrupted || (l.active && !l.active()))
    return {stage:"rejected",reason:"expired"};
  if (!id) return {offers:turn.pending ? [] : view.offers,last:turn.receipt};
  const choice=turn.options.find(o=>o.id===id);
  if (revision!==l.habitat.revision || serial!==l.dwelling.rev) return {stage:"rejected",reason:"expired"};
  if (turn.pending || !choice)
    return {stage:"rejected",reason:"unavailable"};
  const step={action:"attention",...choice,revision};
  if (choice.via) {
    const [text]=args;
    if (args.length!==1 || !text || reflection.copies(text,[q.onMind,q.lines,q.items,q.book,q.review,q.previous,q.memories]))
      return {stage:"rejected",reason:"message"};
    step.text=text;
  } else if (args.length) return {stage:"rejected",reason:"arguments"};
  if (choice.via || turn.kind!=="timer" || !choice.action) {
    turn.pending=step;
    return {id,stage:"queued"};
  }
  if (turn.receipt) {
    // A fresh physical frame has its own receipt, not a second model turn.
    const j=l.journal, now=clock();
    turn.remember?.(undefined,now);
    j.safe(j.finish,l,now,turn.receipt.stage==="failed"?"failed":"ok");
    turn.remember=turn.receipt=undefined;
    j.safe(j.begin,l,now);
    turn.current=l.question(now);
    j.safe(j.offered,l,turn.current);
  }
  const stage=await l.performWorld(step,clock);
  turn.receipt={id,stage};
  turn.serial=l.dwelling.rev;
  turn.revision=l.habitat.revision;
  turn.options=view.outgoing || view.contact ? [] : l.view.question.offers;
  view.offers=turn.options.map(({id,label})=>({id,label}));
  l.emit(clock());
  return turn.receipt;
}

// Change frames, a foreground invitation, and an autonomous deadline all
// enter one session. A visible change never calls the model directly.
export async function focus(actor,kind,now,clock) {
  if (actor.turn || actor.closed || actor.prevent || actor.attention.foreground.size) return reject("busy");
  const normal=kind==="timer", direct=kind==="visit" || kind==="call";
  const j=actor.journal, c=actor.contact, prior=actor.fault;
  const turn=actor.turn={kind,start:now,session:c.session,serial:actor.dwelling.rev,revision:actor.habitat.revision};
  let status="interrupted", failure="transport", renew;
  j.safe(j.begin,actor,now,normal?null:kind);
  try {
    if (!normal && j.key==null) { status="failed"; return reject("unconfirmed"); }
    if (kind==="visit") actor.last_visit=Math.trunc(now);
    if (kind==="call") actor.last_attention=Math.trunc(now);
    if (normal) {
      actor.last_call=Math.floor(now);
      actor.pause="在想下一件事";
    }
    const q=turn.q=actor.question(now,turn);
    if (normal) {
      reflection.offer(actor,q,now);
    } else c.offer(actor,turn,now);
    actor.persist();
    actor.emit(now);
    const view=turn.view=observation(actor,turn,now);
    // A channel-scoped turn didn't see private observations or recalls.
    const {at,hand}=q.habitat;
    j.safe(j.offered,actor,view.outgoing?{habitat:{at,hand},allowed:q.allowed}:q);
    let answer;
    try { answer=await actor.observe({...view,act:act.bind(null,actor,turn,clock)}); }
    finally { if (!answer?.renew) actor.attention.attended(actor,turn); }
    if (actor.closed && actor.active) return;
    if (actor.active && !actor.active()) throw Error("invalid_binding");
    j.safe(j.context,answer);
    const cause=answer?.cause??answer?.error;
    failure=FAULTS.includes(cause)?cause:"usage";
    if (answer?.error && answer.renew) {
      status="budget";
      renew=answer.renew;
      return reject("budget");
    }
    if (answer?.error) throw Error(failure);
    failure="action";
    if (turn.receipt?.stage==="failed") throw Error("action");
    const {speech,note}=answer??{};
    if (turn.pending?.via && answer?.postAttempted) turn.pending=null;
    const step=turn.pending??{action:"attention",revision:turn.revision};
    if (view.contact) {
      step.focus??="stay";
      const line=publicLine(q,{...step,publicLine:speech,os:note});
      if (line) step.publicLine=line;
    }
    const seen=turn.current??q;
    if (!view.outgoing && note && !reflection.copies(note,[seen.lines,seen.items,seen.onMind,seen.review,seen.previous,speech||null])) step.os=note;
    if (normal) {
      status=await actor.apply(step,clock);
      actor.fault=null;
      actor.errors=0;
    } else {
      const done=clock();
      status=await c.accept(actor,turn,step,done);
      if (direct) return status==="ok" ? c.reply(actor,done) : reject(status==="expired"?"expired":"unconfirmed");
    }
  } catch (err) {
    if (actor.closed && actor.active) return;
    if (FAULTS.includes(err.message)) failure=err.message;
    if (actor.binding && ["invalid_binding","disconnected","budget_limit","pricing_missing","model_missing"].includes(err.message)) throw err;
    status=err.blocked?"blocked":"failed";
    return reject(err.blocked?"budget":"unconfirmed");
  } finally {
    const at=clock();
    // A lost final answer cannot roll back an acknowledged World effect or
    // schedule it again. The journal records the physical operation separately.
    const applied=turn.receipt && turn.receipt.stage!=="failed";
    if (applied && status==="failed") {
      actor.notice="动作已有回执，未收到本轮最后的回答";
      status="expired";
    }
    if (status!=="interrupted") {
      if (status==="blocked") actor.prevent=true;
      if (normal) {
        actor.pause="";
        if (status!=="ok" && status!=="expired") {
          const result=retryAttention(actor.errors,{now:at,renew,error:failure,blocked:actor.prevent});
          status=result.stage;
          actor.fault=result.fault;
          actor.errors=result.errors;
          actor.next=result.next;
          actor.until=false;
          if (status==="budget") actor.notice="今日额度预留不足，明天再想";
          else {
            actor.outcome="deferred";
            if (actor.prevent) actor.notice="用量超出预留，已暂停自主请求";
            else if (!actor.notice || failure!=="action") actor.notice="暂时无法回应，保留上次位置";
          }
        }
      } else {
        if (status==="failed" || status==="blocked") actor.fault=failure;
        // No retry loop for an unaffordable or unrecordable glance.
        if (kind==="ambient" && (!turn.q || status==="budget")) actor.attention.skip(actor);
      }
      j.safe(j.finish,actor,at,applied?"ok":status);
      if (!normal && !actor.prevent) actor.fault=prior;
      actor._continuous_at=undefined;
      actor.turn=null;
      actor.persist();
      actor.emit(at);
    } else {
      if (applied) j.safe(j.finish,actor,at,"ok");
      actor.turn=null;
    }
  }
}
