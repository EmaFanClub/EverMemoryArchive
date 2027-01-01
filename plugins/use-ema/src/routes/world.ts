import { SAFE_SEGMENT_RE } from "@prism-shadow/ema-core/config.js";
import { listPersonaIds, personaExists, personaName, resolveTargetPersonaId } from "@prism-shadow/ema-persona/store.js";
import { bindWorld, configureWorld, installWorld, worldConfiguration, worldConnector } from "@prism-shadow/ema-penguin/project-write.js";
import { worldInput } from "@prism-shadow/ema-world/settings.js";
import { worldApiPrefix } from "../service.js";
import { edit, error, invalid } from "./edits.js";
import type { OperationContext, Routes } from "./types.js";

async function worldConfig({ globalCfg, worldClient, worldPlugins = [], query }: OperationContext) {
  const ids = listPersonaIds(globalCfg.personasDir);
  const { activeWorlds, ...settings } = await worldConfiguration(globalCfg, resolveTargetPersonaId(query.id, ids), worldPlugins, worldClient);
  return { status: 200, body: {
    success: true, installed: globalCfg.world.installed ?? [], worldPlugins, ...settings,
    server: { mode: "plugin-host", apiPrefix: worldApiPrefix, dataDir: globalCfg.world.dataDir, online: !!activeWorlds.length, activeWorlds },
    personas: ids.map(id => ({ id, name: personaName(globalCfg.personasDir, id) })),
  } };
}

function saveWorld(ctx: OperationContext) {
  const { globalCfg: cfg, worldClient: client, worldPlugins } = ctx;
  const { action, connector, personaId, id, config, testConnection } = ctx.body as {
    action?: string; connector?: string; personaId?: string; id?: string; config?: Record<string, unknown>; testConnection?: boolean;
  };
  const key = typeof connector === "string" ? connector.trim() : "";
  if (!SAFE_SEGMENT_RE.test(key)) return error(400, "Invalid world connector identifier.");
  if (config?.defaultPersona !== undefined) return error(400, "请使用独立的绑定选项更改回复伙伴。");
  const current = cfg.world.installed ?? [];

  if (action === "bind") {
    const target = typeof personaId === "string" ? personaId.trim() : undefined;
    if (target === undefined || (target && !SAFE_SEGMENT_RE.test(target))) return invalid();
    return edit(ctx, "world", target, async () => {
      if (target && !personaExists(target, cfg.personasDir)) return error(404, `Persona '${target}' not found.`);
      const { saved, applied } = await bindWorld(cfg.configPath, client, key, target || null);
      if (!saved) return error(409, "默认伙伴设置已变化，请刷新后核对。");
      const summary = target ? "已保存默认伙伴设置" : "已清除默认伙伴设置";
      return { status: 200, change: { summary }, body: {
        success: true, installed: current, boundPersona: target, saved, applied,
        message: summary + (applied ? "，已生效" : "，尚未确认生效"),
      } };
    });
  }

  if (action === "install" || action === "uninstall") {
    const enable = action === "install";
    return edit(ctx, "world", "", async () => {
      const installed = await installWorld(cfg, key, enable, client);
      return { status: 200, change: { summary: enable ? "已添加世界" : "已移除世界" },
        body: { success: true, installed, message: enable ? "已添加外部世界，请完成配置并绑定伴侣" : "已移除该外部世界" } };
    });
  }

  if (ctx.studioEdit && (action !== "configure" || !config)) return invalid();
  const source = worldConnector(key, client, worldPlugins?.find(p => p.worldId === key)?.configFields);
  if (!config && !testConnection) return error(400, "缺少可保存的配置。");
  const input = config && worldInput(source.fields, config, !!source.owner);
  if (config && !input) return error(400, "不支持该配置字段或选项。");
  if (input && !Object.keys(input).length) return error(400, "没有可保存的配置。");
  async function apply() {
    const { saved, result, failure } = await configureWorld(cfg, source, input, testConnection, () => {
      const target = resolveTargetPersonaId(id, cfg.personasDir);
      return target && personaExists(target, cfg.personasDir) ? target : null;
    });
    if (!result) return error(409, "世界配置未保存。");
    if (!result.message && !result.error) {
      if (!testConnection) result.message = "配置已写入 config.toml（重新加载插件后对已启动的世界实例生效）";
      else if (failure !== undefined) result.error = result.message = `世界网关探测失败 (${failure || "连接失败"})`;
      else if (!result.connected) result.error = result.message = `尚未挂载 ${key} 世界，请确认已安装并启用对应的世界插件。`;
      else result.message = saved ? `配置已保存，当前世界网关 (/world/${key}) 连通正常（新参数将在重新加载插件后生效）`
        : `世界网关 (/world/${key}) 连通正常`;
    }
    const summary = result.success === false && result.connected === false ? "世界配置已保存，网关未连接" : "已保存世界配置";
    return { status: 200, body: result, ...(saved && { change: { summary } }) };
  }
  return input ? edit(ctx, "world", "", apply) : apply();
}

export const worldRoutes = {
  "GET /world-config": worldConfig,
  "POST /world-config": { edit: true, handle: saveWorld },
} satisfies Routes;
