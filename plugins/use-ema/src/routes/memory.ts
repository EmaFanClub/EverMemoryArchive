import { assertSafeId, toErrorMessage } from "@prism-shadow/ema-core/config.js";
import { SceneError } from "@prism-shadow/ema-persona/state.js";
import { saveMemoryScene } from "@prism-shadow/ema-persona/sync.js";
import { editPersonaNote, findPersonaDirectory, personaExists, personaWorkspace, resolveTargetPersonaId } from "@prism-shadow/ema-persona/store.js";
import type { OperationContext, Routes } from "./types.js";
import { edit, invalid } from "./edits.js";

export const noStore = { "cache-control": "no-store" };
export const error = (status: number, message: string) => ({ status, headers: noStore, body: { error: message } });
export const text = (value: unknown) => typeof value === "string" ? value.trim() : "";

// Older archives without a published card remain inspectable.
export function archivePersona(personasDir: string, rawId: string) {
  if (!rawId) return error(400, "Missing required 'id' query parameter.");
  let id: string;
  try { id = assertSafeId(rawId, "persona id"); }
  catch (e) { return error(400, toErrorMessage(e)); }
  return findPersonaDirectory(id, personasDir) ?? error(404, `Persona "${id}" not found.`);
}

function editScene(ctx: OperationContext) {
  const { body } = ctx;
  const id = text(body.id), sceneId = text(body.sceneId), requested = text(body.action);
  const action = requested === "forget" ? "remove_from_index" : requested;
  if (!id || !sceneId || (action !== "edit" && action !== "remove_from_index") ||
      (ctx.studioEdit && (body.action !== action || body.id !== id)))
    return error(400, "id, sceneId, and action ('edit' | 'remove_from_index') are required.");
  return edit(ctx, "memory", id, () => {
    const target = archivePersona(ctx.globalCfg.personasDir, id);
    if ("status" in target) return target;
    try {
      const result = saveMemoryScene(target.dir, id, sceneId, ctx.globalCfg.appDataDir, action === "edit" ? body : undefined);
      return { status: 200, headers: noStore, body: { ok: true, personaId: id, action, sceneId, ...result },
        change: { summary: action === "edit" ? "已修改记忆索引" : "已从记忆索引移除" } };
    } catch (e) {
      return e instanceof SceneError ? error(e.reason === "missing" ? 404 : 400, e.message)
        : error(500, "Failed to commit memory archive edit.");
    }
  });
}

function userMemory(ctx: OperationContext) {
  const { globalCfg, body } = ctx, { personasDir } = globalCfg;
  const { action } = body;
  if (body.id != null && typeof body.id !== "string") return error(400, "Invalid persona id.");
  const requested = body.id ?? undefined;
  if (ctx.studioEdit && (!requested || requested !== requested.trim() ||
      !(action === "workspace" || action === "add" || action === "consolidate" || action === "delete" && body.memoryId)))
    return { ...invalid(), headers: noStore };
  const id = resolveTargetPersonaId(requested, personasDir);
  if (!id) return error(400, "Missing required 'id' parameter.");
  return edit(ctx, action === "workspace" ? "workspace" : "memory", id, () => {
    try {
      assertSafeId(id, "persona id");
      if (!personaExists(id, personasDir)) return error(404, `Persona '${id}' not found.`);
      if (action === "workspace") {
        const workspace = personaWorkspace(id, globalCfg, { path: text(body.workspacePath), mode: body.workspaceMode });
        return { status: 200, body: { success: true, workspace }, change: { summary: "已保存工作区设置" } };
      }
      const remove = action === "delete" && body.memoryId;
      const saved = editPersonaNote(id, globalCfg, remove ? { id: text(body.memoryId) }
        : action === "consolidate" ? action : { title: body.title, content: body.content });
      if (!saved) return error(409, "暂无可摘录的来信。");
      const summary = remove ? "已删除笔记" : action === "consolidate" ? "已摘录最近一条来信" : "已添加笔记";
      return { status: 200, body: { success: true, persona: saved.persona, ...(remove ? { changed: saved.changed } : {}) },
        change: saved.changed ? { summary } : undefined };
    } catch (e) { return error(400, toErrorMessage(e)); }
  });
}

export const memoryRoutes = {
  "POST /persona/archive/memory-edit": { edit: true, handle: editScene },
  "POST /persona/memory": { edit: true, handle: userMemory },
} satisfies Routes;
