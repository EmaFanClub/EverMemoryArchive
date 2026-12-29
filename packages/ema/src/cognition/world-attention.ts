/** Choose whether a *visible fact* merits an opportunity, never the actor's response.
 * Scoped opaque identities and references only; no text, scene names or model calls.
 * The caller owns receipts, witness checks, revocation, budgets and scheduling.
 * Times in this API are Unix seconds. Never take evidence from a viewer packet.
 */
export type AttentionBasis = "delivery" | "concern" | "experience";
export interface AttentionEvidence {
  kind: AttentionBasis;
  actor: string;
  world: string;
  target: string;
  key: string;
  since: number;
  until: number;
  /** Exact one-use handoff, not the type of object. */
  instance?: string;
}
export interface AttentionSample {
  actor: string;
  world: string;
  now: number;
  observed: { target: string; instance?: string }[];
  /** Number of distinct, committed, non-reverted writes. */
  changes: number;
  evidence: AttentionEvidence[];
  spent: string[];
}
export interface AttentionLink {target: string; kind: AttentionBasis; key: string}
export interface AttentionOpportunity {
  kind: "related" | "group" | "none";
  links: AttentionLink[];
}

const id = (v:unknown):v is string => typeof v==="string" && v.length>0 && v.length<=128;
const spans = {delivery:7200, concern:86400, experience:21600} as const;
const maxFields = 16;

export function evaluateWorldAttention(s: AttentionSample): AttentionOpportunity {
  const none:AttentionOpportunity = {kind:"none",links:[]};
  if (!s || !id(s.actor) || !id(s.world) || !Number.isFinite(s.now) ||
      !Number.isSafeInteger(s.changes) || s.changes<1 ||
      !Array.isArray(s.observed) || !s.observed.length || s.observed.length>maxFields ||
      !Array.isArray(s.evidence) || !Array.isArray(s.spent)) return none;
  const links:AttentionLink[]=[];
  for (const e of s.evidence.slice(0,32)) {
    if (!e || e.actor!==s.actor || e.world!==s.world || !id(e.target) || !id(e.key) ||
        !Object.hasOwn(spans,e.kind) || !Number.isFinite(e.since) || !Number.isFinite(e.until) ||
        e.since>s.now || s.now>=Math.min(e.until,e.since+spans[e.kind]) || s.spent.includes(e.key)) continue;
    if (e.kind==="delivery" && !id(e.instance)) continue;
    if (!s.observed.some(o=>o?.target===e.target && (e.instance===undefined || o.instance===e.instance))) continue;
    if (!links.some(v=>v.key===e.key)) links.push({target:e.target,kind:e.kind,key:e.key});
  }
  // Overlapping reasons share one opportunity, never one call per reason.
  return {kind:links.length?"related":s.changes>=2?"group":"none",links};
}

/** A short view of *observed* changes, not a transcript, model or durable queue.
 * One instance per actor and visible scene. A revision may touch several fields.
 * A visibility break or a replaced object must not inherit an old association. */
export interface VisibleChange {
  fixture: string; field: string; before: number; after: number;
  consumable?: boolean;
  delivery?: {instance: string; since: number} | null;
}
type Revision = number | symbol;
type Write = VisibleChange & { at: number; serial: Revision; order: number };
type Field = {
  writes: Write[]; admitted: number;
  active?: { order:number; at:number; origin:number; peak:number };
};
const maxWrites = 15; // Journal and observation share the same per-field count limit.

// Keep the start of the open change independent of the display window.
// Returning to it cancels the change, except for an actual consumption.
function include(field:Field, w:Write, origin=w.before) {
  const start=field.active ??= {order:w.order, at:w.at, origin, peak:origin};
  start.peak=Math.max(start.peak,w.before);
  if (w.after===start.origin && !(w.consumable && start.peak>w.after)) field.active=undefined;
}

export class Perception {
  private readonly facts = new Map<string,Field>();
  private now = 0;

