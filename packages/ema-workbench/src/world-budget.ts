import * as path from "node:path";
import { EmaBudgetLedger, type EmaBudgetPolicyConfig } from "@prism-shadow/ema-budget";
import { SAFE_SEGMENT_RE, toErrorMessage } from "@prism-shadow/ema-core/config.js";
import { cardHeader } from "@prism-shadow/ema-persona/card.js";
import { listPersonaIds, personaExists, resolveTargetPersonaId } from "@prism-shadow/ema-persona/store.js";
import { openBudgetLedger } from "@prism-shadow/ema-penguin/meter.js";
import type { WorldSettings } from "@prism-shadow/ema-penguin/project.js";
import { agentWorldSettings, bindWorld, configureWorld, setWorldBinding, updateEmaWorldConfig } from "@prism-shadow/ema-penguin/project-write.js";
import { penguinChannels } from "@prism-shadow/ema-penguin/channel-world.js";
import { setWorldInstalled, splitList, worldBindingCandidates, worldSection } from "@prism-shadow/ema-world/settings.js";
import type { EmaWorldConfigField } from "@prism-shadow/ema-world/world-ipc.js";
import type { WorldContext, WorkbenchRoutes } from "./workbench.js";
import { edit, invalid } from "./edits.js";

type Fields = Record<string, unknown>;

// Penguin Channel is the host's built-in World. Installed Worlds supply their own code.
const channel: WorldSettings = {
  read: cfg => ({ channels: penguinChannels(cfg) }),
  save: (_cfg, input, commit) => commit(section => { section.channels = splitList(input.channels); }),
};
const channelFields: EmaWorldConfigField[] = [{ key: "channels", label: "频道", type: "text" }];
const textList = (value: unknown) => Array.isArray(value) && value.every(item => typeof item === "string");

function publicFields(fields: EmaWorldConfigField[], values: Readonly<Fields>) {
  const visible: Fields = {};
  for (const { key, type } of fields) {
    const value = values[key];
    if (type === "secret") {
      const flag = "has" + key[0].toUpperCase() + key.slice(1);
      visible[flag] = Boolean(values[flag] || value);
    } else if (typeof value === "string" || typeof value === "boolean" || textList(value)) {
      visible[key] = value;
    }
  }
  return visible;
}

function connectorSettings(ctx: WorldContext, id: string) {
  const owner = id === "channel" ? channel : ctx.worldClient?.local?.(id)?.settings;
  const declared = id === "channel" ? channelFields : ctx.worldPlugins?.find(p => p.worldId === id)?.configFields;
  const fields = declared?.every(f => SAFE_SEGMENT_RE.test(f.key) && ["text", "secret", "select", "boolean"].includes(f.type))
    ? declared : [];
  return { owner, fields };
}

async function worldConfig(ctx: WorldContext) {
  const { globalCfg, worldClient: client } = ctx;
  const ids = listPersonaIds(globalCfg.personasDir);
  const personaId = resolveTargetPersonaId(ctx.query.id, ids);
  const activeWorlds = client ? [...client.mounted.keys()] : [];
  const bindings = { ...globalCfg.world.bindings };
  const agent = agentWorldSettings(globalCfg, personaId);

  // The response is a projection of installed contributions, not a dump of config.toml.
  const connectors: Record<string, Fields> = {};
  for (const id of ["channel", ...(ctx.worldPlugins?.map(p => p.worldId) ?? [])]) {
    const { owner, fields } = connectorSettings(ctx, id);
    if (!fields.length) continue;
    const values = owner?.read(globalCfg, agent[id] ?? {}) ?? worldSection(globalCfg, id);
    const view = publicFields(fields, values);
    if (owner?.binding) {
      const bound = worldBindingCandidates(globalCfg, id, undefined, client)[0];
      if (bound) bindings[id] = bound;
      view.defaultPersona = bound ?? "";
    }
    connectors[id] = view;
  }
  const live = await Promise.all(Object.keys(connectors).map(async id => [
    id, client?.mounted.has(id) ? await client.router.read(`/world/${id}/status`).catch(() => null) : null,
  ]));
  return {
    status: 200,
    body: {
      success: true,
      installed: globalCfg.world.installed ?? [],
      server: {
        mode: "plugin-host",
        apiPrefix: ctx.worldApiPrefix,
        dataDir: globalCfg.world.dataDir,
        online: activeWorlds.length > 0,
        activeWorlds,
      },
      worldPlugins: ctx.worldPlugins ?? [],
      bindings,
      personas: ids.map(id => ({ id, name: cardHeader(path.join(globalCfg.personasDir, id)).name })),
      live: Object.fromEntries(live),
      connectors,
    },
  };
}

