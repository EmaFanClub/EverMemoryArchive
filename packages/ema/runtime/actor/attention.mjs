import { Perception } from "../../src/cognition/world-attention.ts";
import { attentionDue, attentionDeadline, retryAttention } from "../../src/cognition/attention.ts";
import { reject } from "../io.mjs";
import { FAULTS } from "./journal.mjs";

const empty={rows:[],kind:"none",at:Infinity};

export class Attention {
  scene=new Perception();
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

  // A busy visitor can be witnessed without offering an action.
  visible(l,now) {
    const c=l.contact;
    const seen=(c.enabled || c.occupied) && c.until>now && c.place===l.habitat.at &&
      (c.cue==="near" || c.cue==="beside") && c.visitor!=null;
    if (!seen || this.witness!==c.witness) {
      this.scene.clear();
      this.witness=c.witness;
      this.skipped=null;
    }
    return seen;
  }

  changed(l,client,now,changes) {
    const c=l.contact;
    if (!this.visible(l,now) || client!==c.client || now<c.sampled ||
        now-c.sampled>11 || l.dwelling.current?.id==="sleep") return;
    for (const delta of changes) this.scene.add(delta,now,l.dwelling.rev);
  }

  sample(l,now) {
    if (!this.visible(l,now)) return empty;
    const scope={world:"hd0",actor:l.binding?.persona??"offline"};
    const evidence=l.memory?.links?.(now)??[];
    const spent=l.attended.filter(x=>x.until>now).map(x=>x.key);
    return this.scene.sample(now,scope,evidence,spent);
  }

  next(l,now,change=this.sample(l,now)) {
    const {current,rev}=l.dwelling;
    const interrupt=l.contact.enabled && rev!==this.skipped && (!l.until || change.kind!=="group");
    return attentionDue({
      now,next:l.next,occupied:!!current,foreground:!!l.delivery || this.foreground.size>0,
      backoff:l.errors>0 || l.fault==="budget_limit" || current?.id==="sleep",
      lastCall:Math.max(l.last_visit,l.last_attention,l.last_call),slots:l.pulseSlots,
      change:interrupt ? change : undefined,
    });
  }

  // A timed choice already sampled these changes. Never reselect between
  // deciding to wake, displaying the facts and admitting their references.
  observe(l,q,now,turn={}) {
    const change=turn.change ?? this.sample(l,now);
    turn.change=change.rows.length ? change : undefined;
    if (turn.change) {
      turn.witness=this.witness;
      q.nearbyChanges=change.rows;
      for (const {target,kind,key} of change.links) {
        for (const row of change.rows)
          if (row.object===target && !row.via?.includes(kind)) (row.via??=[]).push(kind);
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
    if (turn.change && (now>=turn.change.expiresAt || turn.witness!==c.witness || !this.visible(l,now))) return false;
    if (turn.contact) return c.valid(l,turn,now);
    return !turn.q.contact || turn.session===c.session && now<c.until && c.place===l.habitat.at;
  }

  attended(l,turn,now) {
    if (turn.submitted) return;
    turn.submitted=true;
    if (turn.kind==="ambient") l.pulseSlots=[...l.pulseSlots.filter(t=>now-t<3600),Math.ceil(now)];
    if (turn.change) {
      const fresh=turn.change.links.filter(x=>x.kind!=="delivery" && x.until>now);
      l.attended=l.attended.filter(x=>x.until>now).concat(fresh.map(({key,until})=>({key,until}))).slice(-24);
      turn.change.consume();
    }
    for (const ref of turn.notices) this.notices.delete(ref);
  }

  status(l,now) {
    const active=l.turn?.kind==="ambient" && l.turn.session===l.contact.session && this.visible(l,now);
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
    if (timer) l.last_call=Math.floor(now);
    const view=l.observation(turn,clock);
    l.persist();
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
    if (kind==="ambient" && !turn.submitted && turn.session===l.contact.session) l.attention.skipped=turn.serial;
    if (timer && ["ok","expired","failed"].includes(status)) {
      if (status!=="expired" || turn.submitted) { l.fault=null; l.errors=0; }
      if (!turn.scheduled || l.next<=at) l.next=attentionDeadline(at,l.idleUntil(at),l.dwelling.current?.end);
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
