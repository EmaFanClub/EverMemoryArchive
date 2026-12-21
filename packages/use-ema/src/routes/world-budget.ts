import * as fs from "node:fs";
import * as path from "node:path";
import { parse as parseToml, stringify as stringifyToml } from "smol-toml";
import {
  EmaBudgetLedger,
  getOrCreateSharedWorldHub,
  loadEmaGlobalConfig,
  updateEmaBudgetConfig,
  updateEmaWorldConfig,
  validateBudgetPolicyConfig,
  type EmaBudgetPolicyConfig,
  type EmaGlobalConfig,
} from "@prism-shadow/EverMemoryArchive";
import {
  SAFE_SEGMENT_RE,
  assertSafeId,
  getAgentStateDir,
  splitList,
  toErrorMessage,
  warnNonFatal,
  type UseEmaRuntimeOptions,
  type WorkbenchRequest,
  type WorkbenchResponse,
} from "../shared.js";
import {
  getOrCreateBudgetLedgerForPersona,
  syncDreamTelemetryIntoBudgetLedger,
} from "../services/budget-ledger.js";
import { listPersonas, personaExists, resolveTargetPersonaId } from "../services/persona-store.js";

export interface WorldBudgetRouteContext {
  req: WorkbenchRequest;
  routePath: string;
  personasDir: string;
  globalCfg: EmaGlobalConfig;
  runtime?: UseEmaRuntimeOptions;
}

