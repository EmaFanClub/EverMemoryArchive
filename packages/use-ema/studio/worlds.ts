import {
  apiUrl,
  escapeHtml,
  inputById,
  selectById,
  showError,
  showToast,
  state,
  toErrorMessage,
} from "./state.js";
import { refreshAccess } from "./world-access.js";
import { switchStep } from "./personas.js";
import type { WorldCatalogEntry, WorldState, WorldSummaryStatus } from "./types.js";

export const WORLD_CATALOG: WorldCatalogEntry[] = [
  {
    key: "qqbot",
    name: "官方 QQ 机器人",
    desc: "接入腾讯 QQ 开放平台官方 Bot API（WebSocket / Webhook），支持单聊与群聊 @ 互动",
    hasTest: true,
  },
  {
    key: "bilibili",
    name: "Bilibili",
    desc: "真浏览器持久 Profile 刷推荐流、扫码登录养号，以及直播间/评论区/私信互动",
    hasTest: true,
  },
  {
    key: "web",
    name: "Web 房间",
    desc: "接入本地共享网页聊天室与多角色公共房间",
    hasTest: false,
  },
  {
    key: "channel",
    name: "组织频道",
    desc: "接入 Penguin 组织内部频道参与多 Agent 协同",
    hasTest: false,
  },
];

export const worldState: WorldState = {
  installed: [],
  connectors: {},
  bindings: {},
  personas: [],
  live: {},
  expandedKey: null,
  inlineErrorByKey: {},
  draftByKey: {},
  savingKey: null,
  pollTimer: null,
  biliAuth: null,
  biliAuthBusy: false,
  biliBrowseBusy: false,
  biliQrPollTimer: null,
};

type LooseRecord = Record<string, any>;

export function getPersonaDisplayName(personaId: string | undefined): string {
  if (!personaId) return "";
  const hit = (worldState.personas || []).find((p) => p.id === personaId);
  return hit ? hit.name : personaId;
}

