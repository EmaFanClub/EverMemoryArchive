import { studioActivity } from "@prism-shadow/ema-actor/provision.js";
import { readStudioModel, writeStudioModel } from "@prism-shadow/ema-penguin/studio-store.js";
import { toneSetting } from "@prism-shadow/ema-penguin/voice.js";
import { findPersonaId, personaExists } from "@prism-shadow/ema-persona/store.js";
import { edit, error } from "./edits.js";
import type { OperationContext, Routes } from "./types.js";

const snapshot = (body: unknown) => ({ headers: { "Cache-Control": "no-store" }, body });

function chatModel(ctx: OperationContext) {
  const { params: { id }, globalCfg: cfg, body: { provider, modelId }, method } = ctx;
  const scope = ctx.studio!;
  if (!personaExists(id, cfg.personasDir)) return error(404, "伙伴不存在。");
  if (method === "GET") return snapshot({ ok: true, id, model: readStudioModel(cfg, scope, id) });
  const model = typeof provider === "string" && provider && typeof modelId === "string" && modelId ? { provider, modelId } : null;
  if (method === "PUT" ? !model : Object.keys(ctx.body).some(k => k !== "projectId"))
    return error(400, "请同时选择提供方和对话模型。");
  return edit(ctx, "model", id, async () => {
    const changed = await writeStudioModel(cfg, scope, id, model, ctx.dataRoot, personaExists);
    if (changed === "unavailable") return error(400, "当前项目没有这个对话模型。");
    if (changed === "stale") return error(409, "伙伴已变化，请重新打开设置。");
    return { body: { ok: true, id, changed, model }, change: changed ? { summary: "已修改对话模型" } : undefined };
  });
}

function confirmed(ctx: OperationContext, action: "tone" | "activity", summary: string,
  run: (id: string, revision?: string) => ReturnType<typeof toneSetting> | ReturnType<typeof studioActivity>) {
  const { params: { id }, method, body: { confirm, revision, ...fields } } = ctx;
  const fail = (status: number, stage = "invalid_request") => ({ status, body: { ok: false, stage } });
  const expected = method === "PUT" && typeof revision === "string" ? revision : undefined;
  if (method === "PUT" && (confirm !== true || expected === undefined || Object.keys(fields).length !== 1)) return fail(400);
  const apply = async () => {
    try {
      if (!findPersonaId(id, ctx.globalCfg.personasDir)) return fail(404, "unmanaged");
      const result = await run(id, expected), { stage } = result;
      if (!result.ok) {
        if ("reason" in result) return { status: 503, body: result };
        if (stage === "stale" || stage === "unmanaged") return fail(409, stage);
        return fail(stage === "host_missing" ? 503 : 400, stage);
      }
      if (method === "GET") return snapshot(result);
      return { body: action === "tone" ? { ok: true, id, stage } : result, change: stage === "unchanged" ? undefined : { summary } };
    } catch { return fail(503, "unavailable"); }
  };
  return method === "GET" ? apply() : edit(ctx, action, id, apply);
}

function voice(ctx: OperationContext) {
  const { inherit, voice_id } = ctx.body;
  return confirmed(ctx, "tone", "已修改音色", (id, revision) => toneSetting(ctx.globalCfg, id, ctx.getTtsSynthesizer?.(),
    inherit === true ? null : typeof voice_id === "string" ? voice_id : undefined, { revision }));
}

function activity(ctx: OperationContext) {
  const { enabled } = ctx.body;
  return confirmed(ctx, "activity", enabled ? "已开启自主活动" : "已暂停自主活动",
    (id, revision) => studioActivity(ctx.actors, ctx.globalCfg, id, revision, typeof enabled === "boolean" ? enabled : undefined));
}

const studio = { access: "project", studioOnly: true } as const;
const save = { ...studio, edit: true };
export const preferenceRoutes = {
  "GET /studio/personas/:id/model": { ...studio, handle: chatModel },
  "PUT /studio/personas/:id/model": { ...save, handle: chatModel },
  "DELETE /studio/personas/:id/model": { ...save, handle: chatModel },
  "GET /personas/:id/voice": { ...studio, handle: voice },
  "PUT /personas/:id/voice": { ...save, handle: voice },
  "GET /actors/:id/activity": { ...studio, handle: activity },
  "PUT /actors/:id/activity": { ...save, handle: activity },
} satisfies Routes;