async function saveWorld(ctx: WorldContext) {
  const { globalCfg, worldClient: client } = ctx;
  const { personasDir } = globalCfg;
  const body = (ctx.body ?? {}) as {
    id?: string; action?: string; connector?: string; personaId?: string;
    config?: Fields; testConnection?: boolean;
  };
  const { action, config } = body;
  const connector = typeof body.connector === "string" ? body.connector.trim() : "";
  if (!SAFE_SEGMENT_RE.test(connector)) return { status: 400, body: { error: "Invalid world connector identifier." } };
  if (config?.defaultPersona !== undefined)
    return { status: 400, body: { error: "请使用独立的绑定选项更改回复伙伴。" } };

  if (action === "bind") {
    const target = typeof body.personaId === "string" ? body.personaId.trim() : undefined;
    if (target === undefined || (target && !SAFE_SEGMENT_RE.test(target))) return invalid();
    return edit(ctx, "world", target, async () => {
      if (target && !personaExists(target, personasDir))
        return { status: 404, body: { error: `Persona '${target}' not found.` } };
      const { saved, applied } = await bindWorld(globalCfg.configPath, client, connector, target || null);
      if (!saved) return { status: 409, body: { error: "默认伙伴设置已变化，请刷新后核对。" } };
      const summary = target ? "已保存默认伙伴设置" : "已清除默认伙伴设置";
      return {
        status: 200, change: { summary },
        body: {
          success: true, installed: globalCfg.world.installed ?? [], boundPersona: target, saved, applied,
          message: summary + (applied ? "，已生效" : "，尚未确认生效"),
        },
      };
    });
  }

  const { owner, fields } = connectorSettings(ctx, connector);
  const router = client?.mounted.has(connector) ? client.router : undefined;
  if (action === "install" || action === "uninstall") {
    const enable = action === "install";
    return edit(ctx, "world", "", async () => {
      const { installed } = updateEmaWorldConfig(globalCfg.configPath, world => {
        setWorldInstalled(world, connector, enable);
        if (!enable) setWorldBinding(world, connector, null, client);
      });
      if (!enable && router) await owner?.disconnect?.(router);
      return {
        status: 200, change: { summary: enable ? "已添加世界" : "已移除世界" },
        body: { success: true, installed, message: enable ? "已添加外部世界，请完成配置并绑定伴侣" : "已移除该外部世界" },
      };
    });
  }

  async function probe(installed: unknown, restartRequired: boolean) {
    let message = restartRequired
      ? "配置已写入 config.toml（重新加载插件后对已启动的世界实例生效）"
      : "仅检测连接，不修改配置";
    if (body.testConnection && !router) message = `尚未挂载 ${connector} 世界，请确认已安装并启用对应的世界插件。`;
    if (body.testConnection && router) {
      try {
        await router.read(`/world/${connector}`, { method: "GET" });
        message = restartRequired
          ? `配置已保存，当前世界网关 (/world/${connector}) 连通正常（新参数将在重新加载插件后生效）`
          : `世界网关 (/world/${connector}) 连通正常`;
      } catch (e) { message = `世界网关探测失败 (${toErrorMessage(e) || "连接失败"})`; }
    }
    return { status: 200, body: { success: true, installed, restartRequired, message } };
  }

  if (ctx.studioEdit && (action !== "configure" || !config)) return invalid();
  if (!config) return body.testConnection ? probe(globalCfg.world.installed ?? [], false)
    : { status: 400, body: { error: "缺少可保存的配置。" } };
  const input: Fields = {};
  for (const [key, value] of Object.entries(config)) {
    const field = fields.find(f => f.key === key);
    const list = owner && field?.type === "text" && textList(value);
    if (!field || (field.type === "boolean" ? typeof value !== "boolean" : typeof value !== "string" && !list) ||
        (field.type === "select" && !field.options?.includes(String(value)))) {
      return { status: 400, body: { error: "不支持该配置字段或选项。" } };
    }
    if (field.type !== "secret" || String(value).trim()) input[key] = value;
  }
  if (!Object.keys(input).length) return { status: 400, body: { error: "没有可保存的配置。" } };
  return edit(ctx, "world", "", async () => {
    let committed: Fields | undefined;
    const commit = (patch: (section: Fields) => void, personal?: Fields) => {
      const persona = personal && resolveTargetPersonaId(body.id, personasDir);
      if (personal && (!persona || !personaExists(persona, personasDir))) throw Error("Persona not found.");
      committed = configureWorld(globalCfg, connector, patch, persona && personal ? { persona, settings: personal } : undefined);
    };
    const result = owner
      ? await owner.save(globalCfg, input, commit, body.testConnection !== false, router)
      : commit(section => Object.assign(section, input));
    if (!committed) return result && result.success === false
      ? { status: 200, body: { ...result, installed: globalCfg.world.installed ?? [] } }
      : { status: 409, body: { error: "世界配置未保存。" } };
    const { installed } = committed;
    const response = result ? { status: 200, body: { ...result, installed } } : await probe(installed, true);
    const summary = result && result.success === false && result.connected === false
      ? "世界配置已保存，网关未连接" : "已保存世界配置";
    return { ...response, change: { summary } };
  });
}

