import { Perception } from "../../src/cognition/world-attention.ts";
import { attentionDue, retryAttention } from "../../src/cognition/attention.ts";
import { reject } from "../io.mjs";
import { visibleVisitor } from "./contact.mjs";
import { FAULTS } from "./journal.mjs";

const empty={rows:[],kind:"none",at:Infinity};

export class Attention {
  notices=new Set();
  foreground=new Set();

  input(ref,stage) {
    if (stage==="queued" || stage==="batched") this.foreground.add(ref);
    if (["done","failed","unrouted","changed"].includes(stage)) this.foreground.delete(ref);
  }

  notice(world,now,valid) {
    const ref={world,live:at=>at<now+45 && this.notices.has(ref) && valid()};
    this.notices.add(ref);
    if (this.notices.size>16) this.notices.delete(this.notices.values().next().value);
    return ()=>this.notices.delete(ref);
  }

  changed(l,client,now,changes) {
    const c=l.contact;
    if (!visibleVisitor(l,now) || client!==c.client || now<c.sampled ||
        now-c.sampled>11 || l.dwelling.current?.id==="sleep") return;
    const scene=c.session.witness.scene??=new Perception();
    for (const delta of changes) scene.add(delta,now,l.dwelling.rev);
  }

  sample(l,now) {
    const {scene}=l.contact.session.witness;
    if (!scene || !visibleVisitor(l,now)) return empty;
    const scope={world:"hd0",actor:l.binding?.persona??"offline"};
    const evidence=l.memory?.links?.(now)??[];
    const spent=l.attended.filter(x=>x.until>now).map(x=>x.key);
    return scene.sample(now,scope,evidence,spent);
  }

  next(l,now,change=this.sample(l,now)) {
    const {current}=l.dwelling;
    const {enabled,session}=l.contact;
    return attentionDue({
      now,next:l.next,occupied:!!current,foreground:!!l.delivery || this.foreground.size>0,
      backoff:l.errors>0 || l.fault==="budget_limit" || current?.id==="sleep",
      slots:l.pulseSlots,change:enabled && session.witness.skipped!==change.latest ? change : undefined,
    });
  }

  // A timed choice already sampled these changes. Never reselect between
  // deciding to wake, displaying the facts and admitting their references.
  observe(l,q,now,turn={}) {
    const change=turn.change ?? this.sample(l,now);
    turn.change=change.rows.length ? change : undefined;
    if (turn.change) {
      q.nearbyChanges=change.rows;
      for (const {kind,key} of change.links) {
        const concern=kind==="concern" && l.memory?.concern?.(key,now);
        if (concern) (q.onMind??=Object.create(null))[key]=concern;
      }
    }
    turn.notices=[];
    for (const ref of this.notices) {
      if (!ref.live(now)) this.notices.delete(ref);
      else {
        turn.notices.push(ref);
        const heard=q.heard??=Object.create(null);
        heard[ref.world]=(heard[ref.world]??0)+1;
      }
    }
  }

  valid(l,turn,now) {
    if (l.closed || l.turn!==turn || turn.interrupted || !turn.notices.every(ref=>ref.live(now))) return false;
    const c=l.contact;
    if (turn.change && (now>=turn.change.expiresAt || !visibleVisitor(l,now))) return false;
    if (turn.contact) return c.valid(l,turn,now);
    return !turn.q.contact || turn.session===c.session && now<c.until && c.place===l.habitat.at;
  }

  attended(l,turn,now) {
    if (turn.submitted) return;
    turn.submitted=true;
    const ambient=turn.kind==="ambient";
    if (ambient) l.pulseSlots=[...l.pulseSlots.filter(t=>now-t<3600),Math.ceil(now)];
    const fresh=turn.change?.links.filter(x=>x.kind!=="delivery" && x.until>now)??[];
    if (turn.change) {
      l.attended=l.attended.filter(x=>x.until>now).concat(fresh.map(({key,until})=>({key,until}))).slice(-24);
      turn.change.consume();
    }
    for (const ref of turn.notices) this.notices.delete(ref);
    if (ambient || fresh.length) {
      try { l.persist(); }
      catch { /* Let the accepted task settle. Turn completion writes the same checkpoint. */ }
    }
  }

  status(l,now) {
    const active=l.turn?.kind==="ambient" && l.turn.session===l.contact.session && visibleVisitor(l,now);
    const rows=active ? l.turn.q?.nearbyChanges : this.sample(l,now).rows;
    if (rows?.length) return {phase:active?"thinking":"batch", count:rows.reduce((n,x)=>n+x.count,0),
      objects:[...new Set(rows.map(x=>x.object))]};
  }
}

function defer(l,now,error,renew) {
  const {stage,...retry}=retryAttention(l.errors,{now,error,renew});
  Object.assign(l,retry,{until:false});
  if (stage==="budget") l.notice="今日额度预留不足，明天再想";
  else {
    l.outcome="deferred";
    if (!l.notice || error!=="action") l.notice="暂时无法回应，保留上次位置";
  }
  return stage;
}

export async function focus(l,kind,now,clock,change) {
  if (l.turn || l.closed || l.attention.foreground.size) return reject("busy");
  const timer=kind==="timer", j=l.journal;
  const turn=l.turn={kind,start:now,change,session:l.contact.session,serial:l.dwelling.rev,revision:l.habitat.revision};
  let status="interrupted", fault;
  try {
    const view=l.observation(turn,clock);
    if (kind!=="ambient") l.persist();
    l.emit(now);
    const answer=await l.observe(view)??{};
    if (l.closed && l.active) return;
    if (l.active && !l.active()) throw Error("invalid_binding");
    j.safe(j.context,answer);
    status=await l.finishTurn(turn,answer,clock);
  } catch (error) {
    if (l.closed && l.active) return;
    if (l.binding && ["invalid_binding","disconnected","pricing_missing","model_missing"].includes(error.message)) throw error;
    if (error.message==="expired") status="expired";
    else if (error.renew) status=timer?defer(l,clock(),"budget_limit",error.renew):"budget";
    else {
      fault=FAULTS.includes(error.message)?error.message:"transport";
      status=timer && !turn.scheduled ? defer(l,clock(),fault) : "failed";
    }
  } finally {
    l.turn=null;
    const at=clock();
    // Do not spin on an unadmitted batch. After expiry, re-evaluate the surviving writes.
    if (kind==="ambient" && !turn.submitted && at<turn.change?.expiresAt)
      turn.session.witness.skipped=turn.change.latest;
    if (timer && ["ok","expired","failed"].includes(status)) {
      if (status!=="expired" || turn.submitted) { l.fault=null; l.errors=0; }
      if (!turn.scheduled || l.next<=at) l.schedule(at);
    }
    j.safe(j.finish,l,at,status,fault);
    if (status!=="interrupted") {
      l.persist();
      l.emit(at);
    }
  }
  if (status!=="ok") return reject(status==="expired"||status==="budget"?status:"unconfirmed");
  if (kind==="visit" || kind==="call") return l.contact.reply(l,clock());
}