export function getWorldSummaryAndStatus(
  key: string,
  c: Record<string, LooseRecord> | undefined,
): WorldSummaryStatus {
  const cfg: LooseRecord = c?.[key] || {};
  if (key === "qqbot") {
    const live: LooseRecord | null = (worldState.live?.qqbot as LooseRecord | null) || null;
    const inlineErr = worldState.inlineErrorByKey?.qqbot || "";
    if (inlineErr) {
      return { active: false, isError: true, statusText: "校验失败", summary: inlineErr };
    }
    const configured = Boolean(cfg.appId && cfg.hasAppSecret);
    if (!configured) {
      return { active: false, statusText: "待配置", summary: "填写 AppID 与 AppSecret 后即可直连" };
    }
    const boundId = worldState.bindings?.qqbot || cfg.defaultPersona || "";
    const boundName = getPersonaDisplayName(boundId);
    const modeLabel = cfg.transport === "webhook" ? "Webhook" : "WebSocket";
    const envLabel = cfg.sandbox ? " · 沙箱" : "";
    // Render gateway health severity & phase FIRST so critical disconnect alerts are never hidden by lastError.
    const alerts: LooseRecord[] = Array.isArray(live?.alerts) ? live.alerts : [];
    const observerAlert = alerts.find((a) => a && a.source === "observer") || null;
    const permissionAlert = alerts.find((a) => a && a.source === "permission") || null;
    if (live?.gatewayHealth?.severity === "critical") {
      const detail = live.lastError ? `（最近错误：${live.lastError}）` : "";
      return {
        active: false,
        isError: true,
        statusText: "断连告警",
        summary: `${live.gatewayHealth.alert || "QQ 网关持续断连"}${detail}`,
      };
    }
    if (live?.gatewayState === "connecting" || live?.gatewayState === "reconnecting") {
      const retryNote =
        live?.gatewayHealth?.alert ||
        (live?.gatewayHealth?.reconnectAttempt > 0
          ? `正在第 ${live.gatewayHealth.reconnectAttempt} 次自动重连腾讯网关…`
          : "正在握手腾讯 WebSocket 网关…");
      const detail = live.lastError ? `（${live.lastError}）` : "";
      return {
        active: true,
        isError: live?.gatewayHealth?.severity === "warning",
        statusText: live?.gatewayState === "reconnecting" ? "重连中" : "连接中",
        summary: `AppID ${cfg.appId} · ${retryNote}${detail}`,
      };
    }
    if (live?.lastError) {
      return { active: false, isError: true, statusText: "连接异常", summary: live.lastError };
    }
    if (live?.lastDispatchError) {
      return {
        active: false,
        isError: true,
        statusText: boundId ? "回复异常" : "未绑定",
        summary: live.lastDispatchError,
      };
    }
    if (live?.gatewayState === "ready") {
      if (!boundId) {
        return {
          active: false,
          statusText: "未绑定",
          summary: `AppID ${cfg.appId} 已连上腾讯网关，请先在右侧绑定伴侣后再对话`,
        };
      }
      const msgPart =
        typeof live.inboundCount === "number" && live.inboundCount > 0
          ? ` · 已收 ${live.inboundCount} / 已回 ${live.replyCount || 0}${live.lastInboundSummary ? `（最近：${live.lastInboundSummary}）` : ""}`
          : " · 等待消息测试";
      const obsPart = observerAlert
        ? ` · 观察者告警：${observerAlert.message}`
        : live.observer?.warning
          ? " · 提示：未接 SnowLuma/OneBot 观察者，受官方协议限制无法看见商城大表情"
          : live.observer?.active
            ? " · 表情观察者已接入"
            : "";
      const party = live.observer?.party;
      const partyPart = party?.enabled
        ? " · Party 本次运行：引用回复角色 " + party.toCompanion +
          "，回复别人 " + party.toOthers + "，引用不明 " + party.unresolved +
          "，过时跳过 " + party.stale
        : "";
      const permPart = permissionAlert ? ` · ${permissionAlert.message}` : "";
      return {
        active: true,
        isError: Boolean(permissionAlert || (observerAlert && observerAlert.severity === "critical")),
        statusText: permissionAlert
          ? "需开群主动权限"
          : observerAlert
            ? "在线(观察者异常)"
            : "在线",
        summary: `AppID ${cfg.appId} · ${modeLabel}${envLabel} · 绑定「${boundName}」${msgPart}${permPart}${obsPart}${partyPart}`,
      };
    }
    return {
      active: Boolean(boundId),
      statusText: boundId ? "已配置" : "未绑定",
      summary: `AppID ${cfg.appId} · ${modeLabel}${envLabel}${boundName ? ` · 绑定「${boundName}」` : " · 未绑定伴侣"}`,
    };
  }
  if (key === "bilibili") {
    const live = worldState.live?.bilibili || null;
    const auth = worldState.biliAuth || null;
    const authenticated = Boolean(auth?.authenticated ?? live?.authenticated);
    const uname = auth?.uname || live?.uname || "";
    const uid = auth?.uid || live?.uid || "";
    const qrState = auth?.qr?.state || live?.qrState || "idle";
    const browseCount = typeof live?.lastBrowseCount === "number" ? live.lastBrowseCount : 0;
    const hasTargets = Boolean(cfg.rooms?.length || cfg.videoTargets?.length || cfg.dmTargets?.length);
    if (qrState === "not_scanned" || qrState === "scanned_waiting_confirm" || qrState === "starting") {
      return {
        active: true,
        statusText: qrState === "scanned_waiting_confirm" ? "待手机确认" : "扫码中",
        summary: auth?.qr?.message || "正在使用真实浏览器扫码登录 bilibili-profile…",
      };
    }
    if (authenticated) {
      const accountLabel = uname ? `${uname}${uid ? ` (UID ${uid})` : ""}` : `UID ${uid || "已登录"}`;
      const browseLabel = browseCount > 0 ? ` · 最近刷流 ${browseCount} 条` : " · 个性化推荐流就绪";
      const extraLabel = hasTargets ? ` · 直播间 ${(cfg.rooms || []).length} / 视频 ${(cfg.videoTargets || []).length}` : "";
      return {
        active: true,
        statusText: "已登录",
        summary: `B站账号：${accountLabel}${browseLabel}${extraLabel}`,
      };
    }
    const browsePart = live?.lastBrowseError
      ? `浏览器提示：${live.lastBrowseError}`
      : browseCount > 0
        ? `游客态浏览器已就绪（最近刷流 ${browseCount} 条）· 点「配置」可扫码登录养号`
        : "真浏览器游客态可用 · 点「配置」扫码登录 bilibili-profile 养专属推荐流";
    return {
      active: Boolean(live?.browserCapable || hasTargets),
      isError: Boolean(live?.lastBrowseError),
      statusText: live?.browserCapable ? "游客态" : "待配置",
      summary: browsePart,
    };
  }
  if (key === "web") {
    const live = worldState.live?.web || null;
    const ch = cfg.channelId || "web:chatroom:default";
    const compName = live?.companionName ? ` · 当前伴侣：${live.companionName}` : "";
    return {
      active: true,
      statusText: "在线",
      summary: `绑定房间: ${ch}${compName}`,
    };
  }
  if (key === "channel") {
    const live = worldState.live?.channel || null;
    const active = Boolean(live?.configured || cfg.channels?.length);
    const summary = active
      ? `已加入频道: ${(cfg.channels || live?.channels || []).join(", ")}`
      : "未配置组织频道（需填写频道名并配置 PENGUIN_ORG_ID）";
    return { active, statusText: active ? "已启用" : "未配置", summary };
  }
  return { active: false, statusText: "待配置", summary: "" };
}

