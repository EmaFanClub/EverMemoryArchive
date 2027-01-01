import { createHash } from "node:crypto";
import { join } from "node:path";
import type { EmaGlobalConfig } from "@prism-shadow/ema-penguin/project.js";
import { SAFE_SEGMENT_RE } from "@prism-shadow/ema-core/config.js";
import type { WorkbenchContext, WorkbenchOperation, WorkbenchResponse } from "./workbench.js";
import { cardHeader } from "@prism-shadow/ema-persona/card.js";
import { listPersonaIds } from "@prism-shadow/ema-persona/store.js";
import {
  ackStudioReceipts, lastStudioEdit, listStudioReceipts, pinStudioReceipt, runStudioEdit, StudioReceiptConflict,
  type StudioChange,
} from "./receipts.js";
import { studioEditActions, type StudioEditAction, type StudioPin } from "./companion.js";

const id = (value: unknown): value is string =>
  typeof value === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(value);
const error = (status: number, message: string) => ({ status, body: { error: message } });
export const invalid = () => error(400, "修改信息不完整。");
const denied = () => error(403, "当前用户或项目已变化。");
const failed = (e: unknown) => e instanceof StudioReceiptConflict
  ? error(409, "提议或伙伴已变化，请重新核对。")
  : error(503, "无法确认修改记录，请刷新核对当前设置，不要重复提交。");

// The target is a hint, never a licence to substitute the current companion.
function proposal(raw: unknown): StudioPin | undefined {
  const { sessionId, turn, target, id: actor, editAction } = (raw ?? {}) as Partial<StudioPin>;
  if (!id(sessionId) || !turn || typeof turn !== "string" || turn.length > 128 ||
      typeof target !== "string" || typeof actor !== "string" || !editAction ||
      !studioEditActions.includes(editAction)) return;
  const pin = { sessionId, turn, target, id: actor, editAction };
  if (["create", "import", "voice"].includes(editAction))
    return !target && !actor ? pin : undefined;
  return target && target === target.trim() && id(actor) ? pin : undefined;
}

function recipient(cfg: EmaGlobalConfig, pin: StudioPin) {
  if (!pin.id) return "";
  const roster = listPersonaIds(cfg.personasDir);
  const { target } = pin;
  const label = (actor: string) => cardHeader(join(cfg.personasDir, actor)).name;
  if (roster.includes(target)) return target === pin.id ? label(target) : undefined;
  const matches = roster.map(id => ({ id, name: label(id) })).filter(p => p.name.includes(target));
  return matches.length === 1 && matches[0].id === pin.id ? matches[0].name : undefined;
}

// There is deliberately no endpoint to post a successful save.
export function studioReceipts(req: WorkbenchContext): WorkbenchResponse {
  const cfg = req.globalCfg, scope = req.studio!;
  try {
    if (req.method === "GET") {
      const { userId, projectId, sessionId, personaId } = req.query;
      if ((userId !== undefined && userId !== scope.userId) ||
          (projectId !== undefined && projectId !== scope.projectId)) return denied();
      if (sessionId && !id(sessionId)) return invalid();
      if (personaId !== undefined) return id(personaId) ? { body: { last: lastStudioEdit(cfg, scope, personaId) } } : invalid();
      return { body: listStudioReceipts(cfg, scope, sessionId, req.query.brief === "1" ? "brief" : req.query.recent === "1") };
    }
    if (req.method !== "POST") return error(405, "GET or POST required.");
    const body = (req.body ?? {}) as Record<string, unknown>;
    if (body.userId !== scope.userId || (body.projectId !== undefined && body.projectId !== scope.projectId))
      return denied();
    if (body.action === "ack" && typeof body.through === "number") {
      if (body.sessionId !== undefined && !id(body.sessionId)) return invalid();
      ackStudioReceipts(cfg, scope, body.through, body.sessionId);
      return { body: { ok: true } };
    }
    if (body.action !== "pin" && body.action !== "cancel") return invalid();
    const pin = proposal(body);
    if (!pin) return invalid();
    pin.name = recipient(cfg, pin);
    if (pin.name === undefined) return error(409, "伙伴已变化，请重新核对。");
    return { body: { receipt: pinStudioReceipt(cfg, scope, pin, body.action === "cancel") } };
  } catch (e) { return failed(e); }
}

