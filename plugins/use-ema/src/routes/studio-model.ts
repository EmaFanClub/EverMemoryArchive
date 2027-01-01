import { existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import type { EmaGlobalConfig } from "@prism-shadow/ema-penguin/project.js";
import type { WorkbenchContext, WorkbenchResponse } from "../shared.js";
import { edit } from "./studio-edits.js";
import { listAvailableChatModels } from "../services/model-catalog.js";
import { personaExists, publishedInstance } from "../services/persona-store.js";
import { studioPartition, withStudioDb, type StudioScope } from "../services/studio-receipts.js";

// Only Studio chat borrows this choice. Never modify the actor's model or project defaults.
export function readStudioModel(cfg: EmaGlobalConfig, scope: StudioScope, id: string) {
  const { file, space } = studioPartition(cfg, scope);
  if (!existsSync(file)) return null;
  const db = new DatabaseSync(file, { readOnly: true, timeout: 2000 });
  try {
    if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='studio_models'").get()) return null;
    const row = db.prepare("SELECT provider, model FROM studio_models WHERE space=? AND persona=? AND instance=?")
      .get(space, id, publishedInstance(cfg.personasDir, id) ?? "");
    return row ? { provider: String(row.provider), modelId: String(row.model) } : null;
  } finally { db.close(); }
}

export async function studioModel(req: WorkbenchContext): Promise<WorkbenchResponse> {
  const { globalCfg: cfg, runtime } = req;
  const scope = req.studio!;
  const body = req.body as { id?: string; provider?: string; model?: string; projectId?: string } | undefined;
  const project = req.method === "GET" ? req.query?.projectId : body?.projectId;
  if (project !== undefined && project !== scope.projectId)
    return { status: 403, body: { error: "当前项目已变化，请重新打开工作台。" } };
  const id = req.method === "GET" ? req.query?.id : body?.id;
  if (typeof id !== "string" || id !== id.trim() || !personaExists(id, cfg.personasDir))
    return { status: 404, body: { error: "伙伴不存在。" } };
  if (req.method === "GET")
    return { status: 200, headers: { "Cache-Control": "no-store" }, body: { ok: true, id, model: readStudioModel(cfg, scope, id) } };
  if (req.method !== "POST") return { status: 405, body: { error: "GET or POST required." } };
  const { provider, model: modelId } = body ?? {};
  if (typeof provider !== "string" || typeof modelId !== "string" || !!provider !== !!modelId)
    return { status: 400, body: { error: "请同时选择提供方和对话模型。" } };
  return edit(req, "model", id, async () => {
    const instance = publishedInstance(cfg.personasDir, id) ?? "";
    if (provider) {
      const { models } = await listAvailableChatModels(runtime, scope.projectId);
      if (!models.some(m => m.provider === provider && m.modelId === modelId))
        return { status: 400, body: { error: "当前项目没有这个对话模型。" } };
      if (!personaExists(id, cfg.personasDir) || (publishedInstance(cfg.personasDir, id) ?? "") !== instance)
        return { status: 409, body: { error: "伙伴已变化，请重新打开设置。" } };
    }
    const changed = withStudioDb(cfg, scope, (db, space) => {
      db.exec(`CREATE TABLE IF NOT EXISTS studio_models (
        space TEXT NOT NULL, persona TEXT NOT NULL, instance TEXT NOT NULL, provider TEXT NOT NULL,
        model TEXT NOT NULL, PRIMARY KEY (space, persona)) STRICT`);
      const result = provider
        ? db.prepare(`INSERT INTO studio_models VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(space,persona) DO UPDATE SET instance=excluded.instance,provider=excluded.provider,model=excluded.model
            WHERE instance!=excluded.instance OR provider!=excluded.provider OR model!=excluded.model`)
          .run(space, id, instance, provider, modelId)
        : db.prepare("DELETE FROM studio_models WHERE space=? AND persona=? AND instance=?").run(space, id, instance);
      return result.changes > 0;
    });
    return {
      body: { ok: true, id, changed, model: provider ? { provider, modelId } : null },
      change: changed ? { summary: "已修改对话模型" } : undefined,
    };
  });
}
