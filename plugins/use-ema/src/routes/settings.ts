import { readDeviceScreen } from "@prism-shadow/ema-actor/receipts.js";
import { listAvailableChatModels } from "@prism-shadow/ema-penguin/model-catalog.js";
import { loadEmaGlobalConfig } from "@prism-shadow/ema-penguin/project.js";
import { readStudioModel, writeStudioModel } from "@prism-shadow/ema-penguin/studio-store.js";
import { setVoiceService, voiceStatus } from "@prism-shadow/ema-penguin/voice.js";
import { personaExists } from "@prism-shadow/ema-persona/store.js";
import { edit, invalid } from "./edits.js";
import type { Operation, Routes } from "./types.js";

const headers = { "Cache-Control": "no-store" };

const voice: Operation = ctx => {
  const { configPath } = ctx.globalCfg;
  if (ctx.method === "GET") {
    try { return { headers, body: voiceStatus(configPath) }; }
    catch { return { status: 503, headers }; }
  }
  const { action, key, revision } = ctx.body;
  if (ctx.method !== "POST" || (action !== "link" && action !== "unlink"))
    return ctx.studioEdit ? invalid() : { status: 400, headers };
  return edit(ctx, "voice", "", () => {
    try {
      const result = setVoiceService(configPath, action, key, revision);
      if (result.stage !== "saved") return { status: result.stage === "stale" ? 409 : 400, headers };
      const summary = action === "link" ? "已连接语音服务" : "已断开语音服务";
      return { headers, body: result.state, change: { summary } };
    } catch { return { status: 503, headers }; } // No credential, path or provider error in the response.
  });
};

const model: Operation = ctx => {
  const { globalCfg: cfg, method, dataRoot } = ctx;
  const scope = ctx.studio!;
  const { id, provider, model: modelId } = method === "GET" ? ctx.query : ctx.body;
  if (typeof id !== "string" || id !== id.trim() || !personaExists(id, cfg.personasDir))
    return { status: 404, body: { error: "伙伴不存在。" } };
  if (method === "GET") return { headers, body: { ok: true, id, model: readStudioModel(cfg, scope, id) } };
  if (method !== "POST") return { status: 405, body: { error: "GET or POST required." } };
  if (typeof provider !== "string" || typeof modelId !== "string" || !!provider !== !!modelId)
    return { status: 400, body: { error: "请同时选择提供方和对话模型。" } };
  return edit(ctx, "model", id, async () => {
    const model = provider ? { provider, modelId } : null;
    const changed = await writeStudioModel(cfg, scope, id, model, dataRoot, personaExists);
    if (changed === "unavailable") return { status: 400, body: { error: "当前项目没有这个对话模型。" } };
    if (changed === "stale") return { status: 409, body: { error: "伙伴已变化，请重新打开设置。" } };
    return {
      body: { ok: true, id, changed, model },
      change: changed ? { summary: "已修改对话模型" } : undefined,
    };
  });
};

export const settingsRoutes = {
  "* /settings/voice": { access: "admin", studioOnly: true, edit: true, maxBytes: 4096, handle: voice },
  "* /persona/model": { access: "project", studioOnly: true, edit: true, handle: model },
  async "GET /models"({ dataRoot, globalCfg, query }) {
    const catalog = await listAvailableChatModels({ dataRoot }, query.projectId?.trim() || undefined, globalCfg.model);
    return { status: 200, body: { success: true, ...catalog } };
  },
  async "POST /persona/qq-screen"({ globalCfg, body, worldClient, actors }) {
    const read = worldClient && ((uri: string) => worldClient.router.read(uri, { method: "GET" }));
    const screen = await readDeviceScreen("qqbot", () => loadEmaGlobalConfig(globalCfg.configPath), body, read, actors);
    return { status: 200, body: screen };
  },
} satisfies Routes;
