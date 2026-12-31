import * as fs from "node:fs";
import * as path from "node:path";
import { parse as parseToml, stringify as stringifyToml } from "smol-toml";
import { EmaBudgetLedger } from "@prism-shadow/ema-budget";
import { loadEmaGlobalConfig, type EmaGlobalConfig } from "@prism-shadow/ema-penguin/project.js";
import { updateEmaWorldConfig } from "@prism-shadow/ema-penguin/project-write.js";
import { penguinChannels } from "@prism-shadow/ema-penguin/channel-world.js";
import { splitList, worldSection } from "@prism-shadow/ema-world/settings.js";
import { validateBudgetPolicyConfig, type EmaBudgetPolicyConfig } from "@prism-shadow/ema-budget/pricing-policy.js";
import {
  SAFE_SEGMENT_RE,
  assertSafeId,
  getAgentStateDir,
  toErrorMessage,
  warnNonFatal,
  type UseEmaRuntimeOptions,
  type WorkbenchRequest,
  type WorkbenchResponse,
} from "../shared.js";
import { getOrCreateBudgetLedgerForPersona } from "../services/budget-ledger.js";
import { bindWorld, setWorldBinding, worldBindingCandidates } from "../services/world-binding.js";
import type { EmaWorldConfigField, WorldSettings } from "../world-contract.js";
import { listPersonas, personaExists, resolveTargetPersonaId } from "../services/persona-store.js";

export interface WorldBudgetRouteContext {
  req: WorkbenchRequest;
  routePath: string;
  personasDir: string;
  globalCfg: EmaGlobalConfig;
  runtime?: UseEmaRuntimeOptions;
}

// The persisted list (including per-persona installs from earlier releases)
// is a configuration choice, not evidence that an adapter is running.
function savedWorlds(configPath: string) {
  const { world } = parseToml(fs.readFileSync(configPath, "utf-8")) as {
    world?: { installed?: unknown; installed_by_persona?: unknown };
  };
  const installed = new Set(Array.isArray(world?.installed) ? world.installed.map(String).filter(Boolean) : []);
  if (world?.installed_by_persona && typeof world.installed_by_persona === "object") {
    for (const list of Object.values(world.installed_by_persona)) {
      if (!Array.isArray(list)) continue;
      for (const item of list) if (typeof item === "string" && item.trim()) installed.add(item.trim());
    }
  }
  return [...installed];
}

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

