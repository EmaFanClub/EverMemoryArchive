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
type Write = VisibleChange & { at: number; serial: Revision; reverted?: boolean };

export class Perception {
  private readonly facts = new Map<string,Write[]>();

  clear() {
    this.facts.clear();
  }

  // Hide a round trip, but keep its cut point until a pending observation
  // is admitted. Expiry alone must never make cancelled writes visible.
  private keep(key:string, writes:Write[], rebase=false) {
    if (!writes.length) { this.facts.delete(key); return; }
    const run = rebase ? writes : writes.filter(w=>!w.reverted);
    let peak=-Infinity, cut=0;
    for (const [i,w] of run.entries()) {
      peak=Math.max(peak,w.before);
      if (w.after===run[0].before && !(w.consumable && peak>w.after)) cut=i+1;
    }
    run.forEach((w,i)=>{ w.reverted=i<cut; });
    this.facts.set(key,writes);
  }

  private expire(now:number) {
    for (const [key,writes] of this.facts) {
      if (now < writes.at(-1)!.at || now >= writes[0].at+45)
        this.keep(key,writes.filter(w=>now >= w.at && now < w.at+45));
    }
  }

  add(delta:VisibleChange, now:number, serial:Revision = Symbol()) {
    this.expire(now);
    const {fixture,field,before,after} = delta;
    if (before === after) return false;
    const key = fixture + ":" + field;
    const prior = this.facts.get(key) ?? [];
    const writes = prior.at(-1)?.after === before ? prior.slice(-14) : [];
    writes.push({...delta,at:now,serial});
    this.facts.delete(key);
    this.keep(key,writes);
    if (this.facts.size > maxFields) this.facts.delete(this.facts.keys().next().value!);
    return true;
  }

  sample(now:number, scope:{actor:string; world:string}, evidence:AttentionEvidence[], spent:string[]) {
    this.expire(now);
    const rows = [], observed = [], revisions = new Set<Revision>();
    const refs: AttentionEvidence[] = [], seen = new Set<Write>();
    let expiresAt = Infinity, last = -Infinity;
    const visible = [...this.facts.values()].map(run=>run.filter(w=>!w.reverted));
    for (const writes of visible.filter(run=>run.length).slice(-4)) {
      seen.add(writes.at(-1)!);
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
    // Never clear a later observation or another visit, even at the same timestamp.
    const consume = () => {
      for (const [key,writes] of this.facts) {
        const end = writes.findIndex(w=>seen.has(w));
        if (end >= 0) this.keep(key,writes.slice(end+1),true);
      }
    };
    return {rows, kind, at:kind === "none" ? Infinity : last+2, expiresAt, links:matched, consume};
  }
}
