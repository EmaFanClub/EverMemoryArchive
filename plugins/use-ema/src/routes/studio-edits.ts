import { createHash } from "node:crypto";
import { join } from "node:path";
import type { EmaGlobalConfig } from "@prism-shadow/ema-penguin/project.js";
import type { WorkbenchRequest, WorkbenchResponse } from "../shared.js";
import { listPersonas, readActorProfile } from "../services/persona-store.js";
import { classifyStudioChange } from "../services/studio-changes.js";
import {
  ackStudioReceipts, lastStudioEdit, listStudioReceipts, pinStudioReceipt, runStudioEdit, StudioReceiptConflict,
  type StudioChange, type StudioPin, type StudioScope,
} from "../services/studio-receipts.js";

const id = (value: unknown): value is string =>
  typeof value === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(value);
const error = (status: number, message: string) => ({ status, body: { error: message } });
const invalid = () => error(400, "修改信息不完整。");
const denied = () => error(403, "当前用户或项目已变化。");
const failed = (e: unknown) => e instanceof StudioReceiptConflict
  ? error(409, "提议或伙伴已变化，请重新核对。")
  : error(503, "无法确认修改记录，请刷新核对当前设置，不要重复提交。");

// The target is a hint, never a licence to substitute the current companion.
function proposal(raw: unknown): StudioPin | undefined {
  const { sessionId, turn, target, id: actor, editAction } = (raw ?? {}) as Partial<StudioPin>;
  if (!id(sessionId) || !turn || typeof turn !== "string" || turn.length > 128 ||
      typeof target !== "string" || typeof actor !== "string" || !editAction ||
      !["create", "import", "voice", "persona", "origin", "memory", "world", "budget",
        "workspace", "model", "activity", "tone", "reset"].includes(editAction)) return;
  const pin = { sessionId, turn, target, id: actor, editAction };
  if (["create", "import", "voice"].includes(editAction))
    return !target && !actor ? pin : undefined;
  return target && target === target.trim() && id(actor) ? pin : undefined;
}

function recipient(cfg: EmaGlobalConfig, pin: StudioPin) {
  if (!pin.id) return "";
  const roster = listPersonas(cfg.personasDir);
  const { target } = pin;
  const exact = roster.find(p => p.id === target);
  const matches = exact ? [exact] : roster.filter(p => p.name.includes(target));
  return matches.length === 1 && matches[0].id === pin.id ? matches[0].name : undefined;
}

// There is deliberately no endpoint to post a successful save.
export function studioReceipts(req: WorkbenchRequest, cfg: EmaGlobalConfig, scope: StudioScope): WorkbenchResponse {
  try {
    if (req.method === "GET") {
      const { userId, projectId, sessionId, personaId } = req.query ?? {};
      if ((userId !== undefined && userId !== scope.userId) ||
          (projectId !== undefined && projectId !== scope.projectId)) return denied();
      if (sessionId && !id(sessionId)) return invalid();
      if (personaId !== undefined) return id(personaId) ? { body: { last: lastStudioEdit(cfg, scope, personaId) } } : invalid();
      return { body: listStudioReceipts(cfg, scope, sessionId, req.query?.brief === "1" ? "brief" : req.query?.recent === "1") };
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

export async function studioEdit(
  req: WorkbenchRequest, cfg: EmaGlobalConfig, scope: StudioScope, header: string,
  apply: () => Promise<WorkbenchResponse>,
): Promise<WorkbenchResponse> {
  let meta: Record<string, unknown>;
  try { meta = JSON.parse(decodeURIComponent(header)); } catch { return invalid(); }
  if (!meta || !id(meta.requestId) || (meta.sessionId !== undefined && !id(meta.sessionId))) return invalid();
  const input = (req.body ?? {}) as Record<string, unknown>;
  if (((meta.userId !== undefined || meta.sessionId || meta.proposal) && meta.userId !== scope.userId) ||
      [meta.projectId, input.projectId, req.query?.projectId].some(p => p !== undefined && p !== scope.projectId))
    return denied();
  const kind = classifyStudioChange(req.path, req.method, input, req.query ?? {});
  if (!kind) return invalid();
  try {
    const pin = meta.proposal === undefined ? undefined : proposal(meta.proposal);
    if (meta.proposal !== undefined && (!pin || (meta.sessionId && meta.sessionId !== pin.sessionId))) return invalid();
    const fingerprint = createHash("sha256").update(JSON.stringify([req.method, req.path, req.query, input])).digest("hex");
    const edit = { requestId: meta.requestId, sessionId: meta.sessionId, proposal: pin,
      id: kind.id, editAction: kind.action, fingerprint };
    const { result, receipt, replayed } = await runStudioEdit<WorkbenchResponse>(cfg, scope, edit, async () => {
      // Check a still-pending card against today's roster, not an already
      // committed replay (its own successful rename can change the match).
      if (pin && recipient(cfg, pin) === undefined)
        return { result: error(409, "伙伴已变化，请重新核对。") };
      if (req.path === "/persona/profile") {
        const expected = input.expected as Record<string, unknown> | undefined;
        if (["owner", "displayName"].some(key => input[key] !== undefined && typeof expected?.[key] !== "string"))
          return { result: error(409, "请先核对当前资料。") };
      }
      const result = await apply();
      const refusal = result.body as { ok?: boolean; success?: boolean } | undefined;
      if ((result.status ?? 200) >= 500 && refusal?.ok !== false && refusal?.success !== false)
        throw Error("Unconfirmed Studio edit");
      const summary = kind.summary(result.status ?? 200, result.body);
      if (!summary) return { result };
      const change: StudioChange = { summary };
      const output = result.body as { personaId?: string; persona?: {
        id: string; profile?: { owner?: string; displayName?: string } } };
      if (kind.action === "create" || kind.action === "import") {
        change.id = output.persona?.id ?? output.personaId;
      }
      const actor = change.id ?? kind.id;
      if (id(actor)) {
        let name = output.persona?.profile?.displayName;
        if (!name) {
          try { name = readActorProfile(join(cfg.personasDir, actor)).charName; }
          catch { /* Optional label; a completed edit still gets its receipt. */ }
        }
        if (typeof name === "string" && name.length <= 128) change.name = name;
      }
      if (req.path === "/persona/profile") {
        // updatePersonaProfile compared expected with the actual old profile before writing.
        const { owner: before, displayName: oldName } = input.expected as { owner?: string; displayName?: string };
        const after = output.persona?.profile?.owner;
        if (input.displayName && oldName && change.name && oldName !== change.name && oldName.length <= 128)
          change.oldName = oldName;
        if (input.owner && before && after && before !== after && before.length <= 128 && after.length <= 128)
          Object.assign(change, { before, after });
      }
      return { result, change };
    });
    const response: WorkbenchResponse = result ?? { body: { replayed, receipt } };
    if (receipt?.result) {
      const saved = { ...receipt.result, ...(receipt.id && receipt.name && { name: receipt.name }) };
      response.headers = { ...response.headers, "X-Ema-Edit": encodeURIComponent(JSON.stringify(saved)),
        ...(replayed && { "X-Ema-Replayed": "1" }) };
    }
    return response;
  } catch (e) { return failed(e); }
}
