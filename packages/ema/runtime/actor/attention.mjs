// The actor hears changes even while busy. Only the chosen foreground sees a
// snapshot. No session, model, motor, or timer lives in a sense adapter.
import { Perception } from "../../src/cognition/world-attention.ts";
import { attentionDue } from "../../src/cognition/attention.ts";
import * as association from "./association.mjs";
import * as course from "./course.mjs";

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
    const idea=course.idea(l,now);
    const social=idea && idea!==l.offeredIdea && c.enabled && c.freeSince!=null && this.present(l,now);
    const socialAt=social ? Math.max(c.freeSince+6,Number.isFinite(at)?at:0) : Infinity;
    const result=attentionDue({
      now,next:l.next,blocked:l.prevent,occupied:!!l.dwelling.current,foreground:this.foreground.size>0,
      backoff:l.errors>0 || l.fault==="budget_limit" || l.dwelling.current?.id==="sleep",
      lastCall:Math.max(l.last_visit,l.last_attention,l.last_call),slots:l.pulseSlots,
      changedAt:at,socialAt,
    });
    return {...result,idea:socialAt<=now?idea:null};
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
    if (!turn) return;
    const {kind,idea}=turn;
    if (kind==="ambient") {
      l.pulseSlots=[...l.pulseSlots.filter(t=>now-t<3600),Math.ceil(now)];
      if (idea) l.offeredIdea=idea;
    }
    if (q.nearbyChanges) {
      l.attended=[...l.attended.filter(x=>x.until>now),
        ...links.filter(x=>x.kind!=="delivery").map(({key,until})=>({key,until}))].slice(-24);
      this.scene.clear();
    }
    this.notices.clear();
  }

  skip(l,idea) {
    this.skippedAt=this.sample(l,l.clock()).at;
    if (idea) l.offeredIdea=idea;
  }

  status(l,now) {
    if (!this.visible(l,now)) return;
    const active=l.turn?.kind==="ambient" && l.turn.session===this.session;
    const rows=active ? l.turn.q?.nearbyChanges : this.sample(l,now).rows;
    if (rows?.length) return {phase:active?"thinking":"batch", count:rows.reduce((n,x)=>n+x.count,0),
      objects:[...new Set(rows.map(x=>x.object))]};
  }
}