export function renderWorldConfigFields(
  key: string,
  c: Record<string, LooseRecord> | undefined,
): string {
  const cfg: LooseRecord = c?.[key] || {};
  if (key === "qqbot") {
    const draft: LooseRecord | null = (worldState.draftByKey?.qqbot as LooseRecord | null) || null;
    const appIdVal = draft ? draft.appId : cfg.appId || "";
    const transportVal = draft ? draft.transport : cfg.transport || "websocket";
    const sandboxVal = draft ? Boolean(draft.sandbox) : Boolean(cfg.sandbox);
    const boundPersonaVal = draft
      ? draft.defaultPersona
      : worldState.bindings?.qqbot || cfg.defaultPersona || state.currentId || "";
    const isAdvanced = transportVal === "webhook" || sandboxVal;
    const inlineErr = worldState.inlineErrorByKey?.qqbot || "";
    const personaOptions = (worldState.personas || [])
      .map(
        (p) =>
          `<option value="${escapeHtml(p.id)}" ${boundPersonaVal === p.id ? "selected" : ""}>${escapeHtml(p.name)}</option>`,
      )
      .join("");
    return `
      <div class="field-grid-2">
        <div class="field-group">
          <div class="field-label-row">
            <label for="qqbot-app-id" class="field-label">AppID</label>
            <a class="world-inline-link" href="https://q.qq.com" target="_blank" rel="noopener noreferrer">q.qq.com 获取 ↗</a>
          </div>
          <input type="text" id="qqbot-app-id" class="field-input field-input-sm" value="${escapeHtml(appIdVal)}" placeholder="例如 102000000" autocomplete="off">
        </div>
        <div class="field-group">
          <label for="qqbot-app-secret" class="field-label">AppSecret${cfg.hasAppSecret ? "（留空保持不变）" : ""}</label>
          <input type="password" id="qqbot-app-secret" class="field-input field-input-sm" value="" placeholder="${cfg.hasAppSecret ? "已安全保存" : "粘贴 AppSecret"}" autocomplete="new-password">
        </div>
      </div>
      <div class="field-group">
        <label for="qqbot-persona" class="field-label">绑定回复伴侣</label>
        <select id="qqbot-persona" class="field-input field-input-sm">
          <option value="" ${!boundPersonaVal ? "selected" : ""}>未绑定（需绑定伴侣后才能自动回复）</option>
          ${personaOptions}
        </select>
      </div>
      <details class="world-advanced" ${isAdvanced ? "open" : ""}>
        <summary>高级选项（默认 WebSocket 零域名直连）</summary>
        <div class="field-grid-2 world-advanced-body">
          <div class="field-group">
            <label for="qqbot-transport" class="field-label">连接模式</label>
            <select id="qqbot-transport" class="field-input field-input-sm">
              <option value="websocket" ${transportVal !== "webhook" ? "selected" : ""}>WebSocket（零域名直连）</option>
              <option value="webhook" ${transportVal === "webhook" ? "selected" : ""}>Webhook（独立反代 HTTPS）</option>
            </select>
          </div>
          <div class="field-group">
            <label for="qqbot-sandbox" class="field-label">运行环境</label>
            <select id="qqbot-sandbox" class="field-input field-input-sm">
              <option value="false" ${!sandboxVal ? "selected" : ""}>正式环境</option>
              <option value="true" ${sandboxVal ? "selected" : ""}>沙箱环境</option>
            </select>
          </div>
        </div>
      </details>
      <div class="world-inline-notice">
        <span>群主动冒泡权限提示：请群主在手机 QQ 群成员列表中点开机器人资料卡 → 右上角设置 → 开启「机器人主动在群聊内发言」（建议同步开启「获取群内全部消息」）。</span>
      </div>
      ${(() => {
        const qqLive = worldState.live?.qqbot as LooseRecord | null | undefined;
        const permAlert = Array.isArray(qqLive?.alerts)
          ? (qqLive.alerts as LooseRecord[]).find((a) => a && a.source === "permission")
          : null;
        return permAlert
          ? `<div class="world-inline-error" role="alert">${escapeHtml(permAlert.message)}</div>`
          : "";
      })()}
      ${inlineErr ? `<div class="world-inline-error" role="alert">${escapeHtml(inlineErr)}</div>` : ""}
    `;
  }
  if (key === "bilibili") {
    const live: LooseRecord = (worldState.live?.bilibili as LooseRecord | null) || {};
    const auth: LooseRecord = worldState.biliAuth || {
      authenticated: Boolean(live.authenticated),
      uid: live.uid || null,
      uname: live.uname || null,
      browserProfileDir: live.browserProfileDir || null,
      qr: { active: false, state: live.qrState || "idle", qrDataUrl: null, message: "" },
    };
    const qr = auth.qr || { active: false, state: "idle", qrDataUrl: null, message: "" };
    const isQrActive = Boolean(
      qr.active || qr.state === "starting" || qr.state === "not_scanned" || qr.state === "scanned_waiting_confirm",
    );
    const accountDesc = auth.authenticated
      ? `已登录：${auth.uname || "B站用户"}${auth.uid ? ` (UID ${auth.uid})` : ""}`
      : "未登录（当前使用游客浏览器 Profile，扫码后可记住登录态与个性化推荐）";
    return `
      <div class="bili-auth-panel">
        <div class="bili-auth-head">
          <div class="bili-auth-meta">
            <div class="bili-auth-title">
              <span>B 站真浏览器扫码登录（bilibili-profile）</span>
              <span class="status-badge ${auth.authenticated ? "active" : ""}">${auth.authenticated ? "已登录" : isQrActive ? "等待扫码" : "游客态"}</span>
            </div>
            <div class="bili-auth-sub">${escapeHtml(accountDesc)}</div>
            ${auth.browserProfileDir ? `<div class="bili-auth-path">Profile: ${escapeHtml(auth.browserProfileDir)}</div>` : ""}
          </div>
          <div class="bili-auth-actions">
            ${
              isQrActive
                ? `<button class="btn btn-secondary btn-sm" id="btn-bili-qr-cancel" type="button" ${worldState.biliAuthBusy ? "disabled" : ""}>取消扫码</button>`
                : `<button class="btn btn-primary btn-sm" id="btn-bili-qr-start" type="button" ${worldState.biliAuthBusy ? "disabled" : ""}>${worldState.biliAuthBusy ? "启动浏览器…" : auth.authenticated ? "重新扫码切换账号" : "生成扫码二维码"}</button>`
            }
            ${
              auth.authenticated && !isQrActive
                ? `<button class="btn btn-ghost btn-sm" id="btn-bili-logout" type="button" ${worldState.biliAuthBusy ? "disabled" : ""}>退出登录</button>`
                : ""
            }
            <button class="btn btn-secondary btn-sm" id="btn-bili-browse-now" type="button" ${worldState.biliBrowseBusy || isQrActive ? "disabled" : ""}>${worldState.biliBrowseBusy ? "浏览器刷新中…" : "测试刷推荐流"}</button>
          </div>
        </div>
        ${
          isQrActive || qr.state === "expired" || qr.state === "error" || qr.state === "success"
            ? `
          <div class="bili-qr-stage">
            ${
              qr.qrDataUrl
                ? `<div class="bili-qr-frame"><img class="bili-qr-img" src="${escapeHtml(qr.qrDataUrl)}" alt="Bilibili 扫码登录二维码"></div>`
                : isQrActive
                  ? `<div class="bili-qr-placeholder">正在加载二维码…</div>`
                  : ""
            }
            <div class="bili-qr-hint ${qr.state === "error" || qr.state === "expired" ? "is-error" : qr.state === "success" ? "is-ok" : ""}">
              ${escapeHtml(qr.message || "请打开手机 B 站 App 扫码登录")}
            </div>
          </div>
        `
            : ""
        }
      </div>
      <details class="world-advanced-fold">
        <summary>可选：直播间弹幕 / 视频评论 / 私信监听</summary>
        <div class="world-advanced-grid">
          <div class="field-group">
            <label for="bili-rooms" class="field-label">直播间号（逗号分隔）</label>
            <input type="text" id="bili-rooms" class="field-input field-input-sm" value="${escapeHtml((cfg.rooms || []).join(", "))}" placeholder="123456">
          </div>
          <div class="field-group">
            <label for="bili-videos" class="field-label">监听视频 BV 号</label>
            <input type="text" id="bili-videos" class="field-input field-input-sm" value="${escapeHtml((cfg.videoTargets || []).join(", "))}" placeholder="BV1xx411c7mD">
          </div>
          <div class="field-group">
            <label for="bili-dms" class="field-label">私信用户 UID</label>
            <input type="text" id="bili-dms" class="field-input field-input-sm" value="${escapeHtml((cfg.dmTargets || []).join(", "))}" placeholder="1001">
          </div>
        </div>
      </details>
    `;
  }
  if (key === "web") {
    return `
      <div class="field-group">
        <label for="web-channel-id" class="field-label">当前角色绑定房间 ID</label>
        <input type="text" id="web-channel-id" class="field-input field-input-sm" value="${escapeHtml(cfg.channelId || "web:chatroom:default")}" placeholder="web:chatroom:default">
      </div>
      <div class="field-group">
        <label for="web-sessions" class="field-label">默认初始化会话列表</label>
        <input type="text" id="web-sessions" class="field-input field-input-sm" value="${escapeHtml((cfg.initialSessions || ["default"]).join(", "))}" placeholder="default">
      </div>
    `;
  }
  if (key === "channel") {
    return `
      <div class="field-group">
        <label for="channel-list" class="field-label">加入的频道名称（逗号分隔）</label>
        <input type="text" id="channel-list" class="field-input field-input-sm" value="${escapeHtml((cfg.channels || []).join(", "))}" placeholder="ch_general, ch_lounge">
      </div>
    `;
  }
  return "";
}