  clear() {
    this.facts.clear();
  }

  private expire(now:number) {
    this.now=now;
    for (const [key,field] of this.facts) {
      const {writes,active}=field;
      const rewind=now < writes.at(-1)!.at;
      if (!rewind && now < writes[0].at+45 && (!active || now < active.at+45)) continue;
      field.writes=writes.filter(w=>now >= w.at && now < w.at+45);
      if (!field.writes.length) { this.facts.delete(key); continue; }
      if (active && (rewind || now >= active.at+45)) {
        // Age only the active suffix; never revive a cancelled round trip.
        field.active=undefined;
        for (const w of field.writes) if (w.order>=active.order) include(field,w);
      }
      // The discarded future can no longer settle against this timeline.
      if (rewind) this.facts.set(key,{...field});
    }
  }

  add(delta:VisibleChange, now:number, serial:Revision = Symbol()) {
    this.expire(now);
    const {fixture,field,before,after} = delta;
    if (before === after) return false;
    const key = fixture + ":" + field;
    let run = this.facts.get(key);
    if (run?.writes.at(-1)?.after !== before) run={writes:[],admitted:0};
    const order = (run.writes.at(-1)?.order ?? 0)+1;
    const write = {...delta,at:now,serial,order};
    run.writes.push(write);
    if (run.writes.length>maxWrites) run.writes.shift();
    include(run,write);
    this.facts.delete(key);
    this.facts.set(key,run);
    if (this.facts.size > maxFields) this.facts.delete(this.facts.keys().next().value!);
    return true;
  }

  sample(now:number, scope:{actor:string; world:string}, evidence:AttentionEvidence[], spent:string[]) {
    this.expire(now);
    const rows = [], observed = [], revisions = new Set<Revision>();
    const refs: AttentionEvidence[] = [], seen = new Map<Field,Write>();
    let expiresAt = Infinity, last = -Infinity;
    const visible = [...this.facts.values()].filter(run=>run.active);
    for (const run of visible.slice(-4)) {
      const writes = run.writes.filter(w=>w.order>=run.active!.order);
      seen.set(run,writes.at(-1)!);
      const {fixture:target,field,before,at} = writes[0];
      const {after,at:latest} = writes.at(-1)!;
      let delivery: VisibleChange["delivery"], peak = before;
      for (const w of writes) {
        revisions.add(w.serial);
        peak = Math.max(peak,w.after);
        if (w.delivery !== undefined) delivery = w.delivery;
      }
      rows.push({object:target,field,before,after,peak,count:writes.length});
      expiresAt = Math.min(expiresAt,at+45);
      last = Math.max(last,latest);
      observed.push({target,instance:delivery?.instance});
      if (delivery) refs.push({...scope, target,kind:"delivery",key:delivery.instance,
        instance:delivery.instance, since:delivery.since,until:delivery.since+7200});
    }
    refs.push(...evidence);
    const {kind,links} = evaluateWorldAttention({...scope, now, observed, evidence:refs, changes:revisions.size, spent});
    const matched = refs.filter(ref => links.some(l => l.kind===ref.kind && l.key===ref.key && l.target===ref.target));
    for (const ref of matched) expiresAt = Math.min(expiresAt,ref.until,ref.since+spans[ref.kind]);
    // The sampled order and value survive a full window of later writes.
    // Another visit or a discontinuity has a different field identity.
    const consume = () => {
      for (const [key,run] of this.facts) {
        const cut=seen.get(run);
        if (!cut || cut.order<=run.admitted || this.now>=cut.at+45 || this.now<cut.at) continue;
        run.admitted=cut.order;
        run.writes=run.writes.filter(w=>w.order>cut.order);
        run.active=undefined;
        for (const w of run.writes) include(run,w,cut.after);
        if (!run.writes.length) this.facts.delete(key);
      }
    };
    return {rows, kind, at:kind === "none" ? Infinity : last+2, expiresAt, links:matched, consume};
  }
}
