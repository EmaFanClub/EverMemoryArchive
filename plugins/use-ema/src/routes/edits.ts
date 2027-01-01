import { hash } from "node:crypto";
import { SAFE_SEGMENT_RE } from "@prism-shadow/ema-core/config.js";
import type { Operation, OperationContext, Routes, WorkbenchResponse } from "./types.js";
import { personaName } from "@prism-shadow/ema-persona/store.js";
import {
  ackStudioReceipts, lastStudioEdit, listStudioReceipts, pinStudioReceipt, runStudioEdit, StudioReceiptConflict,
  type StudioChange,
} from "@prism-shadow/ema-penguin/studio-store.js";
import { acceptsStudioProposal, studioResult, type StudioEditAction, type StudioPin } from "@prism-shadow/ema-transcript/studio.js";

const id = (value: unknown): value is string =>
  typeof value === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(value);
export const error = (status: number, message: string) => ({ status, body: { error: message } });
export const invalid = () => error(400, "修改信息不完整。");
export const denied = () => error(403, "当前用户或项目已变化。");
const failed = (e: unknown) => e instanceof StudioReceiptConflict
  ? error(409, "提议或伙伴已变化，请重新核对。")
  : error(503, "无法确认修改记录，请刷新核对当前设置，不要重复提交。");

// The target is a hint, never a licence to substitute the current companion.
function proposal(raw: unknown): StudioPin | undefined {
  const { sessionId, turn, target, id: actor, editAction } = (raw ?? {}) as Partial<StudioPin>;
  if (!id(sessionId) || typeof turn !== "string" || !turn || turn.length > 128 ||
      typeof target !== "string" || typeof actor !== "string" || !acceptsStudioProposal(editAction, target || undefined) ||
      (target ? !id(actor) : actor !== "")) return;
  return { sessionId, turn, target, id: actor, editAction };
}

const studio = { access: "scope", studioOnly: true, maxBytes: 4096 } as const;
const scoped = (run: (ctx: OperationContext) => WorkbenchResponse): Operation => ctx => {
  const { params, query, body, studio: scope } = ctx;
  if ((query.userId !== undefined && query.userId !== scope!.userId) ||
      (ctx.method === "PUT" && body.userId !== scope!.userId)) return denied();
  if ((params.sessionId && !id(params.sessionId)) || "sessionId" in query || "personaId" in query) return invalid();
  try { return run(ctx); } catch (e) { return failed(e); }
};
const list = { ...studio, handle: scoped(({ params, query, globalCfg, studio }) => {
  if (params.id) return { body: { last: lastStudioEdit(globalCfg, studio!, params.id) } };
  return { body: listStudioReceipts(globalCfg, studio!, params.sessionId, query.brief === "1" ? "brief" : query.recent === "1") };
}) };
const cursor = { ...studio, handle: scoped(({ body, params, globalCfg, studio }) => {
  if (typeof body.through !== "number" || Object.keys(body).some(k => k !== "through" && k !== "userId")) return invalid();
  ackStudioReceipts(globalCfg, studio!, body.through, params.sessionId);
  return { body: { ok: true } };
}) };
// A proposal can be cancelled before the editor opens. Only a domain edit can save it.
const putProposal = scoped(({ body, params, globalCfg, studio }) => {
  const pin = proposal({ ...body, ...params });
  if (!pin || (body.state !== "pending" && body.state !== "cancelled") ||
      Object.keys(body).some(k => !["state", "userId", "id", "target", "editAction"].includes(k))) return invalid();
  pin.name = personaName(globalCfg.personasDir, pin.id, pin.target);
  if (pin.name === undefined) return error(409, "伙伴已变化，请重新核对。");
  return { body: { receipt: pinStudioReceipt(globalCfg, studio!, pin, body.state === "cancelled") } };
});
export const receiptRoutes = {
  "GET /studio/receipts": list,
  "GET /studio/sessions/:sessionId/receipts": list,
  "GET /studio/personas/:id/receipts/latest": list,
  "PUT /studio/receipts/cursor": cursor,
  "PUT /studio/sessions/:sessionId/receipts/cursor": cursor,
  "PUT /studio/sessions/:sessionId/proposals/:turn": { ...studio, handle: putProposal },
} satisfies Routes;

type ChangeResponse = WorkbenchResponse & { change?: StudioChange };
type Write = () => ChangeResponse | Promise<ChangeResponse>;

// Only the authenticated HTTP route supplies a request identity, before dispatch.
export function bindStudioEdit(req: OperationContext, header: string): WorkbenchResponse | undefined {
  const scope = req.studio!;
  let meta: Record<string, unknown>;
  try { meta = JSON.parse(decodeURIComponent(header)); } catch { return invalid(); }
  const { requestId, sessionId } = meta ?? {};
  if (!id(requestId) || (sessionId !== undefined && !id(sessionId))) return invalid();
  if (((meta.userId !== undefined || sessionId || meta.proposal) && meta.userId !== scope.userId) ||
      (meta.projectId !== undefined && meta.projectId !== scope.projectId))
    return denied();
  const pin = meta.proposal === undefined ? undefined : proposal(meta.proposal);
  if (meta.proposal !== undefined && (!pin || (sessionId && sessionId !== pin.sessionId))) return invalid();
  // Hash the concrete resource path, not the template shared by all companions.
  const fingerprint = hash("sha256", JSON.stringify([req.method, req.path, req.query, req.body]));
  req.studioEdit = { requestId, sessionId, proposal: pin, fingerprint };
  return undefined;
}
export async function edit(ctx: OperationContext, editAction: StudioEditAction, actor: string, write: Write) {
  if (!ctx.studioEdit) {
    const { change, ...response } = await write();
    return response;
  }
  try {
    if (typeof actor !== "string" || (actor && !SAFE_SEGMENT_RE.test(actor))) return invalid();
    const claim = { ...ctx.studioEdit, id: actor, editAction };
    const { result, receipt, replayed } = await runStudioEdit<WorkbenchResponse>(ctx.globalCfg, ctx.studio!, claim, async () => {
      // A saved rename can change the match. Recheck the target only on a fresh write.
      const pin = claim.proposal;
      const pinnedName = pin && personaName(ctx.globalCfg.personasDir, pin.id, pin.target);
      if (pin && pinnedName === undefined) return { result: error(409, "伙伴已变化，请重新核对。") };
      const { change, ...result } = await write();
      if (!change) return { result };
      const target = change.id ?? actor;
      const name = change.name ?? (target === actor ? pinnedName : undefined) ?? (target && personaName(ctx.globalCfg.personasDir, target));
      return { result, change: { ...change, name: typeof name === "string" && name.length <= 128 ? name : undefined } };
    });
    const response: WorkbenchResponse = result ?? { body: { replayed, receipt } };
    if (receipt?.result) {
      const saved = receipt.id && receipt.name ? studioResult(receipt) : receipt.result;
      response.headers = { ...response.headers, "X-Ema-Edit": encodeURIComponent(JSON.stringify(saved)),
        ...(replayed && { "X-Ema-Replayed": "1" }) };
    }
    return response;
  } catch (e) { return failed(e); }
}
