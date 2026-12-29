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
