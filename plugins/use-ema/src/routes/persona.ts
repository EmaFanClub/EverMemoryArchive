import { SAFE_SEGMENT_RE, toErrorMessage } from "@prism-shadow/ema-core/config.js";
import { provisionPersona, studioActivity } from "@prism-shadow/ema-actor/provision.js";
import { readStudioModel, writeStudioModel } from "@prism-shadow/ema-penguin/studio-store.js";
import { toneSetting } from "@prism-shadow/ema-penguin/voice.js";
import { profileChange, type ProfileEdit } from "@prism-shadow/ema-persona/card.js";
import {
  findPersonaId, getPersona, listPersonaCards, listPersonas, parsePersonaCard, personaExists, resolveTargetPersonaId,
  trainPersona, updatePersonaAvatar, updatePersonaProfile,
} from "@prism-shadow/ema-persona/store.js";
import type { OperationContext, Routes, WorkbenchResponse } from "./types.js";
import { edit, invalid } from "./edits.js";

const missingId = "Missing required 'id' parameter.";
const problem = (error: unknown, status = 400): WorkbenchResponse => ({ status, body: { error: toErrorMessage(error) } });

function saveProfile(ctx: OperationContext) {
  const input = ctx.body as ProfileEdit;
  if (!input.id) return problem(missingId);
  return edit(ctx, "persona", input.id, () => {
    if (ctx.studioEdit) {
      const fields = (["displayName", "owner"] as const).filter(key => input[key] !== undefined);
      if (Object.keys(input).some(key => !["id", "expected", "displayName", "owner"].includes(key)) ||
          fields.some(key => typeof input[key] !== "string") ||
          !fields.some(key => input[key] !== input.expected?.[key])) return invalid();
      if (fields.some(key => typeof input.expected?.[key] !== "string"))
        return problem("请先核对当前资料。", 409);
    }
    try {
      const result = updatePersonaProfile(input, ctx.globalCfg.personasDir, ctx.globalCfg);
      if (!result.success) return { status: 409, body: result };
      const { before, ...body } = result;
      return { status: 200, body, change: profileChange(before, body.persona.profile) };
    } catch (err) {
      return problem(err, toErrorMessage(err).includes("not found") ? 404 : 400);
    }
  });
}

function saveAvatar(ctx: OperationContext) {
  const { id, dataUrl } = ctx.body as { id?: string; dataUrl?: string };
  if (!id || !dataUrl) return problem("Missing required 'id' or 'dataUrl' parameter.");
  return edit(ctx, "persona", id, () => {
    try {
      const body = updatePersonaAvatar(id, dataUrl, ctx.globalCfg.personasDir);
      return { status: 200, body, change: { summary: "已修改头像" } };
    } catch (err) { return problem(err); }
  });
}

const errors = {
  conflict: "这个标识属于另一次创建或已有 Agent，请核对角色 ID。",
  registration_unknown: "未收到匹配的创建回执。请先在 Penguin 核对 Agent，未发布角色。",
  registration_pending: "角色草稿已保存，Penguin 未确认注册。请检查连接和权限后重试原请求。",
  sync_pending: "Penguin 已确认注册，角色同步未完成。请重试原请求。",
};

function publish(ctx: OperationContext, source: "draft" | "card") {
  const { globalCfg, actors, dataRoot, builtinPersonas, body: fields } = ctx;
  return edit(ctx, "create", "", async () => {
    try {
      const card = source === "card"
        ? parsePersonaCard(fields.cardId || fields.id, builtinPersonas, fields.targetId)
        : undefined;
      const result = await provisionPersona(fields, globalCfg, { dataRoot, actors, card });
      const { id, stage } = result;
      if (!("actor" in result)) {
        const { agentId, retryable, upstreamStatus } = result;
        return {
          status: retryable ? 503 : stage === "registration_pending" ? 424 : 409,
          body: { success: false, stage, id, agentId, retryable, upstreamStatus, error: errors[result.stage] },
        };
      }
      const { actor, replayed } = result;
      if (!result.ok) return { status: 503, body: { success: false, stage, replayed, actor } };
      const persona = { id, agentId: result.agentId, path: result.path };
      return {
        status: 200,
        body: { success: true, stage, replayed, actor, persona, syncResult: result.syncResult,
          ...(card && { id, importedFrom: card.importedFrom }) },
        change: replayed ? undefined : { id, name: result.name, summary: card ? "已从伙伴卡创建伙伴" : "已创建伙伴" },
      };
    } catch (err) {
      const error = toErrorMessage(err);
      const status = source === "draft" ? 400 : error.includes("not found") ? 404 : error.includes("already exists") ? 409 : 400;
      return problem(error, status);
    }
  });
}

