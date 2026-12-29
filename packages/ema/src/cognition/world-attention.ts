/** Evidence is scoped to one actor and world. Opaque keys never authorize actions. */
type Scope = { actor:string; world:string };
type Target = { target:string; instance?:string };
const spans = { delivery:7200, concern:86400, experience:21600 };
export type AttentionBasis = keyof typeof spans;
export interface AttentionLink {target:string; kind:AttentionBasis; key:string}
export interface AttentionEvidence extends Scope, AttentionLink {
  instance?:string;
  since:number;
  until:number;
}
export interface AttentionSample extends Scope {
  now:number;
  observed:Target[];
  changes:number;
  evidence:AttentionEvidence[];
  spent:string[];
}
export interface AttentionOpportunity {
  kind:"related" | "group" | "none";
  links:AttentionLink[];
}

const id = (v:unknown) => typeof v==="string" && v.length>0 && v.length<=128;
const until = (e:AttentionEvidence) => Math.min(e.until,e.since+spans[e.kind]);
const maxFields = 16;

// Keep the exact matches: looking them up again by key can pull in a different actor's evidence.
function select(s:AttentionSample) {
  const links:AttentionEvidence[]=[];
  if (!s || !id(s.actor) || !id(s.world) || !Number.isFinite(s.now) ||
      !Number.isSafeInteger(s.changes) || s.changes<1 ||
      !Array.isArray(s.observed) || !s.observed.length || s.observed.length>maxFields ||
      !Array.isArray(s.evidence) || !Array.isArray(s.spent)) return {kind:"none" as const,links};
  for (const e of s.evidence.slice(0,32)) {
    if (!e || e.actor!==s.actor || e.world!==s.world || !id(e.target) || !id(e.key) ||
        !Object.hasOwn(spans,e.kind) || !Number.isFinite(e.since) || !Number.isFinite(e.until) ||
        e.since>s.now || s.now>=until(e) || s.spent.includes(e.key) || links.some(v=>v.key===e.key)) continue;
    if (e.kind==="delivery" && !id(e.instance)) continue;
    if (s.observed.some(o=>o?.target===e.target && (e.instance===undefined || o.instance===e.instance))) links.push(e);
  }
  const kind:AttentionOpportunity["kind"]=links.length ? "related" : s.changes>=2 ? "group" : "none";
  return {kind,links};
}

export function evaluateWorldAttention(s:AttentionSample):AttentionOpportunity {
  const {kind,links}=select(s);
  return {kind,links:links.map(({target,kind,key})=>({target,kind,key}))};
}

export interface VisibleChange {
  fixture:string; field:string; before:number; after:number;
  consumable?:boolean;
  delivery?:{instance:string; since:number} | null;
}
type Revision = number | symbol;
type Write = VisibleChange & {at:number; serial:Revision; order:number};

// The view is bounded, but the origin of an open change can predate it.
// Keep cancelled writes until admission: an in-flight turn may have seen the first half.
class Field {
  writes:Write[]=[];
  admitted=0;
  active?:{order:number; at:number; origin:number; peak:number};

  include(w:Write, origin=w.before) {
    const start=this.active ??= {order:w.order,at:w.at,origin,peak:origin};
    start.peak=Math.max(start.peak,w.before);
    if (w.after===start.origin && !(w.consumable && start.peak>w.after)) this.active=undefined;
  }

  replay(from:number, origin?:number) {
    this.active=undefined;
    for (const w of this.writes) if (w.order>=from) this.include(w,origin);
  }
}

export class Perception {
  private readonly facts = new Map<string,Field>();
  private now=0;

  clear() { this.facts.clear(); }

  private expire(now:number) {
    this.now=now;
    for (const [key,field] of this.facts) {
      const {writes,active}=field;
      const rewind=now<writes.at(-1)!.at;
      if (!rewind && now<writes[0].at+45 && (!active || now<active.at+45)) continue;
      // A rewind invalidates outstanding snapshots, including same-second replacements.
      const live=rewind ? Object.assign(new Field(),field) : field;
      live.writes=writes.filter(w=>now>=w.at && now<w.at+45);
      if (!live.writes.length) this.facts.delete(key);
      else {
        if (active && (rewind || now>=active.at+45)) live.replay(active.order);
        if (rewind) this.facts.set(key,live);
      }
    }
  }

  add(delta:VisibleChange, now:number, serial:Revision=Symbol()) {
    this.expire(now);
    if (delta.before===delta.after) return false;
    const key=delta.fixture+":"+delta.field, previous=this.facts.get(key);
    const field=previous && previous.writes.at(-1)?.after===delta.before ? previous : new Field();
    const write={...delta,at:now,serial,order:(field.writes.at(-1)?.order??0)+1};
    field.writes.push(write);
    if (field.writes.length>15) field.writes.shift();
    field.include(write);
    this.facts.delete(key);
    this.facts.set(key,field);
    if (this.facts.size>maxFields) this.facts.delete(this.facts.keys().next().value!);
    return true;
  }

  sample(now:number,scope:Scope,evidence:AttentionEvidence[],spent:string[]) {
    this.expire(now);
    const observed:Target[]=[], refs:AttentionEvidence[]=[], revisions=new Set<Revision>();
    const seen=new Map<Field,Write>();
    let expiresAt=Infinity, last=-Infinity;
    const rows=[...this.facts.values()].filter(f=>f.active).slice(-4).map(f=>{
      const writes=f.writes.filter(w=>w.order>=f.active!.order);
      const {fixture:target,field,before,at}=writes[0], end=writes.at(-1)!;
      seen.set(f,end);
      expiresAt=Math.min(expiresAt,at+45);
      last=Math.max(last,end.at);
      let delivery:VisibleChange["delivery"], peak=before;
      for (const w of writes) {
        revisions.add(w.serial);
        if (w.delivery!==undefined) delivery=w.delivery;
        peak=Math.max(peak,w.after);
      }
      observed.push({target,instance:delivery?.instance});
      if (delivery) refs.push({...scope,target,kind:"delivery",key:delivery.instance,
        instance:delivery.instance,since:delivery.since,until:delivery.since+spans.delivery});
      return {object:target,field,before,after:end.after,peak,count:writes.length};
    });
    const {kind,links}=select({...scope,now,observed,evidence:refs.concat(evidence),changes:revisions.size,spent});
    expiresAt=Math.min(expiresAt,...links.map(until));
    const consume=()=>{
      for (const [key,field] of this.facts) {
        const cut=seen.get(field);
        if (!cut || cut.order<=field.admitted || this.now>=cut.at+45 || this.now<cut.at) continue;
        field.admitted=cut.order;
        field.writes=field.writes.filter(w=>w.order>cut.order);
        if (field.writes.length) field.replay(cut.order+1,cut.after);
        else this.facts.delete(key);
      }
    };
    return {rows,kind,at:kind==="none"?Infinity:last+2,expiresAt,links,consume};
  }
}
