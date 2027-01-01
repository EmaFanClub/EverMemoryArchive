import { personaExists } from "@prism-shadow/ema-persona/store.js";
import { companionBudget, settleApproval } from "@prism-shadow/ema-penguin/meter.js";
import { edit, error } from "./edits.js";
import type { OperationContext, Routes } from "./types.js";

function savePolicy(ctx: OperationContext) {
  const { id: personaId } = ctx.params;
  return edit(ctx, "budget", personaId, () => {
    const saved = personaExists(personaId, ctx.globalCfg.personasDir) && companionBudget(ctx.globalCfg, personaId, ctx.body);
    if (!saved) return error(404, "Unknown companion.");
    if ("error" in saved) return error(400, "Invalid budget policy.");
    return {
      status: 200, body: { ok: true, personaId, ...saved },
      change: saved.changed ? { summary: "已保存预算设置" } : undefined,
    };
  });
}

export const budgetRoutes = {
  "GET /personas/:id/budget"({ params: { id: personaId }, globalCfg }) {
    const summary = companionBudget(globalCfg, personaId)?.summary;
    return { status: 200, body: { ok: true, personaId, summary } };
  },
  "PATCH /personas/:id/budget/policy": { access: "admin", edit: true, handle: savePolicy },
  "PATCH /personas/:id/budget/approvals/:approvalId"({ params, body, globalCfg }) {
    const { id: personaId, approvalId } = params;
    const { decision, note } = body;
    if (decision !== "approved" && decision !== "denied") return error(400, "decision must be 'approved' or 'denied'.");
    if (note !== undefined && typeof note !== "string") return error(400, "Invalid approval note.");
    const result = settleApproval(globalCfg, personaId, approvalId, decision, note);
    if (result === undefined) return error(404, `Persona "${personaId}" not found.`);
    if (!result) return error(404, `Approval request "${approvalId}" not found.`);
    return { status: 200, body: { ok: true, personaId, ...result } };
  },
} satisfies Routes;
