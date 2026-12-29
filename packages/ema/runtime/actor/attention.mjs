import { attentionDue, retryAttention } from "../../src/cognition/attention.ts";
import { transient } from "../../src/worlds/hd0-view.ts";
import { Perception } from "../../src/cognition/world-attention.ts";
import { FAULTS } from "./journal.mjs";

function* evidence(l,now) {
  yield* l.memory?.links?.(now)??[];
}
function* spent(l,now) {
  for (const ref of l.attended) if (ref.until>now) yield ref.key;
}

export class Attention {
  notices=new Set();
  foreground=new Set();
  perception=new Perception();
  arrival=false;

  input(ref,stage) {
    if (stage==="queued" || stage==="batched") this.foreground.add(ref);
    if (["done","failed","unrouted","changed"].includes(stage)) this.foreground.delete(ref);
  }

  notice(world,valid) {
    const ref={world,live:()=>this.notices.has(ref) && valid()};
    this.notices.add(ref);
    if (this.notices.size>16) this.notices.delete(this.notices.values().next().value);
    return ()=>this.notices.delete(ref);
  }

  record(event) {
    if (event.type==="seen") {
      this.perception.add(event.fact.changes,event.fact.serial);
    } else if (event.type==="view") {
      if (event.reset || event.visitor?.at==="room") this.perception.clear();
      if (!event.visitor && !event.addressed && !event.actions.length) this.arrival=false;
      else if (event.arrived && !event.busy) this.arrival=true;
    } else if (["leave","disconnect","invalidate"].includes(event.type)) {
      this.perception.clear();
      this.arrival=false;
    }
  }

  sample(l,now) {
    const scope={world:"hd0",actor:l.binding?.persona??"offline"};
    return this.perception.sample(now,scope,evidence(l,now),spent(l,now));
  }

  next(l,now,change=this.sample(l,now),scene=l.encounter.observe()) {
    const {visitor,call,busy}=scene??{};
    const foreground=!!l.delivery || this.foreground.size>0;
    const backoff=l.errors>0 || l.fault==="budget_limit";
    const ready=!foreground && l.dwelling.current?.id!=="sleep";
    const nearby=visitor && visitor.at!=="room" && !busy;
    const due=attentionDue({
      now,next:l.next,occupied:!!l.dwelling.current,foreground,backoff,blocked:l.dwelling.current?.id==="sleep",
      slots:l.pulseSlots,change:nearby ? change : undefined,
    });
    // One observation absorbs simultaneous events. A repeated view is not
    // another arrival, and the event itself never buys a second inference.
    if (ready && !(due.trigger==="timer" && due.at<=now)) {
      if (call && (!backoff || l.fault!=="budget_limit" && transient.includes(l.fault)))
        return {at:now,trigger:"call"};
      if (!backoff && this.arrival && scene && !busy) return {at:now,trigger:"visit"};
    }
    return due;
  }

  observe(l,q,now,turn) {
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
      if (!ref.live()) this.notices.delete(ref);
      else {
        turn.notices.push(ref);
        const heard=q.heard??=Object.create(null);
        heard[ref.world]=(heard[ref.world]??0)+1;
      }
    }
  }

  valid(l,turn) {
    return l.live(turn) && (!turn.scene || turn.scene.isCurrent()) && turn.notices.every(ref=>ref.live());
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
      catch { /* The submitted turn will write this same checkpoint on completion. */ }
    }
  }

  status(l) {
    const active=l.turn?.kind==="ambient" && l.turn.scene?.isCurrent();
    const rows=active ? l.turn.q?.nearbyChanges : this.perception.pulse();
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

export async function focus(l,clock) {
  const turn=l.turn, {kind,start:now}=turn;
  const timer=kind==="timer", j=l.journal;
  let status="interrupted", fault;
  try {
    const view=l.observation(turn,clock);
    if (timer) l.persist();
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
    // Silence (including failure) ends just this invitation. A later call
    // belongs to the next observation, even within the same connection.
    const withdrawn=!turn.submitted && status==="expired" && turn.scene && !turn.scene.isCurrent();
    if (!withdrawn) turn.scene?.finish();
    l.turn=null;
    const at=clock();
    if (kind==="ambient" && !turn.submitted && !withdrawn) turn.change?.skip();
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
}