function chatModel(ctx: OperationContext) {
  const { globalCfg: cfg, method, dataRoot } = ctx;
  const scope = ctx.studio!;
  const { id, provider, model: modelId } = method === "GET" ? ctx.query : ctx.body;
  if (typeof id !== "string" || id !== id.trim() || !personaExists(id, cfg.personasDir))
    return problem("伙伴不存在。", 404);
  if (method === "GET") return {
    headers: { "Cache-Control": "no-store" }, body: { ok: true, id, model: readStudioModel(cfg, scope, id) },
  };
  if (method !== "POST") return problem("GET or POST required.", 405);
  if (typeof provider !== "string" || typeof modelId !== "string" || !!provider !== !!modelId)
    return problem("请同时选择提供方和对话模型。");
  return edit(ctx, "model", id, async () => {
    const model = provider ? { provider, modelId } : null;
    const changed = await writeStudioModel(cfg, scope, id, model, dataRoot, personaExists);
    if (changed === "unavailable") return problem("当前项目没有这个对话模型。");
    if (changed === "stale") return problem("伙伴已变化，请重新打开设置。", 409);
    return {
      body: { ok: true, id, changed, model },
      change: changed ? { summary: "已修改对话模型" } : undefined,
    };
  });
}

function setting(ctx: OperationContext, kind: "tone" | "activity") {
  const { method, query, globalCfg: cfg } = ctx;
  const fail = (status: number, stage = "invalid_request") => ({ status, body: { ok: false, stage } });
  if (method !== "GET" && method !== "POST") return fail(405);
  const read = method === "GET";
  const fields: Record<string, unknown> = read ? {} : ctx.body;
  const id = read ? query.id : fields.id;
  if (typeof id !== "string" || !SAFE_SEGMENT_RE.test(id)) return fail(400);
  const revision = typeof fields.revision === "string" ? fields.revision : undefined;
  if (!read && (fields.confirm !== true || revision === undefined)) return fail(400);
  const keys = Object.keys(fields).filter(k => !["id", "revision", "confirm"].includes(k));
  const key = keys.length === 1 ? keys[0] : undefined;
  const apply = async () => {
    try {
      if (!findPersonaId(id, cfg.personasDir)) return fail(404, "unmanaged");
      const enabled = kind === "activity" && key === "enabled" && typeof fields.enabled === "boolean" ? fields.enabled : undefined;
      const result = kind === "tone"
        ? toneSetting(cfg, id, ctx.getTtsSynthesizer?.(),
            key === "inherit" && fields.inherit === true ? null :
            key === "voice_id" && typeof fields.voice_id === "string" ? fields.voice_id : undefined, { revision })
        : await studioActivity(ctx.actors, cfg, id, revision, enabled);
      const { stage } = result;
      if (!result.ok) {
        if ("reason" in result) return { status: 503, body: result };
        if (stage === "stale" || stage === "unmanaged") return fail(409, stage);
        return fail(stage === "host_missing" ? 503 : 400, stage);
      }
      if (read) return { status: 200, headers: { "Cache-Control": "no-store" }, body: result };
      const summary = kind === "tone" ? "已修改音色" : enabled ? "已开启自主活动" : "已暂停自主活动";
      return {
        status: 200, body: kind === "tone" ? { ok: true, id, stage } : result,
        change: stage === "unchanged" ? undefined : { summary },
      };
    } catch {
      return fail(503, "unavailable");
    }
  };
  return read ? apply() : edit(ctx, kind, id, apply);
}

const studioAction = { access: "project", studioOnly: true, edit: true } as const;

export const personaRoutes = {
  "GET /persona-cards": ({ globalCfg, builtinPersonas }) => ({
    status: 200, body: { cards: listPersonaCards(globalCfg.personasDir, builtinPersonas) },
  }),
  "GET /personas": ({ globalCfg }) => ({ status: 200, body: { personas: listPersonas(globalCfg.personasDir) } }),
  "GET /persona"({ query, globalCfg }) {
    const id = resolveTargetPersonaId(query.id, globalCfg.personasDir);
    if (!id) return problem("No persona found. Import a character card or create one in Step 1.", 404);
    try {
      const persona = getPersona(id, globalCfg.personasDir, globalCfg);
      return persona ? { status: 200, body: { success: true, persona } } : problem(`Persona '${id}' not found.`, 404);
    } catch (err) { return problem(err); }
  },
  "POST /persona/profile": { edit: true, handle: saveProfile },
  "POST /persona/avatar": { edit: true, handle: saveAvatar },
  "POST /persona/create": { access: "project", edit: true, handle: ctx => publish(ctx, "draft") },
  "POST /persona/import": { access: "project", edit: true, handle: ctx => publish(ctx, "card") },
  "* /persona/model": { ...studioAction, handle: chatModel },
  "* /persona/tone": { ...studioAction, handle: ctx => setting(ctx, "tone") },
  "* /persona/activity": { ...studioAction, handle: ctx => setting(ctx, "activity") },
  "POST /persona/train"({ body, globalCfg }) {
    const id = resolveTargetPersonaId(body.id as string | undefined, globalCfg.personasDir);
    if (!id) return problem(missingId);
    try { return { status: 200, body: trainPersona(id, globalCfg.personasDir, globalCfg) }; }
    catch (err) { return problem(err); }
  },
} satisfies Routes;