export function renderWorldCatalog() {
  const listEl = document.getElementById("world-catalog-list");
  if (!listEl) return;

  listEl.innerHTML = WORLD_CATALOG.map((item) => {
    const isInstalled = worldState.installed.includes(item.key);
    return `
      <div class="world-catalog-row">
        <div class="world-catalog-info">
          <span class="world-catalog-name">${escapeHtml(item.name)}</span>
          <span class="world-catalog-desc">${escapeHtml(item.desc)}</span>
        </div>
        ${
          isInstalled
            ? `<span class="status-badge active">已安装</span>`
            : `<button class="btn btn-secondary btn-sm" data-install-world="${escapeHtml(item.key)}" type="button">安装</button>`
        }
      </div>
    `;
  }).join("");

  listEl.querySelectorAll("[data-install-world]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const key = btn.getAttribute("data-install-world");
      if (key) installWorld(key);
    });
  });
}

export function renderInstalledWorldsList() {
  const listEl = document.getElementById("world-installed-list");
  if (!listEl) return;

  const noPersonaBanner =
    !worldState.personas || worldState.personas.length === 0
      ? `
      <div class="world-inline-notice">
        <span>外部世界为全局共享，但需绑定一位伴侣才能自动回复；请先创建或导入伴侣。</span>
        <button id="btn-world-pick-persona" class="btn btn-secondary btn-sm" type="button">去选伴侣</button>
      </div>
    `
      : "";

  if (!worldState.installed || worldState.installed.length === 0) {
    listEl.innerHTML = `
      ${noPersonaBanner}
      <div class="world-empty-card">
        <div class="world-empty-title">选择一个平台立刻接入</div>
        <div class="world-quick-picks">
          ${WORLD_CATALOG.map(
            (item) =>
              `<button class="btn ${item.key === "qqbot" ? "btn-primary" : "btn-secondary"} btn-sm" data-quick-install-world="${escapeHtml(item.key)}" type="button">+ ${escapeHtml(item.name)}</button>`,
          ).join("")}
        </div>
      </div>
    `;
    document.getElementById("btn-world-pick-persona")?.addEventListener("click", () => switchStep("create"));
    listEl.querySelectorAll("[data-quick-install-world]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const key = btn.getAttribute("data-quick-install-world");
        if (key) installWorld(key);
      });
    });
    return;
  }

  listEl.innerHTML =
    noPersonaBanner +
    worldState.installed
    .map((key) => {
      const meta = WORLD_CATALOG.find((w) => w.key === key) || { key, name: key, desc: "", hasTest: false };
      const { active, isError, statusText, summary } = getWorldSummaryAndStatus(key, worldState.connectors);
      const isExpanded = worldState.expandedKey === key;
      const isSaving = worldState.savingKey === key;
      const primaryBtnLabel = isSaving
        ? "连接中…"
        : key === "qqbot"
          ? "保存并连接"
          : meta.hasTest
            ? "保存并测试连接"
            : "保存配置";

      return `
        <div class="world-list-item">
          <div class="world-item-row">
            <div class="world-item-left">
              <div class="world-item-head">
                <span class="world-item-title">${escapeHtml(meta.name)}</span>
                <span class="status-badge ${isError ? "error" : active ? "active" : ""}">${escapeHtml(statusText)}</span>
              </div>
              <div class="world-item-summary">${escapeHtml(summary || meta.desc)}</div>
            </div>
            <div class="world-item-actions">
              ${
                (worldState.personas || []).length > 0
                  ? `
                <select class="world-bind-select" data-bind-world="${escapeHtml(key)}" aria-label="绑定伴侣">
                  <option value="" ${!(worldState.bindings?.[key] || (key === "qqbot" ? worldState.connectors?.qqbot?.defaultPersona : "")) ? "selected" : ""}>未绑定伴侣</option>
                  ${(worldState.personas || [])
                    .map((p) => {
                      const currentBound =
                        worldState.bindings?.[key] ||
                        (key === "qqbot" ? worldState.connectors?.qqbot?.defaultPersona : "") ||
                        "";
                      return `<option value="${escapeHtml(p.id)}" ${currentBound === p.id ? "selected" : ""}>绑定：${escapeHtml(p.name)}</option>`;
                    })
                    .join("")}
                </select>
              `
                  : ""
              }
              <button class="btn btn-secondary btn-sm" data-toggle-world-cfg="${escapeHtml(key)}" type="button">${isExpanded ? "收起" : "配置"}</button>
              <button class="btn btn-ghost btn-sm" data-uninstall-world="${escapeHtml(key)}" type="button">移除</button>
            </div>
          </div>
          ${
            isExpanded
              ? `
              <form class="world-item-config" data-world-form="${escapeHtml(key)}" data-test="${meta.hasTest ? "true" : "false"}">
                ${renderWorldConfigFields(key, worldState.connectors)}
                <div class="world-item-config-foot">
                  <button class="btn btn-ghost btn-sm" data-toggle-world-cfg="${escapeHtml(key)}" type="button" ${isSaving ? "disabled" : ""}>取消</button>
                  <button class="btn btn-primary btn-sm" data-world-save="${escapeHtml(key)}" data-test="${meta.hasTest ? "true" : "false"}" type="submit" ${isSaving ? "disabled" : ""}>${escapeHtml(primaryBtnLabel)}</button>
                </div>
              </form>
            `
              : ""
          }
        </div>
      `;
    })
    .join("");

  document.getElementById("btn-world-pick-persona")?.addEventListener("click", () => switchStep("create"));

  listEl.querySelectorAll("[data-toggle-world-cfg]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const key = btn.getAttribute("data-toggle-world-cfg");
      const closing = worldState.expandedKey === key;
      if (closing && key) {
        delete worldState.draftByKey[key];
        delete worldState.inlineErrorByKey[key];
      }
      worldState.expandedKey = closing ? null : key;
      renderInstalledWorldsList();
      if (worldState.expandedKey === "bilibili") {
        void refreshBilibiliAuthStatus();
      } else {
        if (worldState.biliQrPollTimer) clearTimeout(worldState.biliQrPollTimer);
        worldState.biliQrPollTimer = null;
      }
    });
  });

  document.getElementById("btn-bili-qr-start")?.addEventListener("click", () => {
    void startBilibiliQrLogin();
  });
  document.getElementById("btn-bili-qr-cancel")?.addEventListener("click", () => {
    void cancelBilibiliQrLogin();
  });
  document.getElementById("btn-bili-logout")?.addEventListener("click", () => {
    void logoutBilibiliProfile();
  });
  document.getElementById("btn-bili-browse-now")?.addEventListener("click", () => {
    void testBilibiliBrowserBrowse();
  });

  listEl.querySelectorAll("[data-uninstall-world]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const key = btn.getAttribute("data-uninstall-world");
      if (key) uninstallWorld(key);
    });
  });

  listEl.querySelectorAll<HTMLSelectElement>("[data-bind-world]").forEach((sel) => {
    sel.addEventListener("change", () => {
      const key = sel.getAttribute("data-bind-world");
      if (key) void bindWorldPersona(key, sel.value);
    });
  });

  listEl.querySelectorAll("[data-world-form]").forEach((form) => {
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const connector = form.getAttribute("data-world-form");
      const test = form.getAttribute("data-test") === "true";
      if (connector) void saveWorldConnector(connector, test);
    });
  });

  if (worldState.expandedKey === "qqbot" && !worldState.savingKey) {
    const appIdEl = inputById("qqbot-app-id");
    if (appIdEl && document.activeElement !== appIdEl && !appIdEl.value) {
      appIdEl.focus();
    }
  }
}

