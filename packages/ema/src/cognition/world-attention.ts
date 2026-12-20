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
