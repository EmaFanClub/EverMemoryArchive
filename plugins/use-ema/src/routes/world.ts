import { SAFE_SEGMENT_RE } from "@prism-shadow/ema-core/config.js";
import { listPersonaIds, personaExists, personaName } from "@prism-shadow/ema-persona/store.js";
import { bindWorld } from "@prism-shadow/ema-penguin/project-write.js";
import { worldBindingCandidates } from "@prism-shadow/ema-world/settings.js";
import type { AccessDuration } from "@prism-shadow/ema-world/world-access.js";
import { edit, error, invalid } from "./edits.js";
import type { Operation, Route, Routes } from "./types.js";

const saveBinding: Operation = ctx => {
  const { globalCfg: cfg, worldClient: client, params: { worldId }, body } = ctx;
  if (!SAFE_SEGMENT_RE.test(worldId)) return invalid();
  let personaId: string | null = null;
  if (ctx.method === "PUT") {
    if (typeof body.personaId !== "string" || !SAFE_SEGMENT_RE.test(body.personaId)) return invalid();
    personaId = body.personaId;
  } else if (Object.keys(body).length) return invalid();
  return edit(ctx, "world", personaId ?? "", async () => {
    if (!client?.mounted.get(worldId)?.binding) return error(409, "该世界当前不支持绑定伙伴。");
    if (personaId && !personaExists(personaId, cfg.personasDir)) return error(404, "伙伴不存在。");
    const { saved, applied } = await bindWorld(cfg.configPath, client, worldId, personaId);
    if (!saved) return error(409, "默认伙伴设置已变化，请刷新后核对。");
    const summary = personaId ? "已保存默认伙伴设置" : "已清除默认伙伴设置";
    return { status: 200, change: { summary }, body: {
      success: true, boundPersona: personaId ?? "", saved, applied,
      message: summary + (applied ? "，已生效" : "，尚未确认生效"),
    } };
  });
};

const binding: Route = { access: "project", edit: true, handle: saveBinding };
const access: Route = {
  access: "world", studioOnly: true, maxBytes: 2048,
  async handle({ worldClient, method, params: { requestId }, body }) {
    const service = worldClient?.access, unavailable = error(503, "世界权限服务未就绪。");
    const conflict = error(409, "申请已变化、来源未配置或此项不支持该期限。请刷新后重试。");
    if (!service) return unavailable;
    try {
      if (method === "GET") return { body: { requests: await service.list() } };
      const { state, duration } = body;
      const fields = method === "DELETE" ? [] : state === "granted" ? ["state", "duration"] : ["state"];
      if (Object.keys(body).some(k => !fields.includes(k))) return conflict;
      if (method === "DELETE") await service.decide(requestId, "reset");
      else if (state === "granted") await service.decide(requestId, "allow", duration as AccessDuration);
      else if (state === "denied") await service.decide(requestId, "deny");
      else if (state === "revoked") await service.decide(requestId, "revoke");
      else return conflict;
      return { body: {} };
    } catch { return method === "GET" ? unavailable : conflict; }
  },
};

export const worldRoutes = {
  "GET /worlds"({ globalCfg: cfg, worldClient, worldPlugins }) {
    const worlds = Array.from(worldClient?.mounted ?? [], ([id, mount]) => ({
      id, displayName: worldPlugins?.find(p => p.worldId === id)?.displayName ?? id,
      boundPersona: worldBindingCandidates(cfg, id)[0] ?? "", canBind: mount.binding,
    }));
    const personas = listPersonaIds(cfg.personasDir).map(id => ({ id, name: personaName(cfg.personasDir, id) }));
    return { status: 200, body: { success: true, worlds, personas } };
  },
  "PUT /worlds/:worldId/binding": binding,
  "DELETE /worlds/:worldId/binding": binding,
  "GET /access/worlds": access,
  "PUT /access/worlds/:requestId": access,
  "DELETE /access/worlds/:requestId": access,
} satisfies Routes;