export function stopWorldPolling(): void {
  if (worldState.pollTimer) {
    clearTimeout(worldState.pollTimer);
    worldState.pollTimer = null;
  }
  if (worldState.biliQrPollTimer) {
    clearTimeout(worldState.biliQrPollTimer);
    worldState.biliQrPollTimer = null;
  }
}

export async function loadWorldConfig(fromPoll = false): Promise<void> {
  void refreshAccess();
  try {
    const res = await fetch(apiUrl(`world-config?id=${encodeURIComponent(state.currentId)}`));
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);

    const dot = document.getElementById("world-status-dot");
    const txt = document.getElementById("world-status-text");
    if (dot) dot.classList.toggle("online", Boolean(data.server?.online));
    if (txt) {
      txt.textContent = data.server?.online ? "World 进程在线" : "World 进程未连接";
    }

    worldState.installed = Array.isArray(data.installed) ? data.installed : [];
    worldState.connectors = data.connectors || {};
    worldState.bindings = data.bindings || {};
    worldState.personas = Array.isArray(data.personas) ? data.personas : [];
    worldState.live = data.live || {};

    renderWorldCatalog();
    if (!(fromPoll && worldState.expandedKey)) {
      renderInstalledWorldsList();
    }
    scheduleWorldLivePoll();
  } catch (err) {
    showError(`加载世界配置失败: ${toErrorMessage(err)}`);
  }
}