export async function handleWorldAndBudgetRoute(
  ctx: WorldBudgetRouteContext,
): Promise<WorkbenchResponse | null> {
  const { req, routePath, personasDir, globalCfg, runtime } = ctx;

  const client = runtime?.worldClient;

  const settings = (id: string) => id === "channel" ? channel : client?.local?.(id)?.settings;
  const fieldsFor = (id: string) => {
    const fields = id === "channel" ? channelFields : runtime?.worldPlugins?.find(p => p.worldId === id)?.configFields;
    return fields?.every(f => SAFE_SEGMENT_RE.test(f.key) && ["text", "secret", "select", "boolean"].includes(f.type)) ? fields : [];
  };
  if (req.method === "GET" && routePath === "/world-config") {
    const personaId = resolveTargetPersonaId(req.query?.id, personasDir);
    const activeWorlds = client ? [...client.mounted.keys()] : [];
    const installed = savedWorlds(globalCfg.configPath);
    const bindings = { ...globalCfg.world.bindings };
    let agent: Record<string, Fields> = {};
    if (personaId && SAFE_SEGMENT_RE.test(personaId)) {
      const file = path.join(getAgentStateDir(personaId, globalCfg), "config.toml");
      if (fs.existsSync(file)) {
        try { agent = (parseToml(fs.readFileSync(file, "utf8")).world ?? {}) as typeof agent; }
        catch (err) { warnNonFatal("routes:world-budget", err); }
      }
    }

    // The response is a projection of installed contributions, not a dump of config.toml.
    const connectors: Record<string, Fields> = {};
    for (const id of ["channel", ...(runtime?.worldPlugins?.map(p => p.worldId) ?? [])]) {
      const fields = fieldsFor(id);
      if (!fields.length) continue;
      const owner = settings(id);
      const values = owner?.read(globalCfg, agent[id] ?? {}) ?? worldSection(globalCfg, id);
      const view = publicFields(fields, values);
      if (owner?.binding) {
        const bound = worldBindingCandidates(globalCfg, id, undefined, client)[0];
        if (bound) bindings[id] = bound;
        view.defaultPersona = bound ?? "";
      }
      connectors[id] = view;
    }
    const live = await Promise.all(Object.keys(connectors).map(async id => {
      const status = client?.mounted.has(id) ? await client.router.read(`/world/${id}/status`).catch(() => null) : null;
      return [id, status];
    }));
    return {
      status: 200,
      body: {
        success: true,
        installed,
        server: {
          mode: "plugin-host",
          apiPrefix: "/api/plugins/@penguinharness/use-ema/world",
          dataDir: globalCfg.world.dataDir,
          online: activeWorlds.length > 0,
          activeWorlds,
        },
        worldPlugins: runtime?.worldPlugins ?? [],
        bindings,
        personas: listPersonas(personasDir).map(p => ({ id: p.id, name: p.name || p.id })),
        live: Object.fromEntries(live),
        connectors,
      },
    };
  }

  if (req.method === "POST" && routePath === "/world-config") {
    const body = (req.body ?? {}) as {
      id?: string; action?: string; connector?: string; personaId?: string;
      config?: Record<string, unknown>; testConnection?: boolean;
    };
    const connector = typeof body.connector === "string" ? body.connector.trim() : "";
    if (body.connector !== undefined && !SAFE_SEGMENT_RE.test(connector)) {
      return { status: 400, body: { error: "Invalid world connector identifier." } };
    }
    const { config } = body;
    if (config?.defaultPersona !== undefined) {
      return { status: 400, body: { error: "请使用独立的绑定选项更改回复伙伴。" } };
    }
    let currentInstalled: string[];
    try {
      currentInstalled = savedWorlds(globalCfg.configPath);
    } catch (err) {
      return { status: 500, body: { error: `Failed to read config.toml: ${toErrorMessage(err)}` } };
    }
    const owner = settings(connector);
    const router = client?.mounted.has(connector) ? client.router : undefined;
    if (body.action === "uninstall" && connector) {
      const installed = currentInstalled.filter(c => c !== connector);
      updateEmaWorldConfig(globalCfg.configPath, world => {
        world.installed = installed;
        if (world.installed_by_persona && typeof world.installed_by_persona === "object") {
          for (const [id, list] of Object.entries(world.installed_by_persona)) {
            if (Array.isArray(list)) (world.installed_by_persona as Record<string, unknown>)[id] = list.filter(c => c !== connector);
          }
        }
        setWorldBinding(world, connector, null, client);
      });
      if (router) await owner?.disconnect?.(router);
      return { status: 200, body: { success: true, installed, message: "已移除该外部世界" } };
    }

    if (body.action === "bind" && connector) {
      let targetPersona = "";
      if (typeof body.personaId === "string" && body.personaId.trim()) {
        try {
          targetPersona = assertSafeId(body.personaId.trim(), "persona id");
        } catch (err: unknown) {
          return { status: 400, body: { error: toErrorMessage(err) } };
        }
        if (!personaExists(targetPersona, personasDir)) {
          return { status: 404, body: { error: `Persona '${targetPersona}' not found.` } };
        }
      }
      const { after, saved, applied } = await bindWorld(globalCfg.configPath, client, connector, targetPersona || null);
      if (!saved) return { status: 409, body: { error: "默认伙伴设置已变化，请刷新后核对。" } };
      const setting = targetPersona ? "已保存默认伙伴设置" : "已清除默认伙伴设置";
      return {
        status: 200,
        body: {
          success: true,
          installed: currentInstalled,
          boundPersona: after.saved ?? "",
          saved,
          applied,
          message: setting + (applied ? "，已生效" : "，尚未确认生效"),
        },
      };
    }

    if (connector && !currentInstalled.includes(connector)) {
      currentInstalled.push(connector);
    }

    if (body.action === "install") {
      updateEmaWorldConfig(globalCfg.configPath, world => { world.installed = currentInstalled; });
      return { status: 200, body: {
        success: true, installed: currentInstalled, message: "已添加外部世界，请完成配置并绑定伴侣",
      }};
    }

    if (config) {
      const fields = fieldsFor(connector);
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
      const commit = (patch: (section: Fields) => void, personal?: Fields) => {
        const id = personal && resolveTargetPersonaId(body.id, personasDir);
        if (personal && (!id || !SAFE_SEGMENT_RE.test(id) || !personaExists(id, personasDir))) throw Error("Persona not found.");
        updateEmaWorldConfig(globalCfg.configPath, world => {
          const old = world[connector];
          const section: Fields = old && typeof old === "object" ? { ...old } : {};
          patch(section);
          world[connector] = section;
          world.installed = currentInstalled;
        });
        if (id && personal) {
          const dir = getAgentStateDir(id, globalCfg);
          fs.mkdirSync(dir, { recursive: true });
          const file = path.join(dir, "config.toml");
          if (fs.existsSync(file)) updateEmaWorldConfig(file, world => { world[connector] = personal; });
          else fs.writeFileSync(file, stringifyToml({ world: { [connector]: personal } }), { flag: "wx", mode: 0o600 });
        }
      };
      if (owner) {
        const result = await owner.save(globalCfg, input, commit, body.testConnection !== false, router);
        if (result) return { status: 200, body: { ...result, installed: currentInstalled } };
      } else commit(section => Object.assign(section, input));
    } else if (!body.testConnection || !connector) {
      return { status: 400, body: { error: "缺少可保存的配置。" } };
    }
    const configUpdated = Boolean(config);
    let probeMessage = configUpdated
      ? "配置已写入 config.toml（重新加载插件后对已启动的世界实例生效）"
      : "仅检测连接，不修改配置";
    if (body.testConnection) {
      const targetWorld = connector;
      if (!client?.mounted.has(targetWorld)) {
        probeMessage = `尚未挂载 ${targetWorld} 世界插件（请在 Penguin 插件市场安装并启用 @penguinharness/ema-world-${targetWorld}）`;
      } else {
        try {
          await client.router.read(`/world/${targetWorld}`, { method: "GET" });
          probeMessage = configUpdated
            ? `配置已保存，当前世界网关 (/world/${targetWorld}) 连通正常（新参数将在重新加载插件后生效）`
            : `世界网关 (/world/${targetWorld}) 连通正常`;
        } catch (e: unknown) {
          probeMessage = `世界网关探测失败 (${(toErrorMessage(e) || "连接失败")})`;
        }
      }
    }

    return {
      status: 200,
      body: {
        success: true,
        installed: currentInstalled,
        restartRequired: configUpdated,
        message: probeMessage,
      },
    };
  }

  // ---- Dual-Track Budget & Multimodal Sense Authorization API ----
  if (routePath === "/budget" && req.method === "GET") {
    const rawPid = resolveTargetPersonaId(req.query?.personaId, personasDir);
    let safePid = "";
    try {
      safePid = rawPid ? assertSafeId(rawPid, "personaId") : "";
    } catch {
      return { status: 400, body: { error: "Invalid personaId." } };
    }
    const latestCfg = (() => {
      try {
        return loadEmaGlobalConfig(globalCfg.configPath);
      } catch {
        return globalCfg;
      }
    })();
    const policy = validateBudgetPolicyConfig(latestCfg.budget);
    const ledger = safePid ? getOrCreateBudgetLedgerForPersona(safePid, personasDir) : null;
    const summary = (() => {
      if (ledger) return ledger.getSummary(policy);
      const tempLedger = new EmaBudgetLedger(":memory:");
      try {
        return tempLedger.getSummary(policy);
      } finally {
        tempLedger.close();
      }
    })();
    return {
      status: 200,
      body: {
        ok: true,
        personaId: safePid || null,
        summary,
        recommendedSenseModels: {
          audio: [
            { provider: "penguin-go", modelId: "gemini-4-argon", label: "gemini-4-argon (旗舰听觉 · ~¥0.038/首切片)" },
            { provider: "penguin-go", modelId: "gemini-3.8-flash", label: "gemini-3.8-flash (均衡听觉 · ~¥0.014/首切片)" },
            { provider: "penguin-go", modelId: "gemini-3.5-flash-lite", label: "gemini-3.5-flash-lite (超省听觉 · ~¥0.007/首切片)" },
          ],
          vision: [
            { provider: "penguin-go", modelId: "gemini-3.8-flash", label: "gemini-3.8-flash (推荐视觉 · ~¥0.01/次)" },
            { provider: "penguin-go", modelId: "gemini-4-argon", label: "gemini-4-argon (高精度视觉 · ~¥0.03/次)" },
            { provider: "penguin-go", modelId: "gemini-3.5-flash-lite", label: "gemini-3.5-flash-lite (超省视觉 · ~¥0.005/次)" },
          ],
        },
      },
    };
  }

  if (routePath === "/budget" && (req.method === "PUT" || req.method === "POST")) {
    const body = (req.body || {}) as { personaId?: string; policy?: Partial<EmaBudgetPolicyConfig> };
    // Read-only views may pick the current companion. Never infer a write
    // target or replace the project's defaults from a companion dashboard.
    const id = body.personaId;
    if (!id || typeof id !== "string" || !SAFE_SEGMENT_RE.test(id) ||
        (req.query?.personaId && req.query.personaId !== id) ||
        !body.policy || typeof body.policy !== "object" || Array.isArray(body.policy))
      return { status: 400, body: { error: "personaId and policy required." } };
    if (!personaExists(id, personasDir)) return { status: 404, body: { error: "Unknown companion." } };
    const ledger = getOrCreateBudgetLedgerForPersona(id, personasDir);
    if (!ledger) return { status: 404, body: { error: "Unknown companion." } };
    try {
      ledger.updatePolicy(body.policy);
    } catch {
      return { status: 400, body: { error: "Invalid budget policy." } };
    }
    const summary = ledger.getSummary(globalCfg.budget);
    return { status: 200, body: { ok: true, personaId: id, policy: summary.policy, summary } };
  }

  const budgetApprovalMatch = routePath.match(/^\/budget\/approvals\/([^/]+)$/);
  if (budgetApprovalMatch && req.method === "POST") {
    const approvalId = decodeURIComponent(budgetApprovalMatch[1]);
    const body = (req.body || {}) as { decision?: string; personaId?: string; note?: string };
    const decision = body.decision === "approved" || body.decision === "denied" ? body.decision : null;
    if (!decision) {
      return { status: 400, body: { error: "decision must be 'approved' or 'denied'." } };
    }
    const rawPid = resolveTargetPersonaId(body.personaId || req.query?.personaId, personasDir);
    if (!rawPid) {
      return { status: 400, body: { error: "personaId is required." } };
    }
    const safePid = assertSafeId(rawPid, "personaId");
    const ledger = getOrCreateBudgetLedgerForPersona(safePid, personasDir);
    if (!ledger) {
      return { status: 404, body: { error: `Persona "${safePid}" not found.` } };
    }
    const resolved = ledger.resolveApproval(approvalId, decision, Date.now(), body.note);
    if (!resolved) {
      return { status: 404, body: { error: `Approval request "${approvalId}" not found.` } };
    }
    const latestCfg = (() => {
      try {
        return loadEmaGlobalConfig(globalCfg.configPath);
      } catch {
        return globalCfg;
      }
    })();
    return {
      status: 200,
      body: {
        ok: true,
        personaId: safePid,
        approval: resolved,
        summary: ledger.getSummary(latestCfg.budget),
      },
    };
  }


  return null;
}
