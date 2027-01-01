import { SAFE_SEGMENT_RE } from "@prism-shadow/ema-core/config.js";
import { personaExists, resolveTargetPersonaId } from "@prism-shadow/ema-persona/store.js";
import { companionBudget, settleApproval } from "@prism-shadow/ema-penguin/meter.js";
import { edit, error } from "./edits.js";
import type { OperationContext, Routes } from "./types.js";

const namedOwner = (id: unknown, queryId?: string): id is string =>
  typeof id === "string" && SAFE_SEGMENT_RE.test(id) && (!queryId || queryId === id);

function saveBudget(ctx: OperationContext) {
  const { personaId, policy } = ctx.body;
  if (!namedOwner(personaId, ctx.query.personaId) || !policy || typeof policy !== "object" || Array.isArray(policy))
    return error(400, "personaId and policy required.");
  return edit(ctx, "budget", personaId, () => {
    const saved = personaExists(personaId, ctx.globalCfg.personasDir) && companionBudget(ctx.globalCfg, personaId, policy);
    if (!saved) return error(404, "Unknown companion.");
    if ("error" in saved) return error(400, "Invalid budget policy.");
    return {
      status: 200, body: { ok: true, personaId, ...saved },
      change: saved.changed ? { summary: "已保存预算设置" } : undefined,
    };
  });
}

export function budgetApproval({ body, query, globalCfg }: OperationContext, rawId: string) {
  const { decision, personaId = query.personaId, note } = body;
  if (decision !== "approved" && decision !== "denied") return error(400, "decision must be 'approved' or 'denied'.");
  if (!namedOwner(personaId, query.personaId)) return error(400, "personaId is required.");
  let id: string;
  try { id = decodeURIComponent(rawId); }
  catch { return error(400, "Invalid approval id."); }
  const result = settleApproval(globalCfg, personaId, id, decision, note as string | undefined);
  if (result === undefined) return error(404, `Persona "${personaId}" not found.`);
  if (!result) return error(404, `Approval request "${id}" not found.`);
  return { status: 200, body: { ok: true, personaId, ...result } };
}

const write = { access: "admin", edit: true, handle: saveBudget } as const;
export const budgetRoutes = {
  "GET /budget"({ query, globalCfg }) {
    const personaId = resolveTargetPersonaId(query.personaId, globalCfg.personasDir);
    if (personaId && !SAFE_SEGMENT_RE.test(personaId)) return error(400, "Invalid personaId.");
    const summary = companionBudget(globalCfg, personaId)?.summary;
    return { status: 200, body: { ok: true, personaId, summary } };
  },
  "POST /budget": write,
  "PUT /budget": write,
} satisfies Routes;