export function scheduleWorldLivePoll(): void {
  if (worldState.pollTimer) clearTimeout(worldState.pollTimer);
  worldState.pollTimer = null;
  const worldPane = document.getElementById("step-world");
  const isWorldStepActive = Boolean(worldPane && worldPane.style.display !== "none");
  const hasQQBot = worldState.installed.includes("qqbot");
  if (!isWorldStepActive || !hasQQBot || worldState.expandedKey || worldState.savingKey) {
    return;
  }
  const gwState = worldState.live?.qqbot?.gatewayState;
  if (gwState === "connecting" || gwState === "reconnecting" || gwState === "ready") {
    worldState.pollTimer = setTimeout(() => {
      void loadWorldConfig(true);
    }, 2500);
  }
}

export async function refreshBilibiliAuthStatus(): Promise<void> {
  if (worldState.biliQrPollTimer) clearTimeout(worldState.biliQrPollTimer);
  worldState.biliQrPollTimer = null;
  try {
    const res = await fetch(apiUrl("world/bilibili/auth/status"));
    if (!res.ok) return;
    const data = await res.json();
    const prevState = worldState.biliAuth?.qr?.state;
    worldState.biliAuth = data;
    if (worldState.live?.bilibili) {
      worldState.live.bilibili.authenticated = Boolean(data.authenticated);
      worldState.live.bilibili.uid = data.uid || null;
      worldState.live.bilibili.uname = data.uname || null;
      worldState.live.bilibili.qrState = data.qr?.state || "idle";
    }
    if (prevState !== "success" && data.qr?.state === "success") {
      showToast(data.qr.message || "B 站扫码登录成功");
    }
    if (worldState.expandedKey === "bilibili") {
      renderInstalledWorldsList();
      if (data.qr?.active) {
        worldState.biliQrPollTimer = setTimeout(() => {
          void refreshBilibiliAuthStatus();
        }, 1500);
      }
    }
  } catch {
    // Ignore transient poll errors
  }
}

