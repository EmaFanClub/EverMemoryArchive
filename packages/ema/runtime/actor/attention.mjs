// The actor hears changes even while busy. Only the chosen foreground sees a
// snapshot. No session, model, motor, or timer lives in a sense adapter.
import { Perception } from "../../src/cognition/world-attention.ts";
import { attentionDue, attentionDeadline, retryAttention } from "../../src/cognition/attention.ts";
import * as association from "./association.mjs";
import { reject } from "../io.mjs";
import { FAULTS } from "./journal.mjs";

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
    const ref={world,live:at=>at<now+45 && this.notices.has(ref) && valid()};
    this.notices.add(ref);
    if (this.notices.size>16) this.notices.delete(this.notices.values().next().value);
    return ()=>this.notices.delete(ref);
  }

  // Witness and action permission have different lifetimes. Never connect
  // facts across a departure, a change of visitor, or loss of visibility.
  visible(l,now) {
    const c=l.contact;
    const seen=(c.enabled || c.occupied) && c.until>now && c.place===l.habitat.at &&
      nearby(c.cue) && c.visitor!=null;
    if (this.witness!==c.witness || !seen) {
      this.scene.clear();
      this.witness=c.witness;
      this.skipped=null;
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
    const change=this.sample(l,now);
    // Free time is permission to interrupt, not a prerequisite to see.
    // A self-chosen reading focus defers a weak cluster, not a related fact.
    const interrupt=l.contact.enabled && l.dwelling.rev!==this.skipped && (!l.until || change.kind!=="group");
    return attentionDue({
      now,next:l.next,blocked:l.prevent,occupied:!!l.dwelling.current,foreground:!!l.delivery || this.foreground.size>0,
      backoff:l.errors>0 || l.fault==="budget_limit" || l.dwelling.current?.id==="sleep",
      lastCall:Math.max(l.last_visit,l.last_attention,l.last_call),slots:l.pulseSlots,
      change:interrupt ? change : undefined,
    });
  }

  observe(l,q,now,turn) {
    const change=this.sample(l,now);
    if (change.rows.length) {
      q.nearbyChanges=change.rows;
      association.annotate(l,q,change.links,now);
      if (turn) {
        turn.change=change;
        turn.witness=this.witness;
      }
    }
    if (turn) turn.notices=[];
    for (const ref of this.notices) {
      if (!ref.live(now)) { this.notices.delete(ref); continue; }
      turn?.notices.push(ref);
      const heard=q.heard??=Object.create(null);
      heard[ref.world]=(heard[ref.world]??0)+1;
    }
  }

  // Check the actual snapshot at admission. A replacement notice with the
  // same count cannot stand in for one that has been revoked.
  valid(l,turn,now) {
    if (l.closed || l.turn!==turn || turn.interrupted) return false;
    if (turn.outgoing) return true;
    const c=l.contact;
    // An occupied visitor can be visible without offering a room action.
    if (turn.contact && !c.valid(l,turn,now)) return false;
    if (!turn.contact && turn.q.contact &&
        (turn.session!==c.session || now>=c.until || c.place!==l.habitat.at)) return false;
    if (turn.change && (now>=turn.change.expiresAt || turn.witness!==c.witness || !this.visible(l,now))) return false;
    return turn.notices.every(ref=>ref.live(now));
  }

  // Only an accepted submission spent this snapshot, not a later answer.
  attended(l,turn,now) {
    if (turn.submitted) return;
    turn.submitted=true;
    if (turn.outgoing) return;
    if (turn.kind==="ambient") {
      l.pulseSlots=[...l.pulseSlots.filter(t=>now-t<3600),Math.ceil(now)];
    }
    if (turn.change) {
      l.attended=[...l.attended.filter(x=>x.until>now),
        ...turn.change.links.filter(x=>x.kind!=="delivery" && x.until>now).map(({key,until})=>({key,until}))].slice(-24);
      turn.change.consume();
    }
    for (const ref of turn.notices) this.notices.delete(ref);
  }

  skip(l,turn) {
    if (turn.session===l.contact.session) this.skipped=turn.serial;
  }

  status(l,now) {
    const active=l.turn?.kind==="ambient" && l.turn.session===l.contact.session && this.visible(l,now);
    const rows=active ? l.turn.q?.nearbyChanges : this.sample(l,now).rows;
    if (rows?.length) return {phase:active?"thinking":"batch", count:rows.reduce((n,x)=>n+x.count,0),
      objects:[...new Set(rows.map(x=>x.object))]};
  }
}

function defer(l,fault,renew,now) {
  const result=retryAttention(l.errors,{now,renew,error:fault,blocked:l.prevent});
  l.fault=result.fault;
  l.errors=result.errors;
  l.next=result.next;
  l.until=false;
  if (result.stage==="budget") l.notice="今日额度预留不足，明天再想";
  else {
    l.outcome="deferred";
    if (l.prevent) l.notice="用量超出预留，已暂停自主请求";
    else if (!l.notice || fault!=="action") l.notice="暂时无法回应，保留上次位置";
  }
  return result.stage;
}

const applied=turn=>turn.receipt && turn.receipt.stage!=="failed";

// Admit one foreground task. Its tools, not a final reply, produce effects.
export async function focus(l,kind,now,clock) {
  if (l.turn || l.closed || l.prevent || l.attention.foreground.size) return reject("busy");
  const timer=kind==="timer", j=l.journal;
  const turn=l.turn={kind,start:now,session:l.contact.session,serial:l.dwelling.rev,revision:l.habitat.revision};
  let status="interrupted", fault;
  try {
    j.safe(j.begin,l,now,timer?null:kind);
    if (!timer && j.key==null) throw Error("storage");
    if (timer) l.last_call=Math.floor(now);
    const view=l.observation(turn,clock);
    l.persist();
    l.emit(now);
    const answer=await l.observe(view)??{};
    if (l.closed && l.active) return;
    if (l.active && !l.active()) throw Error("invalid_binding");
    j.safe(j.context,answer);
    status=await l.finishTurn(turn,answer,clock);
    if (timer) { l.fault=null; l.errors=0; }
  } catch (error) {
    if (l.closed && l.active) return;
    if (l.binding && ["invalid_binding","disconnected","pricing_missing","model_missing"].includes(error.message)) throw error;
    fault=FAULTS.includes(error.message)?error.message:"transport";
    if (error.blocked) { l.prevent=true; l.fault=fault; }
    if (error.message==="expired" || applied(turn)) status="expired";
    else if (timer) status=defer(l,fault,error.renew,clock());
    else status=error.renew?"budget":error.blocked?"blocked":"failed";
  } finally {
    l.turn=null;
    const at=clock();
    if (kind==="ambient" && !turn.submitted) l.attention.skip(l,turn);
    if (timer && (status==="ok" || status==="expired") && (!turn.receipt || l.next<=at))
      l.next=attentionDeadline(at,l.idleUntil(at),l.dwelling.current?.end);
    const recorded=applied(turn)?"ok":status;
    if (recorded!=="interrupted") j.safe(j.finish,l,at,recorded,fault);
    if (status!=="interrupted") {
      l._continuous_at=undefined;
      l.persist();
      l.emit(at);
    }
  }
  if (status!=="ok") return reject(status==="expired"?"expired":status==="budget"||status==="blocked"?"budget":"unconfirmed");
  if (kind==="visit" || kind==="call") return l.contact.reply(l,clock());
}
