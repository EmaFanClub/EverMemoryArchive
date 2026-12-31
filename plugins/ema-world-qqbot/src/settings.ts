import { loadEmaGlobalConfig } from "@prism-shadow/ema-penguin/project.js";
import type { EmaRouter } from "@prism-shadow/ema-world";
import { qqBotConfig, qqDefaultPersona, setQQDefaultPersona, type QQSettings } from "./config.js";

// The settings reader is also used offline. Never load a gateway or expose credentials.
function publicQQSettings(cfg: QQSettings) {
  const qq = qqBotConfig(cfg);
  return {
    appId: qq.appId,
    hasAppSecret: Boolean(qq.appSecret || qq.appSecretFile),
    transport: qq.transport,
    sandbox: qq.sandbox,
  };
}

type Router = Pick<EmaRouter, "read">;
type Fields = Record<string, unknown>;
function post(router: Router, action: "probe" | "reconfigure", body: Fields) {
  return router.read<{ ok?: boolean; error?: string; status?: Fields }>("/world/qqbot/actions/" + action, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  }).catch(() => null);
}

async function saveQQConnection(
  cfg: QQSettings, input: Fields, commit: (patch: (section: Fields) => void) => void, test: boolean, router?: Router,
) {
  const appId = String(input.appId || "").trim();
  const appSecret = typeof input.appSecret === "string" ? input.appSecret.trim() : "";
  const sandbox = Boolean(input.sandbox);
  const mode = String(input.transport || "").trim();
  const transport = mode === "webhook" || mode === "passive" ? mode : "websocket";
  if (router && test) {
    const old = qqBotConfig(cfg);
    const credential = !appSecret && old.appSecretFile
      ? { appSecretFile: old.appSecretFile } : { appSecret: appSecret || old.appSecret };
    const probe = await post(router, "probe", { appId, sandbox, ...credential });
    if (!probe?.ok) {
      const error = probe?.error || "QQ 开放平台连接校验失败，请检查 AppID 与 AppSecret。";
      return { success: false, saved: false, probeOk: false, connected: false, error, message: error };
    }
  }

  // Merge under the host's configuration lock. A connection change never binds a recipient.
  commit(next => {
    Object.assign(next, { app_id: appId, sandbox, transport });
    if (appSecret) {
      next.app_secret = appSecret;
      delete next.app_secret_file;
    }
  });
  if (!router) return;

  const current = loadEmaGlobalConfig(cfg.configPath);
  const qq = qqBotConfig(current);
  const defaultPersona = qqDefaultPersona(current, qq) ?? "";
  const result = await post(router, "reconfigure", { ...qq, defaultPersona, waitReadyMs: 6_000 });
  const liveStatus = result?.status ?? null;
  if (!result || result.ok === false) {
    const error = result?.error || String(liveStatus?.lastError || "配置已保存，但热重载 QQ 网关失败。");
    return { success: false, saved: true, probeOk: true, connected: false, liveStatus, error, message: error };
  }
  const connected = liveStatus?.gatewayState === "ready";
  const message = qq.transport === "webhook" ? "校验通过并已生效（Webhook 模式需配合公网 HTTPS 反代监听）"
    : !connected ? "校验通过，正在完成 WebSocket 握手（状态将自动刷新）"
    : defaultPersona ? "已连上官方 QQ 机器人，现在可以直接在 QQ 里发消息测试"
    : "已连上 QQ 网关，请选择一位绑定伴侣后启用自动回复";
  return { success: true, saved: true, probeOk: true, connected, restartRequired: false, liveStatus, message };
}

export const settings = {
  read: publicQQSettings,
  save: saveQQConnection,
  binding: (cfg: QQSettings) => qqBotConfig(cfg).defaultPersona,
  setBinding: setQQDefaultPersona,
  disconnect: (router: Router) => post(router, "reconfigure", { transport: "passive", defaultPersona: "" }),
};
