export type PlanResult = "cancelled" | "completed" | "failed" | "rejected" | "unconfirmed";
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
type PlanFact = {action:string; status:PlanResult; detail?:PlanDetail};
export type PlanEvidence = PlanFact & {at:number};

/** Project a broker-bound terminal event without carrying a ticket, a
 * participant identity, free-form reasons, or a guessed link to another turn. */
export function planFact(raw: unknown, actions: readonly string[]): PlanFact | undefined {
  if (!raw || typeof raw!=="object") return;
  const {action,status,detail}=raw as PlanFact;
  if (typeof action!=="string" || !actions.includes(action) ||
      !["completed","cancelled","failed","rejected","unconfirmed"].includes(status)) return;
  const clean=planDetail(status,detail);
  if (detail!==undefined && !clean) return;
  return {action,status,...(clean ? {detail:clean} : {})};
}

export function planEvidence(raw: unknown, actions: readonly string[]): PlanEvidence | undefined {
  const fact=planFact(raw,actions);
  if (!fact) return;
  const {at}=raw as PlanEvidence;
  return Number.isSafeInteger(at) && at>=1 ? {at,...fact} : undefined;
}
