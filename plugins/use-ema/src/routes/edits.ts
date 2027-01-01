import { hash } from "node:crypto";
import { SAFE_SEGMENT_RE } from "@prism-shadow/ema-core/config.js";
import type { OperationContext, WorkbenchResponse } from "./types.js";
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

// There is deliberately no endpoint to post a successful save.
export function studioReceipts(req: OperationContext): WorkbenchResponse {
  const cfg = req.globalCfg, scope = req.studio!;
  try {
    if (req.method === "GET") {
      const { userId, sessionId, personaId } = req.query;
      if (userId !== undefined && userId !== scope.userId) return denied();
      if (sessionId && !id(sessionId)) return invalid();
      if (personaId !== undefined) return id(personaId) ? { body: { last: lastStudioEdit(cfg, scope, personaId) } } : invalid();
      return { body: listStudioReceipts(cfg, scope, sessionId, req.query.brief === "1" ? "brief" : req.query.recent === "1") };
    }
    if (req.method !== "POST") return error(405, "GET or POST required.");
    const { body } = req;
    if (body.userId !== scope.userId) return denied();
    if (body.action === "ack" && typeof body.through === "number") {
      if (body.sessionId !== undefined && !id(body.sessionId)) return invalid();
      ackStudioReceipts(cfg, scope, body.through, body.sessionId);
      return { body: { ok: true } };
    }
    if (body.action !== "pin" && body.action !== "cancel") return invalid();
    const pin = proposal(body);
    if (!pin) return invalid();
    pin.name = personaName(cfg.personasDir, pin.id, pin.target);
    if (pin.name === undefined) return error(409, "伙伴已变化，请重新核对。");
    return { body: { receipt: pinStudioReceipt(cfg, scope, pin, body.action === "cancel") } };
  } catch (e) { return failed(e); }
}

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
  // Preserve the request hash for replay, not for inferring what was saved.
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
