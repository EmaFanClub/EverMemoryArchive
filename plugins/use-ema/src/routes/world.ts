import { readDeviceScreen } from "@prism-shadow/ema-actor/receipts.js";
import { SAFE_SEGMENT_RE } from "@prism-shadow/ema-core/config.js";
import { listPersonaIds, personaExists, personaName } from "@prism-shadow/ema-persona/store.js";
import { loadEmaGlobalConfig } from "@prism-shadow/ema-penguin/project.js";
import { bindWorld } from "@prism-shadow/ema-penguin/project-write.js";
import { worldBindingCandidates } from "@prism-shadow/ema-world/settings.js";
import { edit, error, invalid } from "./edits.js";
import type { Operation, Routes } from "./types.js";

const saveBinding: Operation = ctx => {
  const { globalCfg: cfg, worldClient: client, body: { worldId, personaId } } = ctx;
  if (typeof worldId !== "string" || !SAFE_SEGMENT_RE.test(worldId) ||
      typeof personaId !== "string" || (personaId && !SAFE_SEGMENT_RE.test(personaId))) return invalid();
  return edit(ctx, "world", personaId, async () => {
    if (!client?.mounted.get(worldId)?.binding) return error(409, "该世界当前不支持绑定伙伴。");
    if (personaId && !personaExists(personaId, cfg.personasDir)) return error(404, "伙伴不存在。");
    const { saved, applied } = await bindWorld(cfg.configPath, client, worldId, personaId || null);
    if (!saved) return error(409, "默认伙伴设置已变化，请刷新后核对。");
    const summary = personaId ? "已保存默认伙伴设置" : "已清除默认伙伴设置";
    return { status: 200, change: { summary }, body: {
      success: true, boundPersona: personaId, saved, applied,
      message: summary + (applied ? "，已生效" : "，尚未确认生效"),
    } };
  });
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
  "POST /worlds": { access: "project", edit: true, handle: saveBinding },
  async "POST /persona/qq-screen"({ globalCfg, body, worldClient, actors }) {
    const read = worldClient && ((uri: string) => worldClient.router.read(uri, { method: "GET" }));
    const screen = await readDeviceScreen("qqbot", () => loadEmaGlobalConfig(globalCfg.configPath), body, read, actors);
    return { status: 200, body: screen };
  },
} satisfies Routes;
