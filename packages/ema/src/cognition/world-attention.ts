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

export function evaluateWorldAttention(s: AttentionSample): AttentionOpportunity {
  const none:AttentionOpportunity = {kind:"none",links:[]};
  if (!s || !id(s.actor) || !id(s.world) || !Number.isFinite(s.now) ||
      !Number.isSafeInteger(s.changes) || s.changes<1 ||
      !Array.isArray(s.observed) || !s.observed.length || s.observed.length>16 ||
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
type Fact = {
  row: { object: string; field: string; before: number; after: number; count: number; peak: number };
  first: Revision; last: Revision; delivery?: VisibleChange["delivery"];
};

export class Perception {
  private readonly facts = new Map<string,Fact>();
  private since = Infinity;
  private last = -Infinity;

  clear() {
    this.facts.clear();
    this.since = Infinity;
    this.last = -Infinity;
  }

  private expire(now:number) {
    if (now < this.since || now >= this.since + 45) this.clear();
  }

  add(delta:VisibleChange, now:number, serial:Revision = Symbol()) {
    this.expire(now);
    const {fixture,field,before,after,consumable,delivery} = delta;
    if (before === after) return false;
    const key = fixture + ":" + field;
    const prior = this.facts.get(key);
    const old = prior?.row.after === before ? prior : undefined;
    this.facts.delete(key);
    if (!this.facts.size && !old) this.since = now;
    const start = old?.row.before ?? before;
    const peak = Math.max(before,after,old?.row.peak ?? 0);
    // A toggle returning to its initial state cancels; consumption retains its peak.
    if (start !== after || (consumable && old && peak > after)) {
      this.facts.set(key, {
        row: {object:fixture, field, before:start, after, peak, count:Math.min(15,(old?.row.count ?? 0)+1)},
        first:old?.first ?? serial, last:serial, delivery:delivery === undefined ? old?.delivery : delivery,
      });
    }
    if (this.facts.size > 4) this.facts.delete(this.facts.keys().next().value!);
    this.last = now;
    if (!this.facts.size) this.clear();
    return true;
  }

  sample(now:number, scope:{actor:string; world:string}, evidence:AttentionEvidence[], spent:string[]) {
    this.expire(now);
    const rows = [], observed = [], revisions = new Set<Revision>();
    const refs: AttentionEvidence[] = [];
    for (const {row, first, last, delivery} of this.facts.values()) {
      rows.push({...row});
      revisions.add(first).add(last);
      const target = row.object;
      observed.push({target,instance:delivery?.instance});
      if (delivery) refs.push({...scope, target,kind:"delivery",key:delivery.instance,
        instance:delivery.instance, since:delivery.since,until:delivery.since+7200});
    }
    refs.push(...evidence);
    const {kind,links} = evaluateWorldAttention({...scope, now, observed, evidence:refs, changes:revisions.size, spent});
    return {rows, kind, at:kind === "none" ? Infinity : this.last+2,
      links:refs.filter(ref => links.some(l => l.kind===ref.kind && l.key===ref.key && l.target===ref.target))};
  }
}