export async function handleWorldAndBudgetRoute(
  ctx: WorldBudgetRouteContext,
): Promise<WorkbenchResponse | null> {
  const { req, routePath, personasDir, globalCfg, runtime } = ctx;

  // World Configuration & Connection (Step 4: Connect World)
  if (req.method === "GET" && routePath === "/world-config") {
    const personaId = resolveTargetPersonaId(req.query?.id, personasDir);
    const worldHub =
      runtime?.worldHub ?? getOrCreateSharedWorldHub({ configPath: globalCfg.configPath });
    let serverOnline = false;
    const activeWorlds: string[] = [];
    try {
      const mounted = worldHub.listFormattedRoutes();
      serverOnline = true;
      const seen = new Set<string>();
      for (const r of mounted) {
        const seg = r.prefix.replace(/^\/world\//, "").split("/")[0];
        if (seg && !seen.has(seg)) {
          seen.add(seg);
          activeWorlds.push(seg);
        }
      }
    } catch {
      serverOnline = false;
    }

    const rawToml = parseToml(fs.readFileSync(globalCfg.configPath, "utf-8")) as any;
    const globalInstalled: string[] = Array.isArray(rawToml?.world?.installed)
      ? rawToml.world.installed.map((x: unknown) => String(x)).filter(Boolean)
      : [];
    // Backward-compatible union with legacy per-persona installs so existing configs migrate cleanly.
    const legacyInstalledSet = new Set<string>(globalInstalled);
    if (
      rawToml?.world?.installed_by_persona &&
      typeof rawToml.world.installed_by_persona === "object"
    ) {
      for (const arr of Object.values(rawToml.world.installed_by_persona)) {
        if (Array.isArray(arr)) {
          for (const item of arr) {
            if (typeof item === "string" && item.trim()) legacyInstalledSet.add(item.trim());
          }
        }
      }
    }
    const installed: string[] = [...legacyInstalledSet];

    const bindings: Record<string, string> =
      rawToml?.world?.bindings && typeof rawToml.world.bindings === "object"
        ? Object.fromEntries(
            Object.entries(rawToml.world.bindings).map(([k, v]) => [k, String(v || "").trim()]),
          )
        : {};
    if (globalCfg.world.qqbot?.defaultPersona) {
      bindings.qqbot = globalCfg.world.qqbot.defaultPersona;
    }

    const availablePersonas = listPersonas(personasDir).map((p) => ({
      id: p.id,
      name: p.name || p.id,
    }));

    let agentWebChannelId = "web:chatroom:default";
    if (personaId && SAFE_SEGMENT_RE.test(personaId)) {
      const agentCfgPath = path.join(getAgentStateDir(personaId, globalCfg), "config.toml");
      if (fs.existsSync(agentCfgPath)) {
        try {
          const agentCfg = parseToml(fs.readFileSync(agentCfgPath, "utf-8")) as any;
          if (agentCfg?.world?.web?.channel_id) {
            agentWebChannelId = String(agentCfg.world.web.channel_id);
          }
        } catch (err) {
    warnNonFatal("routes:world-budget", err);
  }
      }
    }

    const readLiveStatusSafe = async (worldKey: string): Promise<Record<string, unknown> | null> => {
      if (!activeWorlds.includes(worldKey)) return null;
      try {
        return (await worldHub.router.read(`/world/${worldKey}/status`, {
          method: "GET",
        })) as Record<string, unknown>;
      } catch {
        return null;
      }
    };
    const [qqbotLiveStatus, bilibiliLiveStatus, webLiveStatus, channelLiveStatus] =
      await Promise.all([
        readLiveStatusSafe("qqbot"),
        readLiveStatusSafe("bilibili"),
        readLiveStatusSafe("web"),
        readLiveStatusSafe("channel"),
      ]);

    return {
      status: 200,
      body: {
        success: true,
        installed,
        server: {
          url: globalCfg.world.url,
          mode: "plugin-host",
          apiPrefix: "/api/plugins/@penguinharness/use-ema/world",
          host: globalCfg.world.host,
          port: globalCfg.world.port,
          dataDir: globalCfg.world.dataDir,
          online: serverOnline,
          activeWorlds,
        },
        worldPlugins: runtime?.worldPlugins ?? [],
        bindings,
        personas: availablePersonas,
        live: {
          qqbot: qqbotLiveStatus,
          bilibili: bilibiliLiveStatus,
          web: webLiveStatus,
          channel: channelLiveStatus,
        },
        connectors: {
          qqbot: {
            appId: globalCfg.world.qqbot?.appId || "",
            hasAppSecret: Boolean(
              globalCfg.world.qqbot?.appSecret || globalCfg.world.qqbot?.appSecretFile,
            ),
            transport: globalCfg.world.qqbot?.transport || "websocket",
            sandbox: Boolean(globalCfg.world.qqbot?.sandbox),
            defaultPersona: globalCfg.world.qqbot?.defaultPersona || "",
          },
          bilibili: {
            rooms: globalCfg.world.bilibili.rooms,
            videoTargets: globalCfg.world.bilibili.videoTargets,
            dmTargets: globalCfg.world.bilibili.dmTargets,
          },
          web: {
            channelId: agentWebChannelId,
            initialSessions: globalCfg.world.web.initialSessions,
          },
          channel: {
            channels: globalCfg.world.channel.channels,
          },
        },
      },
    };
  }

  if (req.method === "POST" && routePath === "/world-config") {
    const body = (req.body || {}) as {
      id?: string;
      action?: "install" | "uninstall" | "configure" | "bind";
      connector?: "qqbot" | "bilibili" | "web" | "channel" | string;
      personaId?: string;
      config?: any;
      testConnection?: boolean;
    };
    const personaId = resolveTargetPersonaId(body.id, personasDir);
    let safeId = "";
    try {
      safeId = personaId ? assertSafeId(personaId, "persona id") : "";
    } catch (err: unknown) {
      return { status: 400, body: { error: toErrorMessage(err) } };
    }
    const rawConnector = typeof body.connector === "string" ? body.connector.trim() : "";
    if (body.connector !== undefined && (!rawConnector || !SAFE_SEGMENT_RE.test(rawConnector))) {
      return { status: 400, body: { error: "Invalid world connector identifier." } };
    }
    const connector = rawConnector || undefined;
    body.connector = connector;

    let rawToml: any;
    try {
      rawToml = parseToml(fs.readFileSync(globalCfg.configPath, "utf-8")) as any;
    } catch (err: unknown) {
      return { status: 500, body: { error: `Failed to read config.toml: ${toErrorMessage(err)}` } };
    }
    if (!rawToml.world || typeof rawToml.world !== "object") rawToml.world = {};
    const installedSet = new Set<string>(
      Array.isArray(rawToml.world.installed)
        ? rawToml.world.installed.map((x: unknown) => String(x)).filter(Boolean)
        : [],
    );
    if (
      rawToml.world.installed_by_persona &&
      typeof rawToml.world.installed_by_persona === "object"
    ) {
      for (const arr of Object.values(rawToml.world.installed_by_persona)) {
        if (Array.isArray(arr)) {
          for (const item of arr) {
            if (typeof item === "string" && item.trim()) installedSet.add(item.trim());
          }
        }
      }
    }
    const currentInstalled: string[] = [...installedSet];
    const hasInlineSecret = Boolean(rawToml.world?.qqbot?.app_secret);

    if (body.action === "uninstall" && body.connector) {
      const remaining = currentInstalled.filter((c) => c !== body.connector);
      updateEmaWorldConfig(
        globalCfg.configPath,
        (world) => {
          world.installed = remaining;
          if (world.installed_by_persona && typeof world.installed_by_persona === "object") {
            const cleaned: Record<string, unknown> = {};
            for (const [k, v] of Object.entries(
              world.installed_by_persona as Record<string, unknown>,
            )) {
              if (Array.isArray(v)) {
                cleaned[k] = v.filter((c) => c !== body.connector);
              }
            }
            world.installed_by_persona = cleaned;
          }
          if (world.bindings && typeof world.bindings === "object") {
            const nextBindings = { ...(world.bindings as Record<string, unknown>) };
            delete nextBindings[body.connector!];
            world.bindings = nextBindings;
          }
          if (body.connector === "qqbot" && world.qqbot && typeof world.qqbot === "object") {
            const nextQQ = { ...(world.qqbot as Record<string, unknown>) };
            delete nextQQ.default_persona;
            world.qqbot = nextQQ;
          }
        },
        { chmod0600: hasInlineSecret },
      );
      if (body.connector === "qqbot") {
        const hubForStop =
          runtime?.worldHub ?? getOrCreateSharedWorldHub({ configPath: globalCfg.configPath });
        if (hubForStop.registry?.get("qqbot")) {
          await hubForStop.router
            .read("/world/qqbot/actions/reconfigure", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ transport: "passive", defaultPersona: "" }),
            })
            .catch(() => {});
        }
      }
      return {
        status: 200,
        body: {
          success: true,
          installed: remaining,
          message: "已移除该外部世界",
        },
      };
    }

    if (body.action === "bind" && body.connector) {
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
      updateEmaWorldConfig(
        globalCfg.configPath,
        (world) => {
          const prevBindings =
            world.bindings && typeof world.bindings === "object"
              ? { ...(world.bindings as Record<string, unknown>) }
              : {};
          if (targetPersona) {
            prevBindings[body.connector!] = targetPersona;
          } else {
            delete prevBindings[body.connector!];
          }
          world.bindings = prevBindings;
          if (body.connector === "qqbot") {
            const prevQQ =
              world.qqbot && typeof world.qqbot === "object"
                ? { ...(world.qqbot as Record<string, unknown>) }
                : {};
            if (targetPersona) {
              prevQQ.default_persona = targetPersona;
            } else {
              delete prevQQ.default_persona;
            }
            world.qqbot = prevQQ;
          }
        },
        { chmod0600: hasInlineSecret },
      );
      const adapter = runtime?.worldHub?.registry?.get(body.connector);
      if (adapter?.setDefaultPersona) {
        adapter.setDefaultPersona(targetPersona || null);
      } else if (body.connector === "qqbot") {
        const hubForBind =
          runtime?.worldHub ?? getOrCreateSharedWorldHub({ configPath: globalCfg.configPath });
        if (hubForBind.registry?.get("qqbot")) {
          await hubForBind.router
            .read("/world/qqbot/actions/reconfigure", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ defaultPersona: targetPersona, waitReadyMs: 0 }),
            })
            .catch(() => {});
        }
      }
      const personaList = listPersonas(personasDir);
      const matched = personaList.find((p) => p.id === targetPersona);
      const displayName = matched?.name || targetPersona;
      return {
        status: 200,
        body: {
          success: true,
          installed: currentInstalled,
          boundPersona: targetPersona,
          message: targetPersona ? `已绑定到「${displayName}」` : "已取消伴侣绑定（仅接收不回复）",
        },
      };
    }

    if (body.connector && !currentInstalled.includes(body.connector)) {
      currentInstalled.push(body.connector);
    }

    if (body.action === "install") {
      updateEmaWorldConfig(
        globalCfg.configPath,
        (world) => {
          world.installed = currentInstalled;
        },
        { chmod0600: hasInlineSecret },
      );
      return {
        status: 200,
        body: {
          success: true,
          installed: currentInstalled,
          message: "已添加外部世界，请完成配置并绑定伴侣",
        },
      };
    }

    const worldsDir = globalCfg.world.dataDir;
    const incomingSecret =
      body.connector === "qqbot" && body.config && typeof body.config.appSecret === "string"
        ? body.config.appSecret.trim()
        : "";
    const worldHub =
      runtime?.worldHub ?? getOrCreateSharedWorldHub({ configPath: globalCfg.configPath });

    // For official QQ Bot with live verification enabled, probe Tencent BEFORE persisting so
    // invalid credentials never overwrite config.toml or falsely mark the bot as configured.
    if (
      body.connector === "qqbot" &&
      body.config &&
      body.testConnection !== false &&
      Boolean(worldHub.registry?.get("qqbot"))
    ) {
      const candidateAppId = String(body.config.appId || "").trim();
      const candidateSandbox = Boolean(body.config.sandbox);
      const candidatePayload: Record<string, unknown> = {
        appId: candidateAppId,
        sandbox: candidateSandbox,
      };
      if (incomingSecret) {
        candidatePayload.appSecret = incomingSecret;
      } else if (globalCfg.world.qqbot?.appSecretFile) {
        candidatePayload.appSecretFile = globalCfg.world.qqbot.appSecretFile;
      } else if (globalCfg.world.qqbot?.appSecret) {
        candidatePayload.appSecret = globalCfg.world.qqbot.appSecret;
      }

      const probeRes = (await worldHub.router.read("/world/qqbot/actions/probe", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(candidatePayload),
      })) as { ok?: boolean; error?: string; gatewayUrl?: string };
      if (!probeRes?.ok) {
        const errMsg = probeRes?.error || "QQ 开放平台连接校验失败，请检查 AppID 与 AppSecret。";
        return {
          status: 200,
          body: {
            success: false,
            saved: false,
            probeOk: false,
            connected: false,
            installed: currentInstalled,
            error: errMsg,
            message: errMsg,
          },
        };
      }
    }

    if (body.connector === "qqbot" && body.config && typeof body.config.defaultPersona === "string") {
      const rawDefaultPersona = body.config.defaultPersona.trim();
      if (rawDefaultPersona) {
        try {
          const validDefault = assertSafeId(rawDefaultPersona, "defaultPersona");
          if (!personaExists(validDefault, personasDir)) {
            return { status: 404, body: { error: `Persona '${validDefault}' not found.` } };
          }
          body.config.defaultPersona = validDefault;
        } catch (err: unknown) {
          return { status: 400, body: { error: toErrorMessage(err) } };
        }
      }
    }

    // Stage global installed list + bindings + connector config in a single atomic TOML replacement.
    updateEmaWorldConfig(
      globalCfg.configPath,
      (world) => {
        world.installed = currentInstalled;

        if (body.connector === "qqbot" && body.config) {
          const prev =
            world.qqbot && typeof world.qqbot === "object"
              ? { ...(world.qqbot as Record<string, unknown>) }
              : {};
          const appId = String(body.config.appId || "").trim();
          const rawTransport = String(body.config.transport || "websocket").trim();
          const transport =
            rawTransport === "webhook" || rawTransport === "passive" ? rawTransport : "websocket";
          const nextQQBot: Record<string, unknown> = {
            ...prev,
            db_path: prev.db_path || path.join(worldsDir, "qqbot-world.sqlite"),
            app_id: appId,
            transport,
            sandbox: Boolean(body.config.sandbox),
          };
          if (incomingSecret) {
            nextQQBot.app_secret = incomingSecret;
            delete nextQQBot.app_secret_file;
          }
          const explicitPersona =
            typeof body.config.defaultPersona === "string"
              ? body.config.defaultPersona.trim()
              : undefined;
          const boundPersona =
            explicitPersona !== undefined
              ? explicitPersona
              : typeof prev.default_persona === "string" && prev.default_persona.trim()
                ? prev.default_persona.trim()
                : safeId;
          if (boundPersona) {
            nextQQBot.default_persona = boundPersona;
          } else {
            delete nextQQBot.default_persona;
          }
          world.qqbot = nextQQBot;

          const prevBindings =
            world.bindings && typeof world.bindings === "object"
              ? { ...(world.bindings as Record<string, unknown>) }
              : {};
          if (boundPersona) prevBindings.qqbot = boundPersona;
          else delete prevBindings.qqbot;
          world.bindings = prevBindings;
        } else if (body.connector === "bilibili" && body.config) {
          const prev =
            world.bilibili && typeof world.bilibili === "object"
              ? { ...(world.bilibili as Record<string, unknown>) }
              : {};
          world.bilibili = {
            ...prev,
            db_path: prev.db_path || path.join(worldsDir, "bilibili-world.sqlite"),
            rooms: splitList(body.config.rooms),
            video_targets: splitList(body.config.videoTargets),
            dm_targets: splitList(body.config.dmTargets),
          };
        } else if (body.connector === "web" && body.config) {
          const prev =
            world.web && typeof world.web === "object"
              ? { ...(world.web as Record<string, unknown>) }
              : {};
          world.web = {
            ...prev,
            db_path: prev.db_path || path.join(worldsDir, "web-world.sqlite"),
            initial_sessions: splitList(body.config.initialSessions || ["default"]),
          };
        } else if (body.connector === "channel" && body.config) {
          const prev =
            world.channel && typeof world.channel === "object"
              ? { ...(world.channel as Record<string, unknown>) }
              : {};
          world.channel = {
            ...prev,
            db_path: prev.db_path || path.join(worldsDir, "channel-world.sqlite"),
            channels: splitList(body.config.channels),
          };
        }
      },
      { chmod0600: Boolean(incomingSecret || hasInlineSecret) },
    );

    if (body.connector === "web" && body.config && safeId) {
      if (!personaExists(safeId, personasDir)) {
        return { status: 404, body: { error: `Persona '${safeId}' not found.` } };
      }
      const chId = String(body.config.channelId || "web:chatroom:default").trim();
      const agentStateDir = getAgentStateDir(safeId, globalCfg);
      fs.mkdirSync(agentStateDir, { recursive: true });
      const agentCfgPath = path.join(agentStateDir, "config.toml");
      let agentCfg: any = {};
      if (fs.existsSync(agentCfgPath)) {
        try {
          agentCfg = parseToml(fs.readFileSync(agentCfgPath, "utf-8"));
        } catch {
          agentCfg = {};
        }
      }
      if (!agentCfg.world) agentCfg.world = { url: globalCfg.world.url };
      agentCfg.world.web = { channel_id: chId };
      fs.writeFileSync(agentCfgPath, stringifyToml(agentCfg), "utf-8");
    }

    const configUpdated = Boolean(body.config && body.connector);

    // Official QQ Bot supports zero-restart hot reconnect immediately after verified save.
    if (body.connector === "qqbot" && body.config) {
      const latestCfg = loadEmaGlobalConfig(globalCfg.configPath);
      const latestQQBot = latestCfg.world.qqbot;
      const qqbotMounted = Boolean(worldHub.registry?.get("qqbot"));
      if (qqbotMounted && latestQQBot) {
        let reconfigRes: { ok?: boolean; error?: string; status?: Record<string, unknown> } | null = null;
        try {
          reconfigRes = (await worldHub.router.read("/world/qqbot/actions/reconfigure", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ ...latestQQBot, defaultPersona: latestQQBot.defaultPersona ?? "", waitReadyMs: 6_000 }),
          })) as { ok?: boolean; error?: string; status?: Record<string, unknown> };
        } catch (err: unknown) {
          return {
            status: 200,
            body: {
              success: false,
              saved: true,
              probeOk: true,
              connected: false,
              installed: currentInstalled,
              error: toErrorMessage(err),
              message: `配置已保存，但热重载 QQ 网关失败：${toErrorMessage(err)}`,
            },
          };
        }

        if (reconfigRes?.ok === false) {
          const errMsg =
            reconfigRes.error ||
            String(reconfigRes.status?.lastError || "WebSocket 网关握手失败，请检查机器人事件权限。");
          return {
            status: 200,
            body: {
              success: false,
              saved: true,
              probeOk: true,
              connected: false,
              installed: currentInstalled,
              liveStatus: reconfigRes.status ?? null,
              error: errMsg,
              message: errMsg,
            },
          };
        }

        const isReady = reconfigRes?.status?.gatewayState === "ready";
        const hasBoundPersona = Boolean(latestQQBot.defaultPersona);
        const modeHint =
          latestQQBot.transport === "webhook"
            ? "校验通过并已生效（Webhook 模式需配合公网 HTTPS 反代监听）"
            : isReady
              ? hasBoundPersona
                ? "已连上官方 QQ 机器人，现在可以直接在 QQ 里发消息测试"
                : "已连上 QQ 网关，请选择一位绑定伴侣后启用自动回复"
              : "校验通过，正在完成 WebSocket 握手（状态将自动刷新）";
        return {
          status: 200,
          body: {
            success: true,
            saved: true,
            probeOk: true,
            connected: isReady,
            restartRequired: false,
            installed: currentInstalled,
            liveStatus: reconfigRes?.status ?? null,
            message: modeHint,
          },
        };
      }
    }

    let probeMessage = configUpdated
      ? "配置已写入 config.toml（重新加载插件后对已启动的世界实例生效）"
      : "配置已写入 config.toml";
    if (body.testConnection) {
      const targetWorld = body.connector || "web";
      const mountedRoutes = worldHub.listFormattedRoutes();
      const targetMounted = mountedRoutes.some((r) => r.prefix.startsWith(`/world/${targetWorld}`));
      if (!targetMounted) {
        probeMessage = `配置已保存，但尚未挂载 ${targetWorld} 世界插件（请在 Penguin 插件市场安装并启用 @penguinharness/ema-world-${targetWorld}）`;
      } else {
        try {
          await worldHub.router.read(`/world/${targetWorld}`, { method: "GET" });
          probeMessage = configUpdated
            ? `配置已保存，当前进程内世界网关 (/world/${targetWorld}) 连通正常（新参数将在重新加载插件后生效）`
            : `配置已保存，进程内世界网关 (/world/${targetWorld}) 连通正常`;
        } catch (e: unknown) {
          probeMessage = `配置已保存，世界网关探测失败 (${(toErrorMessage(e) || "连接失败")})`;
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
    const rawPid =
      (req.query?.personaId || "").trim() ||
      globalCfg.world.qqbot?.defaultPersona ||
      listPersonas(personasDir)[0]?.id ||
      "";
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
    if (ledger && safePid) {
      syncDreamTelemetryIntoBudgetLedger(safePid, personasDir, ledger);
    }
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
    const patch = body.policy && typeof body.policy === "object" ? body.policy : (body as Partial<EmaBudgetPolicyConfig>);
    let savedPolicy: EmaBudgetPolicyConfig;
    try {
      savedPolicy = updateEmaBudgetConfig(globalCfg.configPath, patch);
    } catch (err: unknown) {
      return { status: 400, body: { error: (toErrorMessage(err) || "Invalid budget policy.") } };
    }
    const rawPid =
      (body.personaId || req.query?.personaId || "").trim() ||
      globalCfg.world.qqbot?.defaultPersona ||
      listPersonas(personasDir)[0]?.id ||
      "";
    const safePid = rawPid ? assertSafeId(rawPid, "personaId") : "";
    const ledger = safePid ? getOrCreateBudgetLedgerForPersona(safePid, personasDir) : null;
    const summary = (() => {
      if (ledger) return ledger.getSummary(savedPolicy);
      const tempLedger = new EmaBudgetLedger(":memory:");
      try {
        return tempLedger.getSummary(savedPolicy);
      } finally {
        tempLedger.close();
      }
    })();
    return {
      status: 200,
      body: {
        ok: true,
        personaId: safePid || null,
        policy: savedPolicy,
        summary,
        message: "预算与感官授权策略已保存生效",
      },
    };
  }

  const budgetApprovalMatch = routePath.match(/^\/budget\/approvals\/([^/]+)$/);
  if (budgetApprovalMatch && req.method === "POST") {
    const approvalId = decodeURIComponent(budgetApprovalMatch[1]);
    const body = (req.body || {}) as { decision?: string; personaId?: string; note?: string };
    const decision = body.decision === "approved" || body.decision === "denied" ? body.decision : null;
    if (!decision) {
      return { status: 400, body: { error: "decision must be 'approved' or 'denied'." } };
    }
    const rawPid =
      (body.personaId || req.query?.personaId || "").trim() ||
      globalCfg.world.qqbot?.defaultPersona ||
      listPersonas(personasDir)[0]?.id ||
      "";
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