type ChangeResponse = WorkbenchResponse & { change?: StudioChange };
type Write = () => ChangeResponse | Promise<ChangeResponse>;
export type ApplyStudioEdit = (action: StudioEditAction, actor: string, write: Write) => Promise<WorkbenchResponse>;

// Both entry points run the same write. Only the authenticated Studio request
// binds it to a pending card and records its private, operation-supplied result.
export async function edit(ctx: Pick<WorkbenchContext, "studioEdit">, action: StudioEditAction, actor: string, write: Write) {
  if (ctx.studioEdit) return ctx.studioEdit(action, actor, write);
  const { change, ...response } = await write();
  return response;
}

type Profile = { owner?: string; displayName?: string };
export function profileChange(before: Profile, saved: Required<Profile>): StudioChange | undefined {
  const renamed = before.displayName !== undefined && before.displayName !== saved.displayName;
  const addressed = before.owner !== undefined && before.owner !== saved.owner;
  if (!renamed && !addressed) return;
  return {
    summary: renamed ? (addressed ? "已修改名字和称呼" : "已修改名字") : "已修改称呼",
    name: saved.displayName,
    ...(renamed && before.displayName && before.displayName.length <= 128 && { oldName: before.displayName }),
    ...(addressed && before.owner && saved.owner && before.owner.length <= 128 && saved.owner.length <= 128 &&
      { before: before.owner, after: saved.owner }),
  };
}

export async function studioEdit(
  req: Parameters<WorkbenchOperation["handle"]>[0], header: string, handle: WorkbenchOperation["handle"],
): Promise<WorkbenchResponse> {
  const cfg = req.globalCfg, scope = req.studio!;
  let meta: Record<string, unknown>;
  try { meta = JSON.parse(decodeURIComponent(header)); } catch { return invalid(); }
  const { requestId, sessionId } = meta ?? {};
  if (!id(requestId) || (sessionId !== undefined && !id(sessionId))) return invalid();
  const input = (req.body ?? {}) as Record<string, unknown>;
  if (((meta.userId !== undefined || sessionId || meta.proposal) && meta.userId !== scope.userId) ||
      [meta.projectId, input.projectId, req.query.projectId].some(p => p !== undefined && p !== scope.projectId))
    return denied();
  const pin = meta.proposal === undefined ? undefined : proposal(meta.proposal);
  if (meta.proposal !== undefined && (!pin || (sessionId && sessionId !== pin.sessionId))) return invalid();
  // Preserve the request hash for replay, not for inferring what was saved.
  const fingerprint = createHash("sha256").update(JSON.stringify([req.method, req.path, req.query, input])).digest("hex");
  const bound: ApplyStudioEdit = async (editAction, actor, write) => {
    try {
      if (typeof actor !== "string" || (actor && !SAFE_SEGMENT_RE.test(actor))) return invalid();
      const claim = { requestId, sessionId, proposal: pin, id: actor, editAction, fingerprint };
      const { result, receipt, replayed } = await runStudioEdit<WorkbenchResponse>(cfg, scope, claim, async () => {
        // A saved rename can change the match. Recheck the target only on a fresh write.
        if (pin && recipient(cfg, pin) === undefined)
          return { result: error(409, "伙伴已变化，请重新核对。") };
        const { change, ...result } = await write();
        if (!change) return { result };
        const target = change.id ?? actor;
        const name = change.name ?? (target && cardHeader(join(cfg.personasDir, target)).name);
        return { result, change: { ...change, name: typeof name === "string" && name.length <= 128 ? name : undefined } };
      });
      const response: WorkbenchResponse = result ?? { body: { replayed, receipt } };
      if (receipt?.result) {
        const saved = { ...receipt.result, ...(receipt.id && receipt.name && { name: receipt.name }) };
        response.headers = { ...response.headers, "X-Ema-Edit": encodeURIComponent(JSON.stringify(saved)),
          ...(replayed && { "X-Ema-Replayed": "1" }) };
      }
      return response;
    } catch (e) { return failed(e); }
  };
  return handle({ ...req, studioEdit: bound });
}