function budget({ query, globalCfg }: WorldContext) {
  const { personasDir } = globalCfg;
  const personaId = resolveTargetPersonaId(query.personaId, personasDir);
  if (personaId && !SAFE_SEGMENT_RE.test(personaId)) return { status: 400, body: { error: "Invalid personaId." } };
  using ledger = (personaId && openBudgetLedger(personaId, personasDir)) || new EmaBudgetLedger(":memory:");
  return { status: 200, body: { ok: true, personaId, summary: ledger.getSummary(globalCfg.budget) } };
}

// A read may pick the only companion. A spending decision must name its owner.
function namedOwner(id: unknown, queryId?: string): id is string {
  return typeof id === "string" && SAFE_SEGMENT_RE.test(id) && (!queryId || queryId === id);
}

function saveBudget(ctx: WorldContext) {
  const { personaId, policy } = (ctx.body ?? {}) as { personaId?: string; policy?: Partial<EmaBudgetPolicyConfig> };
  if (!namedOwner(personaId, ctx.query.personaId) ||
      !policy || typeof policy !== "object" || Array.isArray(policy))
    return { status: 400, body: { error: "personaId and policy required." } };
  return edit(ctx, "budget", personaId, () => {
    using ledger = personaExists(personaId, ctx.globalCfg.personasDir) ? openBudgetLedger(personaId, ctx.globalCfg.personasDir) : null;
    if (!ledger) return { status: 404, body: { error: "Unknown companion." } };
    let changed: boolean;
    try { changed = ledger.updatePolicy(policy); }
    catch { return { status: 400, body: { error: "Invalid budget policy." } }; }
    const summary = ledger.getSummary(ctx.globalCfg.budget);
    return {
      status: 200, body: { ok: true, personaId, changed, policy: summary.policy, summary },
      change: changed ? { summary: "已保存预算设置" } : undefined,
    };
  });
}

export function budgetApproval(ctx: WorldContext, rawId: string) {
  const { decision, personaId = ctx.query.personaId, note } = (ctx.body ?? {}) as {
    decision?: string; personaId?: string; note?: string;
  };
  if (decision !== "approved" && decision !== "denied")
    return { status: 400, body: { error: "decision must be 'approved' or 'denied'." } };
  if (!namedOwner(personaId, ctx.query.personaId))
    return { status: 400, body: { error: "personaId is required." } };
  using ledger = openBudgetLedger(personaId, ctx.globalCfg.personasDir);
  if (!ledger) return { status: 404, body: { error: `Persona "${personaId}" not found.` } };
  const approvalId = decodeURIComponent(rawId);
  const approval = ledger.resolveApproval(approvalId, decision, Date.now(), note);
  if (!approval) return { status: 404, body: { error: `Approval request "${approvalId}" not found.` } };
  return { status: 200, body: { ok: true, personaId, approval, summary: ledger.getSummary(ctx.globalCfg.budget) } };
}

const budgetWrite = { access: "admin", edit: true, handle: saveBudget } as const;
export const worldBudgetRoutes = {
  "GET /world-config": worldConfig,
  "POST /world-config": { edit: true, handle: saveWorld },
  "GET /budget": budget,
  "POST /budget": budgetWrite,
  "PUT /budget": budgetWrite,
} satisfies WorkbenchRoutes;
