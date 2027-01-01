import { toErrorMessage } from "@prism-shadow/ema-core/config.js";
import { provisionPersona } from "@prism-shadow/ema-actor/provision.js";
import { profileChange, type ProfileEdit } from "@prism-shadow/ema-persona/card.js";
import {
  getPersona, listPersonaCards, listPersonas, parsePersonaCard, updatePersonaAvatar, updatePersonaProfile,
} from "@prism-shadow/ema-persona/store.js";
import type { OperationContext, Routes } from "./types.js";
import { edit, error, invalid } from "./edits.js";

function saveProfile(ctx: OperationContext) {
  const { id } = ctx.params;
  const input = ctx.body as ProfileEdit;
  return edit(ctx, "persona", id, () => {
    if (ctx.studioEdit) {
      const fields = (["displayName", "owner"] as const).filter(key => input[key] !== undefined);
      if (Object.keys(input).some(key => !["expected", "displayName", "owner"].includes(key)) ||
          fields.some(key => typeof input[key] !== "string") ||
          !fields.some(key => input[key] !== input.expected?.[key])) return invalid();
      if (fields.some(key => typeof input.expected?.[key] !== "string"))
        return error(409, "请先核对当前资料。");
    }
    try {
      const result = updatePersonaProfile({ ...input, id }, ctx.globalCfg.personasDir, ctx.globalCfg);
      if (!result.success) return { status: 409, body: result };
      const { before, ...body } = result;
      return { status: 200, body, change: profileChange(before, body.persona.profile) };
    } catch (err) {
      const message = toErrorMessage(err);
      return error(message.includes("not found") ? 404 : 400, message);
    }
  });
}

function saveAvatar(ctx: OperationContext) {
  const { id } = ctx.params;
  const { dataUrl } = ctx.body;
  if (typeof dataUrl !== "string" || !dataUrl) return error(400, "Missing required 'dataUrl' parameter.");
  return edit(ctx, "persona", id, () => {
    try {
      const body = updatePersonaAvatar(id, dataUrl, ctx.globalCfg.personasDir);
      return { status: 200, body, change: { summary: "已修改头像" } };
    } catch (err) { return error(400, toErrorMessage(err)); }
  });
}

const errors = {
  conflict: "这个标识属于另一次创建或已有 Agent，请核对角色 ID。",
  registration_unknown: "未收到匹配的创建回执。请先在 Penguin 核对 Agent，未发布角色。",
  registration_pending: "角色草稿已保存，Penguin 未确认注册。请检查连接和权限后重试原请求。",
  sync_pending: "Penguin 已确认注册，角色同步未完成。请重试原请求。",
};

function publish(ctx: OperationContext) {
  const { globalCfg, actors, dataRoot, builtinPersonas, body: fields } = ctx;
  return edit(ctx, "create", "", async () => {
    try {
      const fromCard = "cardId" in fields;
      if (fromCard && (Object.keys(fields).some(key => !["id", "cardId", "projectId"].includes(key)) ||
          (typeof fields.id === "string" && !fields.id.trim()))) return invalid();
      const card = fromCard ? parsePersonaCard(fields.cardId, builtinPersonas, fields.id) : undefined;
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
      const message = toErrorMessage(err);
      return error(message.includes("not found") ? 404 : message.includes("already exists") ? 409 : 400, message);
    }
  });
}

export const personaRoutes = {
  "GET /persona-cards": ({ globalCfg, builtinPersonas }) => ({
    status: 200, body: { cards: listPersonaCards(globalCfg.personasDir, builtinPersonas) },
  }),
  "GET /personas": ({ globalCfg }) => ({ status: 200, body: { personas: listPersonas(globalCfg.personasDir) } }),
  "POST /personas": { access: "project", edit: true, handle: publish },
  "GET /personas/:id"({ params: { id }, globalCfg }) {
    try {
      const persona = getPersona(id, globalCfg.personasDir, globalCfg);
      return persona ? { status: 200, body: { success: true, persona } } : error(404, `Persona '${id}' not found.`);
    } catch (err) { return error(400, toErrorMessage(err)); }
  },
  "PATCH /personas/:id": { edit: true, handle: saveProfile },
  "PUT /personas/:id/avatar": { edit: true, handle: saveAvatar },
} satisfies Routes;
