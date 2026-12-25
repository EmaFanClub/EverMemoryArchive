/**
 * A world supplies facts and edges for ONE actor. Search is pure: no tool
 * calls, consent, hidden retries or ranking of the actor's possible goals.
 * Only explicitly declared preparatory effects may run before the selected
 * terminal edge. Binding a route is not evidence that any step succeeded.
 */
export interface ActionEdge {
  id: string;
  requires: readonly string[];
  excludes?: readonly string[];
  add?: readonly string[];
  remove?: readonly string[];
  prepare?: boolean;
}
export type ActionRoute = readonly string[];
export function planChoices(observed: readonly string[], edges: readonly ActionEdge[],
    allowed: (edge: ActionEdge) => boolean, depth = 6): Map<string, ActionRoute> {
  const choices = new Map<string, ActionRoute>();
  const names = new Set(edges.map(e => e.id));
  if (edges.length > 128 || names.size !== edges.length || !Number.isSafeInteger(depth) ||
      depth < 1 || depth > 12 || names.has("")) return choices;
  const usable = edges.filter(allowed);
  const queue = [{ facts: new Set(observed), via: [] as string[] }];
  const seen = new Set<string>();
  for (let n = 0; n < queue.length; n++) {
    const {facts, via} = queue[n];
    const key = JSON.stringify([...facts].sort());
    if (seen.has(key)) continue;
    seen.add(key);
    for (const e of usable) {
      if (via.includes(e.id) || !e.requires.every(f => facts.has(f)) ||
          e.excludes?.some(f => facts.has(f))) continue;
      const path = [...via, e.id];
      if (!e.prepare) {
        if (!choices.has(e.id)) choices.set(e.id, Object.freeze(path));
      } else if (path.length < depth && queue.length < 256) {
        const next = new Set(facts);
        e.remove?.forEach(f => next.delete(f));
        e.add?.forEach(f => next.add(f));
        queue.push({facts: next, via: path});
      }
    }
  }
  return choices;
}

export type PlanResult = "cancelled" | "completed" | "failed" | "rejected" | "unconfirmed";
export type PlanReceipt = { goal: string; step: string; status: PlanResult };
export type PlanDetail = {
  phase: "prepare" | "perform";
  cause?: "withdrawn" | "permission" | "interrupted" | "changed" | "expired" | "busy";
};

/** Optional evidence about the step that ended, not permission to execute or
 * retry. Deliberately no partner state, operation, name or arbitrary text. */
export function planDetail(status: unknown, raw: unknown): PlanDetail | undefined {
  if (!raw || typeof raw !== "object" || Object.keys(raw).some(k => k!=="phase" && k!=="cause")) return;
  const {phase,cause} = raw as PlanDetail;
  if (phase!=="prepare" && phase!=="perform") return;
  switch (status) {
    case "completed": if (phase!=="perform" || cause!==undefined) return; break;
    case "failed": if (cause!==undefined) return; break;
    case "cancelled":
      if (cause!==undefined && !["withdrawn","permission","interrupted","changed"].includes(cause)) return;
      break;
    case "unconfirmed": if (cause!==undefined && cause!=="expired") return; break;
    case "rejected":
      if (cause!==undefined && !["busy","permission","changed"].includes(cause)) return;
      break;
    default: return;
  }
  return {phase,...(cause ? {cause} : {})};
}
export type PlanEvidence = {at:number; action:string; status:PlanResult; detail?:PlanDetail};

/** Project a broker-bound terminal event without carrying a ticket, a
 * participant identity, free-form reasons, or a guessed link to another turn. */
export function planEvidence(raw: unknown, actions: readonly string[]): PlanEvidence | undefined {
  if (!raw || typeof raw!=="object") return;
  const {at,action,status,detail}=raw as PlanEvidence;
  if (!Number.isSafeInteger(at) || at<1 || typeof action!=="string" || !actions.includes(action) ||
      !["completed","cancelled","failed","rejected","unconfirmed"].includes(status)) return;
  const clean=planDetail(status,detail);
  if (detail!==undefined && !clean) return;
  return {at,action,status,...(clean ? {detail:clean} : {})};
}

export type StepToken = Readonly<{goal: string; step: string; index: number}>;

// Instance identity, not a serializable id, grants authority to settle a step.
// Each actor has one foreground slot. Never create a stack of suspended plans.
export class ActionPlans<Owner extends object> {
  private slots = new WeakMap<Owner, {
    route: ActionRoute; token: StepToken; claimed: boolean;
    finish: (r: PlanReceipt) => void;
  }>();
  active(owner: Owner) { return this.slots.get(owner)?.token; }
  choose(owner: Owner, offers: ReadonlyMap<string,ActionRoute>, goal: string,
         finish: (r:PlanReceipt)=>void): StepToken | undefined {
    const path = offers.get(goal);
    if (this.active(owner) || !path?.length || path.at(-1)!==goal ||
        new Set(path).size !== path.length) return;
    const token = Object.freeze({goal, step:path[0], index:0});
    this.slots.set(owner,{route:[...path],token,claimed:false,finish});
    return token;
  }
  claim(owner: Owner, token: StepToken, check: () => boolean): boolean {
    const slot = this.slots.get(owner);
    if (!slot || slot.token !== token || slot.claimed) return false;
    slot.claimed = true;
    let valid = false;
    try { valid = check() === true; } catch { /* fail closed */ }
    if (!valid) this.settle(owner,token,"rejected");
    return valid && this.active(owner) === token;
  }
  // Only a world witness may settle a step. Sending a request, waiting a
  // while, or reading a line of dialogue is never such a witness.
  settle(owner: Owner, token: StepToken, status: PlanResult): StepToken | undefined {
    const slot = this.slots.get(owner);
    if (!slot || slot.token !== token || !slot.claimed) return;
    const i = token.index + 1;
    if (status === "completed" && i < slot.route.length) {
      slot.claimed = false;
      return slot.token = Object.freeze({goal:token.goal, step:slot.route[i], index:i});
    }
    this.slots.delete(owner);
    slot.finish({goal:token.goal,step:token.step,status});
    return undefined;
  }
  cancel(owner: Owner) {
    const slot = this.slots.get(owner);
    if (!slot) return;
    this.slots.delete(owner);
    slot.finish({goal:slot.token.goal,step:slot.token.step,status:"cancelled"});
  }
}