export async function startBilibiliQrLogin(): Promise<void> {
  worldState.biliAuthBusy = true;
  worldState.biliAuth = {
    ...(worldState.biliAuth || {}),
    qr: { active: true, state: "starting", qrDataUrl: null, message: "正在启动真浏览器获取 B 站登录二维码…" },
  };
  renderInstalledWorldsList();
  try {
    const res = await fetch(apiUrl("world/bilibili/auth/qr/start"), { method: "POST" });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    worldState.biliAuth = data;
    worldState.biliAuthBusy = false;
    renderInstalledWorldsList();
    if (data.qr?.active) {
      if (worldState.biliQrPollTimer) clearTimeout(worldState.biliQrPollTimer);
      worldState.biliQrPollTimer = setTimeout(() => {
        void refreshBilibiliAuthStatus();
      }, 1500);
    }
  } catch (err) {
    worldState.biliAuthBusy = false;
    worldState.biliAuth = {
      ...(worldState.biliAuth || {}),
      qr: { active: false, state: "error", qrDataUrl: null, message: `获取二维码失败: ${toErrorMessage(err)}` },
    };
    renderInstalledWorldsList();
    showError(`获取 B 站二维码失败: ${toErrorMessage(err)}`);
  }
}

export async function cancelBilibiliQrLogin(): Promise<void> {
  if (worldState.biliQrPollTimer) clearTimeout(worldState.biliQrPollTimer);
  worldState.biliQrPollTimer = null;
  worldState.biliAuthBusy = true;
  renderInstalledWorldsList();
  try {
    const res = await fetch(apiUrl("world/bilibili/auth/qr/cancel"), { method: "POST" });
    const data = await res.json();
    if (res.ok) worldState.biliAuth = data;
  } catch {
    // Ignore cancel error
  } finally {
    worldState.biliAuthBusy = false;
    renderInstalledWorldsList();
  }
}

export async function logoutBilibiliProfile(): Promise<void> {
  if (worldState.biliQrPollTimer) clearTimeout(worldState.biliQrPollTimer);
  worldState.biliQrPollTimer = null;
  worldState.biliAuthBusy = true;
  renderInstalledWorldsList();
  try {
    const res = await fetch(apiUrl("world/bilibili/auth/logout"), { method: "POST" });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    worldState.biliAuth = data;
    showToast("已退出 B 站账号并重置浏览器 Profile");
    await loadWorldConfig();
  } catch (err) {
    showError(`退出登录失败: ${toErrorMessage(err)}`);
  } finally {
    worldState.biliAuthBusy = false;
    renderInstalledWorldsList();
  }
}

