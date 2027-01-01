import { hash } from "node:crypto";
import { asRecord, SAFE_SEGMENT_RE, toErrorMessage } from "../shared.js";
import type { WorkbenchContext, WorkbenchRoutes } from "./workbench.js";
import { studioActivity, toneSetting } from "./companion-settings.js";
import { listPersonaIds, parsePersonaCard, publishedInstance } from "../personas/persona-store.js";
import { provisionPersona } from "./provision-persona.js";
import { edit } from "./studio-edits.js";

const errors = {
  conflict: "这个标识属于另一次创建或已有 Agent，请核对角色 ID。",
  registration_unknown: "未收到匹配的创建回执。请先在 Penguin 核对 Agent，未发布角色。",
  registration_pending: "角色草稿已保存，Penguin 未确认注册。请检查连接和权限后重试原请求。",
  sync_pending: "Penguin 已确认注册，角色同步未完成。请重试原请求。",
};

function publish(ctx: WorkbenchContext, source: "draft" | "card") {
  const { globalCfg, runtime: { actors, dataRoot, builtinPersonas } } = ctx;
  const fields = asRecord(ctx.body);
  return edit(ctx, "create", "", async () => {
    try {
      let card;
      if (source === "card") {
        const cardId = fields.cardId || fields.id;
        if (typeof cardId !== "string" || !cardId.trim())
          return { status: 400, body: { error: "Missing required 'cardId' parameter." } };
        if (fields.targetId !== undefined && typeof fields.targetId !== "string")
          return { status: 400, body: { error: "Invalid targetId." } };
        card = parsePersonaCard(cardId, builtinPersonas, fields.targetId);
      }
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
      // This receipt reports what was published. Loading optional history or
      // training output belongs to GET /persona, not a second creation check.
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
      return { status, body: { error } };
    }
  });
}

// Revisions bind one view to the original published instance, not just its folder.
function setting(ctx: WorkbenchContext, kind: "tone" | "activity") {
  const { method, query, globalCfg: cfg, personasDir, runtime } = ctx;
  const fail = (status: number, stage = "invalid_request") => ({ status, body: { ok: false, stage } });
  if (method !== "GET" && method !== "POST") return fail(405);
  const read = method === "GET";
  const fields = asRecord(ctx.body);
  const id = read ? query.id : fields.id;
  if (typeof id !== "string" || !SAFE_SEGMENT_RE.test(id)) return fail(400);
  if (!read && (fields.confirm !== true || typeof fields.revision !== "string")) return fail(400);
  const only = (key: string) => Object.keys(fields).every(k => ["id", "revision", "confirm", key].includes(k));
  const apply = async () => {
    const headers = { "Cache-Control": "no-store" };
    try {
      if (!listPersonaIds(personasDir).includes(id)) return fail(404, "unmanaged");
      const instance = publishedInstance(personasDir, id);
      if (!instance) return fail(409, "unmanaged");
      const revision = (value: unknown) => hash("sha256", JSON.stringify([`/persona/${kind}`, id, instance, value]));
      if (kind === "tone") {
        const tts = ctx.getTtsSynthesizer?.();
        const before = toneSetting(cfg, id, tts);
        if (!("selected" in before)) return fail(409, before.stage);
        const rev = revision(before.selected);
        if (read) return { status: 200, headers, body: { ...before, revision: rev } };
        if (fields.revision !== rev) return fail(409, "stale");
        const tone = only("inherit") && fields.inherit === true ? { inherit: true as const } :
          only("voice_id") && typeof fields.voice_id === "string" ? { voice_id: fields.voice_id } : undefined;
        if (!tone) return fail(400);
        const saved = toneSetting(cfg, id, tts, tone);
        if (!saved.ok) return fail(400, saved.stage);
        return {
          status: 200, body: { ok: true, id, stage: saved.stage },
          change: saved.stage === "unchanged" ? undefined : { summary: "已修改音色" },
        };
      }
      if (!runtime.actors?.setEnabled) return fail(503, "host_missing");
      const activity = studioActivity(runtime.actors, id);
      if (!activity) return fail(409, "unmanaged");
      const activityRevision = ({ state, version }: typeof activity.current) => revision(version ? [state, version] : state);
      const rev = activityRevision(activity.current);
      const { state } = activity.current;
      if (read) return { status: 200, headers, body: { ok: true, id, stage: "status", state, revision: rev,
        ...(state === "offline" && { reason: activity.reason }) } };
      if (fields.revision !== rev) return fail(409, "stale");
      if (!only("enabled") || typeof fields.enabled !== "boolean") return fail(400);
      const saved = await activity.change(fields.enabled);
      if (!saved) return fail(409, "unmanaged");
      if (!saved.ok) return { status: 503, body: { ok: false, stage: saved.actor.state, reason: saved.reason } };
      return {
        status: 200, body: { ok: true, id, stage: saved.unchanged ? "unchanged" : saved.actor.state,
          revision: activityRevision(saved.actor) },
        change: saved.unchanged ? undefined : { summary: fields.enabled ? "已开启自主活动" : "已暂停自主活动" },
      };
    } catch {
      return fail(503, "unavailable");
    }
  };
  return read ? apply() : edit(ctx, kind, id, apply);
}

export const provisionRoutes = {
  "POST /persona/create": { access: "project", edit: true, handle: ctx => publish(ctx, "draft") },
  "POST /persona/import": { access: "project", edit: true, handle: ctx => publish(ctx, "card") },
  "* /persona/tone": { access: "project", studioOnly: true, edit: true, handle: ctx => setting(ctx, "tone") },
  "* /persona/activity": { access: "project", studioOnly: true, edit: true, handle: ctx => setting(ctx, "activity") },
} satisfies WorkbenchRoutes;
