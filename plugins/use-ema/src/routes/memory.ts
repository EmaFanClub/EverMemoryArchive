import { SAFE_SEGMENT_RE, toErrorMessage } from "@prism-shadow/ema-core/config.js";
import { SceneError } from "@prism-shadow/ema-persona/state.js";
import { saveMemoryScene } from "@prism-shadow/ema-persona/sync.js";
import { editPersonaNote, findPersonaDirectory, personaExists } from "@prism-shadow/ema-persona/store.js";
import type { OperationContext, Routes } from "./types.js";
import { edit } from "./edits.js";

export const noStore = { "cache-control": "no-store" };
export const error = (status: number, message: string) => ({ status, headers: noStore, body: { error: message } });

// Older archives without a published card remain inspectable.
export function archivePersona({ params: { id }, globalCfg: { personasDir } }: OperationContext) {
  return findPersonaDirectory(id, personasDir) ?? error(404, `Persona "${id}" not found.`);
}

function memoryIndex(ctx: OperationContext) {
  const { body, params: { id, sceneId } } = ctx;
  const remove = ctx.method === "DELETE", keys = Object.keys(body);
  if (remove ? keys.length !== 0 : !keys.length || keys.some(k => !["title", "summary", "keyFacts", "innerOSArc"].includes(k)))
    return error(400, "Invalid memory index fields.");
  return edit(ctx, "memory", id, () => {
    const target = archivePersona(ctx);
    if ("status" in target) return target;
    try {
      const result = saveMemoryScene(target.dir, id, sceneId, ctx.globalCfg.appDataDir, remove ? undefined : body);
      return { status: 200, headers: noStore, body: { ok: true, personaId: id, sceneId, ...result },
        change: { summary: remove ? "已从记忆索引移除" : "已修改记忆索引" } };
    } catch (e) {
      return e instanceof SceneError ? error(e.reason === "missing" ? 404 : 400, e.message)
        : error(500, "Failed to commit memory archive edit.");
    }
  });
}

function notes(ctx: OperationContext) {
  const { globalCfg, body, params: { id, noteId } } = ctx;
  const remove = ctx.method === "DELETE", excerpt = body.source === "latest-message";
  if (remove && !SAFE_SEGMENT_RE.test(noteId)) return error(400, "Invalid note id.");
  const fields = remove ? [] : excerpt ? ["source"] : ["title", "content"];
  if (Object.keys(body).some(key => !fields.includes(key))) return error(400, "Invalid note fields.");
  return edit(ctx, "memory", id, () => {
    try {
      if (!personaExists(id, globalCfg.personasDir)) return error(404, `Persona '${id}' not found.`);
      const saved = editPersonaNote(id, globalCfg, remove ? { id: noteId }
        : excerpt ? "consolidate" : { title: body.title, content: body.content });
      if (!saved) return error(409, "暂无可摘录的来信。");
      const summary = remove ? "已删除笔记" : excerpt ? "已摘录最近一条来信" : "已添加笔记";
      return { status: 200, headers: noStore, body: { success: true, persona: saved.persona, ...(remove && { changed: saved.changed }) },
        change: saved.changed ? { summary } : undefined };
    } catch (e) { return error(400, toErrorMessage(e)); }
  });
}

export const memoryRoutes = {
  "POST /personas/:id/notes": { edit: true, handle: notes },
  "DELETE /personas/:id/notes/:noteId": { edit: true, handle: notes },
  "PATCH /personas/:id/memory-index/:sceneId": { edit: true, handle: memoryIndex },
  "DELETE /personas/:id/memory-index/:sceneId": { edit: true, handle: memoryIndex },
} satisfies Routes;