export async function testBilibiliBrowserBrowse(): Promise<void> {
  worldState.biliBrowseBusy = true;
  renderInstalledWorldsList();
  try {
    const res = await fetch(apiUrl("world/bilibili/actions/browse"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ maxItems: 6 }),
    });
    const data = await res.json();
    if (!res.ok || !data.success) {
      throw new Error(data.message || data.error || `HTTP ${res.status}`);
    }
    const items = data.result?.items || [];
    const first = items[0]?.title ? `（如：${items[0].title.slice(0, 26)}）` : "";
    showToast(`真浏览器刷新成功，获取 ${items.length} 条推荐${first}`);
    await loadWorldConfig();
    await refreshBilibiliAuthStatus();
  } catch (err) {
    showError(`B 站真浏览器刷流失败: ${toErrorMessage(err)}`);
  } finally {
    worldState.biliBrowseBusy = false;
    renderInstalledWorldsList();
  }
}

export async function bindWorldPersona(connector: string, personaId: string): Promise<void> {
  try {
    const res = await fetch(apiUrl("world-config"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "bind",
        connector,
        personaId,
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    showToast(data.message || "绑定已更新");
    await loadWorldConfig();
  } catch (err) {
    showError(toErrorMessage(err));
  }
}

export async function installWorld(connector: string): Promise<void> {
  try {
    const res = await fetch(apiUrl("world-config"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: state.currentId,
        action: "install",
        connector,
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);

    const panel = document.getElementById("world-catalog-panel");
    if (panel) panel.style.display = "none";

    worldState.expandedKey = connector;
    showToast(data.message || "已安装外部世界");
    await loadWorldConfig();
    if (connector === "bilibili") {
      void refreshBilibiliAuthStatus();
    }
  } catch (err) {
    showError(toErrorMessage(err));
  }
}

export async function uninstallWorld(connector: string): Promise<void> {
  try {
    const res = await fetch(apiUrl("world-config"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: state.currentId,
        action: "uninstall",
        connector,
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);

    if (worldState.expandedKey === connector) {
      worldState.expandedKey = null;
    }
    delete worldState.draftByKey[connector];
    delete worldState.inlineErrorByKey[connector];
    showToast(data.message || "已移除外部世界");
    await loadWorldConfig();
  } catch (err) {
    showError(toErrorMessage(err));
  }
}

export async function saveWorldConnector(connector: string, testConnection: boolean): Promise<void> {
  let config: Record<string, unknown> = {};
  if (connector === "qqbot") {
    config = {
      appId: inputById("qqbot-app-id")?.value.trim() || "",
      appSecret: inputById("qqbot-app-secret")?.value.trim() || "",
      defaultPersona: selectById("qqbot-persona")?.value || "",
      transport: selectById("qqbot-transport")?.value || "websocket",
      sandbox: selectById("qqbot-sandbox")?.value === "true",
    };
  } else if (connector === "bilibili") {
    config = {
      rooms: inputById("bili-rooms")?.value.trim() || "",
      videoTargets: inputById("bili-videos")?.value.trim() || "",
      dmTargets: inputById("bili-dms")?.value.trim() || "",
    };
  } else if (connector === "web") {
    config = {
      channelId: inputById("web-channel-id")?.value.trim() || "",
      initialSessions: inputById("web-sessions")?.value.trim() || "",
    };
  } else if (connector === "channel") {
    config = {
      channels: inputById("channel-list")?.value.trim() || "",
    };
  }

  worldState.savingKey = connector;
  worldState.inlineErrorByKey[connector] = "";
  if (connector === "qqbot") {
    const { appSecret: _omitSecret, ...safeDraft } = config;
    worldState.draftByKey.qqbot = safeDraft;
  }
  renderInstalledWorldsList();

  try {
    const res = await fetch(apiUrl("world-config"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: state.currentId,
        action: "configure",
        connector,
        config,
        testConnection,
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    if (data.success === false) {
      // Keep the card expanded with the user's draft values + exact inline diagnostic.
      worldState.inlineErrorByKey[connector] = data.error || data.message || "连接校验失败";
      worldState.savingKey = null;
      await loadWorldConfig();
      return;
    }
    worldState.inlineErrorByKey[connector] = "";
    delete worldState.draftByKey[connector];
    worldState.savingKey = null;
    worldState.expandedKey = null;
    showToast(data.message || "配置已保存");
    await loadWorldConfig();
  } catch (err) {
    worldState.savingKey = null;
    worldState.inlineErrorByKey[connector] = toErrorMessage(err);
    renderInstalledWorldsList();
    showError(toErrorMessage(err));
  }
}
