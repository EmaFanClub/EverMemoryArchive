import { apiUrl, fmtClock, showError, showToast, state, toErrorMessage } from "./state.js";
import { WorldStageController } from "./world-stage.js";
import { loadBudgetSummary } from "./budget.js";

interface KernelWorldObject {
  objectId: string;
  placeId: string;
  name: string;
  description: string;
  stateText: string;
  interactionCount: number;
  lastInteractedBy?: string;
  lastInteractedAt?: number;
}

interface KernelCommitReceipt {
  accepted?: boolean;
  reasonCode?: string;
  actionId?: string;
  [key: string]: unknown;
}

interface KernelProactivePreference {
  personaId?: string;
  category: string;
  enabled: boolean;
  pausedUntilMs: number | null;
  consecutiveUnanswered?: number;
  pauseReason?: string | null;
  updatedAt?: number;
}

interface KernelProactiveCandidate {
  candidateId: string;
  category: string;
  dayDate?: string;
  sourceType?: string;
  title?: string;
  reason?: string;
  status: string;
  createdAt?: number;
}

interface KernelProactiveDecision {
  decisionId: string;
  candidateId?: string;
  category: string;
  channelId?: string;
  decision: string;
  reasonCode?: string;
  requiresModelCall?: boolean;
  shadowOnly?: boolean;
  createdAt?: number;
}

interface KernelProactiveAudit {
  preferences?: KernelProactivePreference[];
  candidates?: KernelProactiveCandidate[];
  decisions?: KernelProactiveDecision[];
}

interface KernelBilibiliSenseResponse {
  ok?: boolean;
  status?: string;
  evidenceTier?: string;
  degradedByBudget?: boolean;
  bvid?: string;
  title?: string;
  summary?: string;
  error?: string;
  snapshot?: KernelSnapshotPayload["snapshot"];
}

interface KernelSnapshotPayload {
  ok: boolean;
  personaId: string | null;
  revision?: number;
  killSwitches?: Record<string, boolean>;
  proactivePreferences?: KernelProactivePreference[];
  snapshot: {
    places?: Array<{ placeId: string; name: string; isPrivate?: boolean }>;
    presence: {
      personaId: string;
      currentLocationId: string;
      posture: string;
      factToken: string;
      authorityEpoch: number;
      runtimeGeneration: number;
      enabled: boolean;
    };
    opportunity: {
      currentLocation: { placeId: string; name: string; description: string };
      allowedTransitions: Array<{
        actionId: string;
        kind: string;
        label: string;
        targetLocationId?: string;
        targetObjectId?: string;
      }>;
    };
    objects?: KernelWorldObject[];
    goals: Array<{
      goalId: string;
      title: string;
      status: string;
      progressCount: number;
      targetCount: number;
    }>;
    proposals: Array<{
      proposalId: string;
      title: string;
      suggestedActionId: string;
      status: string;
      rescheduledNote?: string;
    }>;
    recentEvents: Array<{
      eventId: string;
      summary: string;
      factToken: string;
      locationId: string;
    }>;
    episodes: Array<{
      episodeId: string;
      dayDate: string;
      title: string;
      summary: string;
      surfaces: string[];
    }>;
    guardSummary: {
      totalRecords: number;
      completed: number;
      deliveryUnknown: number;
      leased: number;
      needsAttentionActivities: number;
    };
  } | null;
}

const KILL_SWITCH_ITEMS: Array<{
  key: string;
  label: string;
  desc: string;
  defaultDisabled: boolean;
}> = [
  { key: "autonomous_cycle", label: "自主行动周期", desc: "定时/手动世界行动", defaultDisabled: false },
  { key: "proactive_outbound", label: "主动外发总闸", desc: "跨渠道主动消息总开关", defaultDisabled: false },
  { key: "bilibili_sense", label: "B站只读感知", desc: "浏览/查看/画面/音频", defaultDisabled: false },
  { key: "bilibili_write", label: "B站公开发布", desc: "默认锁定·禁发评论动态", defaultDisabled: true },
  { key: "qq_proactive", label: "QQ 主动私聊", desc: "QQ 主动分享触达", defaultDisabled: false },
  { key: "world_evolution", label: "角落世界演变", desc: "环境与事物状态演变", defaultDisabled: false },
  { key: "proactive_candidate", label: "主动候选评估", desc: "筛选与生成主动分享候选", defaultDisabled: false },
  { key: "qq_group_observer", label: "QQ 群主动观察", desc: "默认锁定·禁群聊主动发言", defaultDisabled: true },
  { key: "dreaming", label: "记忆做梦整理", desc: "D0/D1 记忆巩固与归纳", defaultDisabled: false },
  { key: "sse", label: "SSE 实时推送", desc: "内核无效化自动刷新", defaultDisabled: false },
];

const PROACTIVE_CATEGORY_META: Record<string, { label: string; desc: string }> = {
  commitment_followup: { label: "约定跟进", desc: "已接受提案与目标提醒" },
  life_share: { label: "日常分享", desc: "世界见闻与 B 站感知分享" },
  thought_share: { label: "灵感随想", desc: "阶段性感受与随笔想法" },
  user_checkin: { label: "轻声问候", desc: "日常关心与状态问候" },
  social_chat: { label: "闲聊互动", desc: "轻松话题与日常闲聊" },
};

const DEFAULT_KILL_SWITCHES: Record<string, boolean> = Object.fromEntries(
  KILL_SWITCH_ITEMS.map((item) => [item.key, item.defaultDisabled]),
);

let latestSnapshot: KernelSnapshotPayload["snapshot"] = null;
let latestRevision: number | null = null;
let latestKillSwitches: Record<string, boolean> = { ...DEFAULT_KILL_SWITCHES };
let latestProactivePrefs: KernelProactivePreference[] = [];
let latestProactiveAudit: KernelProactiveAudit | null = null;
let lastRenderedPersonaId: string | null = null;

let kernelEventSource: EventSource | null = null;
let sseReconnectTimer: ReturnType<typeof setTimeout> | null = null;
let sseReconnectAttempts = 0;
let snapshotRefreshInFlight = false;
let snapshotRefreshQueued = false;

const worldStage = new WorldStageController({
  onMoveTo: async (targetLocationId: string) => {
    await moveToLocation(targetLocationId);
  },
  onInteractObject: async (objectId: string) => {
    return await submitKernelIntent(`interact:${objectId}`);
  },
  onTriggerTransition: async (actionId: string) => {
    return await submitKernelIntent(actionId);
  },
  onNotify: (msg: string) => {
    showToast(msg);
  },
});

function esc(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

async function kernelFetch<T>(subPath: string, init?: RequestInit): Promise<T> {
  const res = await fetch(apiUrl(subPath), {
    ...init,
    headers: {
      ...(init?.body ? { "content-type": "application/json" } : {}),
      ...(init?.headers || {}),
    },
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string | { message?: string; code?: string } };
  if (!res.ok && !(data as { receipt?: unknown }).receipt) {
    const errMsg = typeof data.error === "string"
      ? data.error
      : (data.error && typeof data.error === "object" ? (data.error.message || data.error.code) : "");
    throw new Error(errMsg || `HTTP ${res.status}`);
  }
  return data;
}

function isKernelViewActive(): boolean {
  if (state.step === "kernel") return true;
  const view = document.getElementById("step-kernel");
  return Boolean(view && view.style.display !== "none");
}

function setSseStatus(
  mode: "connecting" | "connected" | "reconnecting" | "disabled" | "unsupported",
  detail?: string,
): void {
  const el = document.getElementById("kernel-sse-status");
  if (!el) return;
  el.classList.remove("is-ok", "is-err", "is-warn");
  if (mode === "connected") {
    el.textContent = latestRevision != null ? `SSE 实时 · #${latestRevision}` : "SSE 实时同步";
    el.classList.add("is-ok");
  } else if (mode === "connecting") {
    el.textContent = "SSE 连接中...";
  } else if (mode === "reconnecting") {
    el.textContent = "SSE 重连中...";
    el.classList.add("is-warn");
  } else if (mode === "disabled") {
    el.textContent = "SSE 已熔断";
    el.classList.add("is-err");
  } else {
    el.textContent = "SSE 不可用";
  }
  el.title = detail || el.textContent || "";
}

function closeKernelStream(): void {
  if (sseReconnectTimer) {
    clearTimeout(sseReconnectTimer);
    sseReconnectTimer = null;
  }
  if (kernelEventSource) {
    try {
      kernelEventSource.close();
    } catch {
      // ignore close errors
    }
    kernelEventSource = null;
  }
}

function scheduleSnapshotRefresh(): void {
  if (snapshotRefreshInFlight) {
    snapshotRefreshQueued = true;
    return;
  }
  snapshotRefreshInFlight = true;
  void loadKernelSnapshot()
    .catch(() => {
      // errors are surfaced by loadKernelSnapshot
    })
    .finally(() => {
      snapshotRefreshInFlight = false;
      if (snapshotRefreshQueued) {
        snapshotRefreshQueued = false;
        scheduleSnapshotRefresh();
      }
    });
}

function connectKernelStream(force = false): void {
  if (typeof EventSource === "undefined") {
    setSseStatus("unsupported");
    return;
  }
  if (latestKillSwitches.sse === true) {
    closeKernelStream();
    setSseStatus("disabled", "sse Kill Switch 已关闭");
    return;
  }
  if (!force && kernelEventSource && kernelEventSource.readyState !== EventSource.CLOSED) {
    return;
  }
  closeKernelStream();
  setSseStatus("connecting");

  const es = new EventSource(apiUrl("/kernel/stream"));
  kernelEventSource = es;

  es.onopen = () => {
    if (kernelEventSource !== es) return;
    sseReconnectAttempts = 0;
    setSseStatus("connected");
  };

  es.addEventListener("invalidate", (evt: Event) => {
    if (kernelEventSource !== es) return;
    const msg = evt as MessageEvent<string>;
    let payload: {
      personaId?: string;
      revision?: number;
      factToken?: string;
      reason?: string;
    } = {};
    try {
      payload = msg.data ? (JSON.parse(msg.data) as typeof payload) : {};
    } catch {
      payload = {};
    }
    if (typeof payload.revision === "number" && Number.isFinite(payload.revision)) {
      latestRevision = payload.revision;
    }
    const detailParts = [payload.reason, payload.factToken].filter(Boolean);
    setSseStatus("connected", detailParts.length ? detailParts.join(" · ") : undefined);

    const targetPid = payload.personaId;
    const matchesCurrentPersona =
      !targetPid ||
      targetPid === "*" ||
      (Boolean(state.currentId) && targetPid === state.currentId);

    if (matchesCurrentPersona && isKernelViewActive()) {
      scheduleSnapshotRefresh();
    }
  });

  es.onerror = () => {
    if (kernelEventSource !== es) return;
    if (latestKillSwitches.sse === true) {
      closeKernelStream();
      setSseStatus("disabled", "sse Kill Switch 已关闭");
      return;
    }
    setSseStatus("reconnecting");
    if (es.readyState === EventSource.CLOSED) {
      try {
        es.close();
      } catch {
        // ignore close errors
      }
      kernelEventSource = null;
      if (!sseReconnectTimer) {
        const delayMs = Math.min(15000, 1500 * Math.pow(2, sseReconnectAttempts));
        sseReconnectAttempts += 1;
        sseReconnectTimer = setTimeout(() => {
          sseReconnectTimer = null;
          connectKernelStream(true);
        }, delayMs);
      }
    }
  };
}

function setCycleOutput(opts: {
  text: string;
  statusText: string;
  tone?: "idle" | "ok" | "err";
}): void {
  const wrap = document.getElementById("kernel-cycle-wrap") as HTMLDetailsElement | null;
  const outputEl = document.getElementById("kernel-cycle-output");
  const statusEl = document.getElementById("kernel-cycle-status");
  if (wrap) {
    wrap.style.display = "block";
    wrap.open = true;
  }
  if (outputEl) {
    outputEl.textContent = opts.text;
  }
  if (statusEl) {
    statusEl.textContent = opts.statusText;
    statusEl.classList.remove("is-ok", "is-err");
    if (opts.tone === "ok") statusEl.classList.add("is-ok");
    if (opts.tone === "err") statusEl.classList.add("is-err");
  }
}

function renderKillSwitches(switches?: Record<string, boolean>): void {
  if (switches) {
    latestKillSwitches = { ...DEFAULT_KILL_SWITCHES, ...switches };
  }
  const container = document.getElementById("kernel-kill-switches");
  const summaryEl = document.getElementById("kernel-kill-switch-summary");
  if (!container) return;

  const disabledCount = KILL_SWITCH_ITEMS.filter((item) => Boolean(latestKillSwitches[item.key])).length;
  const activeCount = KILL_SWITCH_ITEMS.length - disabledCount;
  if (summaryEl) {
    summaryEl.textContent = `放行 ${activeCount} · 熔断/锁定 ${disabledCount}`;
  }

  container.innerHTML = KILL_SWITCH_ITEMS.map((item) => {
    const isDisabled = Boolean(latestKillSwitches[item.key]);
    const stateLabel = isDisabled
      ? item.defaultDisabled
        ? "已锁定"
        : "已熔断"
      : "已放行";
    const lockTag =
      item.defaultDisabled && isDisabled
        ? `<span class="kernel-mini-tag is-lock">默认锁定</span>`
        : "";
    return `
      <div class="kernel-switch-item ${isDisabled ? "is-disabled" : "is-enabled"}">
        <div class="kernel-switch-meta">
          <div class="kernel-switch-title-row">
            <span class="kernel-switch-label">${esc(item.label)}</span>
            ${lockTag}
          </div>
          <div class="kernel-switch-key-row">
            <code class="kernel-switch-key">${esc(item.key)}</code>
            <span class="kernel-switch-desc">${esc(item.desc)}</span>
          </div>
        </div>
        <button
          type="button"
          class="kernel-switch-btn ${isDisabled ? "is-off" : "is-on"}"
          role="switch"
          aria-checked="${isDisabled ? "false" : "true"}"
          aria-label="${esc(item.label)} (${esc(item.key)})"
          data-kill-switch="${esc(item.key)}"
          data-disabled="${isDisabled ? "true" : "false"}"
        >
          <span class="kernel-switch-dot" aria-hidden="true"></span>
          <span>${stateLabel}</span>
        </button>
      </div>`;
  }).join("");

  container.querySelectorAll<HTMLButtonElement>("[data-kill-switch]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const key = btn.getAttribute("data-kill-switch") || "";
      if (!key) return;
      const curDisabled = btn.getAttribute("data-disabled") === "true";
      const nextDisabled = !curDisabled;
      btn.disabled = true;
      try {
        const res = await kernelFetch<{ ok: boolean; killSwitches?: Record<string, boolean> }>(
          "/kernel/kill-switch",
          {
            method: "POST",
            body: JSON.stringify({ key, disabled: nextDisabled }),
          },
        );
        if (res.killSwitches) {
          renderKillSwitches(res.killSwitches);
        } else {
          latestKillSwitches[key] = nextDisabled;
          renderKillSwitches();
        }
        if (key === "sse") {
          if (latestKillSwitches.sse) {
            closeKernelStream();
            setSseStatus("disabled", "sse Kill Switch 已关闭");
          } else {
            connectKernelStream(true);
          }
        }
        const itemLabel = KILL_SWITCH_ITEMS.find((i) => i.key === key)?.label || key;
        showToast(`${itemLabel}已${nextDisabled ? "关闭/锁定" : "放行"}`);
      } catch (err) {
        showError(`切换开关失败：${toErrorMessage(err)}`);
      } finally {
        btn.disabled = false;
      }
    });
  });
}

function renderBilibiliResult(res: KernelBilibiliSenseResponse | null, errorMsg?: string): void {
  const resultEl = document.getElementById("kernel-bilibili-result");
  const statusPill = document.getElementById("kernel-bilibili-status");
  if (!resultEl) return;

  if (errorMsg) {
    if (statusPill) {
      statusPill.textContent = "失败";
      statusPill.classList.remove("is-ok");
      statusPill.classList.add("is-err");
    }
    resultEl.innerHTML = `<div class="kernel-empty-state is-error">感知失败：${esc(errorMsg)}</div>`;
    return;
  }

  if (!res) {
    if (statusPill) {
      statusPill.textContent = "待命";
      statusPill.classList.remove("is-ok", "is-err");
    }
    resultEl.innerHTML = `<div class="kernel-empty-state">选择模式后点击「逛 B 站感知」，展示真实 evidenceTier 与预算降级状态。</div>`;
    return;
  }

  const isFailed = res.ok === false || res.status === "blocked" || res.status === "error";
  if (statusPill) {
    statusPill.textContent = res.status || (isFailed ? "未完成" : "已完成");
    statusPill.classList.remove("is-ok", "is-err");
    statusPill.classList.add(isFailed ? "is-err" : "is-ok");
  }

  const tierText = res.evidenceTier || "unknown";
  const degradedBadge = res.degradedByBudget
    ? `<span class="kernel-mini-tag is-warn">degradedByBudget · 预算降级</span>`
    : `<span class="kernel-mini-tag is-ok">预算正常</span>`;
  const bvidTag = res.bvid ? `<code class="kernel-switch-key">${esc(res.bvid)}</code>` : "";

  resultEl.innerHTML = `
    <div class="kernel-bilibili-card-inner">
      <div class="kernel-bilibili-badges">
        <span class="kernel-mini-tag">${esc(res.status || "observed")}</span>
        <span class="kernel-mini-tag is-tier">evidenceTier: ${esc(tierText)}</span>
        ${degradedBadge}
        ${bvidTag}
      </div>
      <div class="kernel-bilibili-title">${esc(res.title || "未获取到视频标题")}</div>
      <div class="kernel-bilibili-summary">${esc(res.summary || "暂无感知摘要")}</div>
    </div>`;
}

function renderProactivePreferences(prefs?: KernelProactivePreference[]): void {
  if (prefs) {
    latestProactivePrefs = prefs;
  }
  const listEl = document.getElementById("kernel-proactive-prefs");
  const countEl = document.getElementById("kernel-proactive-prefs-count");
  if (!listEl) return;

  if (!state.currentId) {
    if (countEl) countEl.textContent = "0 类";
    listEl.innerHTML = `<div class="kernel-empty-state">请先创建或选择一位角色。</div>`;
    return;
  }

  const items = latestProactivePrefs;
  if (countEl) countEl.textContent = `${items.length} 类`;

  if (!items.length) {
    listEl.innerHTML = `<div class="kernel-empty-state">暂无主动分享偏好记录（等待审计接口返回）。</div>`;
    return;
  }

  const now = Date.now();
  listEl.innerHTML = items
    .map((pref) => {
      const meta = PROACTIVE_CATEGORY_META[pref.category] || {
        label: pref.category,
        desc: "主动触达分类",
      };
      const isPaused = typeof pref.pausedUntilMs === "number" && pref.pausedUntilMs > now;
      const statusText = !pref.enabled
        ? "已关闭"
        : isPaused
          ? `暂停至 ${fmtClock(pref.pausedUntilMs)}${pref.pauseReason ? ` (${pref.pauseReason})` : ""}`
          : "已开启";
      const unansweredText =
        typeof pref.consecutiveUnanswered === "number" && pref.consecutiveUnanswered > 0
          ? ` · 连续未回复 ${pref.consecutiveUnanswered}`
          : "";

      return `
        <div class="kernel-pref-row" data-pref-category="${esc(pref.category)}">
          <div class="kernel-pref-info">
            <div class="kernel-pref-title-row">
              <strong>${esc(meta.label)}</strong>
              <code class="kernel-switch-key">${esc(pref.category)}</code>
            </div>
            <div class="meta-label">${esc(meta.desc)} · ${esc(statusText)}${esc(unansweredText)}</div>
          </div>
          <div class="kernel-actions-row">
            ${
              isPaused
                ? `<button class="btn btn-secondary btn-sm" type="button" data-pref-reset="${esc(pref.category)}">解除 1 周暂停</button>`
                : pref.enabled
                  ? `<button class="btn btn-ghost btn-sm" type="button" data-pref-pause="${esc(pref.category)}">暂停 1 周</button>`
                  : ""
            }
            <button
              class="btn ${pref.enabled ? "btn-secondary" : "btn-primary"} btn-sm"
              type="button"
              data-pref-toggle="${esc(pref.category)}"
              data-pref-enabled="${pref.enabled ? "true" : "false"}"
            >${pref.enabled ? "关闭" : "开启"}</button>
          </div>
        </div>`;
    })
    .join("");

  listEl.querySelectorAll<HTMLButtonElement>("[data-pref-toggle]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!state.currentId) return;
      const category = btn.getAttribute("data-pref-toggle") || "";
      const curEnabled = btn.getAttribute("data-pref-enabled") === "true";
      btn.disabled = true;
      try {
        await updateProactivePreference({ category, enabled: !curEnabled });
      } finally {
        btn.disabled = false;
      }
    });
  });

  listEl.querySelectorAll<HTMLButtonElement>("[data-pref-reset]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!state.currentId) return;
      const category = btn.getAttribute("data-pref-reset") || "";
      btn.disabled = true;
      try {
        await updateProactivePreference({
          category,
          enabled: true,
          pausedUntilMs: null,
          pauseReason: "",
        });
        showToast("已解除 1 周暂停");
      } finally {
        btn.disabled = false;
      }
    });
  });

  listEl.querySelectorAll<HTMLButtonElement>("[data-pref-pause]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!state.currentId) return;
      const category = btn.getAttribute("data-pref-pause") || "";
      btn.disabled = true;
      try {
        await updateProactivePreference({
          category,
          pausedUntilMs: Date.now() + 7 * 86_400_000,
          pauseReason: "manual_pause_7d",
        });
        showToast("已暂停该分类 1 周");
      } finally {
        btn.disabled = false;
      }
    });
  });
}

function renderProactiveAudit(audit: KernelProactiveAudit | null, errorMsg?: string): void {
  latestProactiveAudit = audit;
  const el = document.getElementById("kernel-proactive-audit");
  const countEl = document.getElementById("kernel-proactive-audit-count");
  if (!el) return;

  if (!state.currentId) {
    if (countEl) countEl.textContent = "0 条";
    el.innerHTML = `<div class="kernel-empty-state">请先创建或选择一位角色。</div>`;
    return;
  }

  if (errorMsg) {
    if (countEl) countEl.textContent = "不可用";
    el.innerHTML = `<div class="kernel-empty-state">审计加载暂不可用：${esc(errorMsg)}</div>`;
    return;
  }

  const candidates = Array.isArray(audit?.candidates) ? audit.candidates : [];
  const decisions = Array.isArray(audit?.decisions) ? audit.decisions : [];

  if (countEl) {
    countEl.textContent = `候选 ${candidates.length} · 决策 ${decisions.length}`;
  }

  if (candidates.length === 0 && decisions.length === 0) {
    el.innerHTML = `<div class="kernel-empty-state">暂无候选或主动决策审计记录，可点击右上角「Shadow 预演」试运行（0 真实外发）。</div>`;
    return;
  }

  const recentDecisions = decisions.slice(0, 8);
  const recentCandidates = candidates.slice(0, 6);

  const decisionsHtml = recentDecisions.length
    ? recentDecisions
        .map((d) => {
          const catLabel = PROACTIVE_CATEGORY_META[d.category]?.label || d.category;
          const decisionTone =
            d.decision === "admit"
              ? "is-ok"
              : d.decision === "shadow"
                ? "is-tier"
                : d.decision === "suppress"
                  ? "is-warn"
                  : "";
          return `
            <div class="kernel-audit-row">
              <div class="kernel-audit-top">
                <span class="kernel-mini-tag ${decisionTone}">${esc(d.decision)}</span>
                <strong>${esc(catLabel)}</strong>
                ${d.shadowOnly ? `<span class="kernel-mini-tag is-tier">Shadow</span>` : ""}
                <span class="kernel-mini-tag">${d.requiresModelCall ? "模型生成" : "0 模型"}</span>
                ${d.channelId ? `<span class="meta-label">${esc(d.channelId)}</span>` : ""}
              </div>
              <div class="kernel-audit-meta">
                <code class="kernel-switch-key">${esc(d.reasonCode || "-")}</code>
                ${d.createdAt ? `<span class="meta-label">${esc(fmtClock(d.createdAt))}</span>` : ""}
              </div>
            </div>`;
        })
        .join("")
    : `<div class="meta-label">暂无近期决策记录</div>`;

  const candidatesHtml = recentCandidates.length
    ? recentCandidates
        .map((c) => {
          const catLabel = PROACTIVE_CATEGORY_META[c.category]?.label || c.category;
          return `
            <div class="kernel-audit-row">
              <div class="kernel-audit-top">
                <span class="kernel-mini-tag">${esc(c.status)}</span>
                <strong>${esc(c.title || catLabel)}</strong>
                <span class="meta-label">${esc(catLabel)}${c.sourceType ? ` · ${esc(c.sourceType)}` : ""}</span>
              </div>
              <div class="kernel-audit-meta">
                <span>${esc(c.reason || "-")}</span>
                ${c.dayDate ? `<span class="meta-label">${esc(c.dayDate)}</span>` : ""}
              </div>
            </div>`;
        })
        .join("")
    : `<div class="meta-label">暂无近期候选记录</div>`;

  el.innerHTML = `
    <div class="kernel-audit-group">
      <div class="kernel-audit-group-label">近期决策 (${decisions.length})</div>
      <div class="kernel-audit-items">${decisionsHtml}</div>
    </div>
    <div class="kernel-audit-group">
      <div class="kernel-audit-group-label">近期候选 (${candidates.length})</div>
      <div class="kernel-audit-items">${candidatesHtml}</div>
    </div>`;
}

async function updateProactivePreference(input: {
  category: string;
  enabled?: boolean;
  pausedUntilMs?: number | null;
  pauseReason?: string;
}): Promise<void> {
  if (!state.currentId) return;
  try {
    const res = await kernelFetch<{
      ok: boolean;
      preferences?: KernelProactivePreference[];
      preference?: KernelProactivePreference;
    }>("/kernel/proactive-preferences", {
      method: "POST",
      body: JSON.stringify({
        id: state.currentId,
        ...input,
      }),
    });
    if (Array.isArray(res.preferences)) {
      renderProactivePreferences(res.preferences);
    } else if (res.preference) {
      const next = [...latestProactivePrefs];
      const idx = next.findIndex((p) => p.category === res.preference?.category);
      if (idx >= 0) next[idx] = res.preference;
      else next.push(res.preference);
      renderProactivePreferences(next);
    }
    await loadProactiveAudit(state.currentId);
  } catch (err) {
    showError(`更新主动偏好失败：${toErrorMessage(err)}`);
  }
}

async function loadProactiveAudit(personaId: string): Promise<void> {
  if (!personaId) {
    renderProactivePreferences([]);
    renderProactiveAudit(null);
    return;
  }
  try {
    const res = await kernelFetch<{ ok: boolean; audit?: KernelProactiveAudit }>(
      `/kernel/proactive-audit?id=${encodeURIComponent(personaId)}`,
    );
    const audit = res.audit || null;
    if (Array.isArray(audit?.preferences)) {
      renderProactivePreferences(audit.preferences);
    }
    renderProactiveAudit(audit);
  } catch (err) {
    renderProactiveAudit(null, toErrorMessage(err));
  }
}

function renderObjects(snap: KernelSnapshotPayload["snapshot"]): void {
  const listEl = document.getElementById("kernel-objects-list");
  const countEl = document.getElementById("kernel-objects-count");
  const placeMetaEl = document.getElementById("kernel-objects-place-meta");
  const evolveBtn = document.getElementById("btn-kernel-evolve") as HTMLButtonElement | null;
  const evolveInput = document.getElementById("kernel-evolve-note") as HTMLInputElement | null;

  if (!listEl) return;

  if (!snap) {
    listEl.innerHTML = `<div class="kernel-empty-state">请先创建或导入一位角色，再查看当前地点的可交互事物。</div>`;
    if (countEl) countEl.textContent = "0 项事物";
    if (placeMetaEl) placeMetaEl.textContent = "";
    if (evolveBtn) evolveBtn.disabled = true;
    if (evolveInput) evolveInput.disabled = true;
    return;
  }

  const isSleeping = snap.presence?.posture === "sleeping";
  if (evolveBtn) evolveBtn.disabled = isSleeping;
  if (evolveInput) evolveInput.disabled = isSleeping;

  const loc = snap.opportunity.currentLocation;
  if (placeMetaEl) {
    placeMetaEl.textContent = `${loc.name} · ${loc.description}`;
  }

  const objects = Array.isArray(snap.objects) ? snap.objects : [];
  if (countEl) {
    countEl.textContent = `${objects.length} 项事物`;
  }

  if (objects.length === 0) {
    listEl.innerHTML = `<div class="kernel-empty-state">当前地点暂无可交互事物（可在下方输入对角落的布置或演变想法）。</div>`;
    return;
  }

  listEl.innerHTML = objects
    .map(
      (obj) => `
      <div class="kernel-object-item" data-object-id="${esc(obj.objectId)}">
        <div>
          <div class="kernel-object-top">
            <span class="kernel-object-name">${esc(obj.name)}</span>
            <span class="kernel-object-count">互动 ${obj.interactionCount} 次</span>
          </div>
          <div class="kernel-object-desc">${esc(obj.description)}</div>
          <div class="kernel-object-state">状态：${esc(obj.stateText)}</div>
        </div>
        <div class="kernel-object-actions">
          <input
            type="text"
            class="field-input field-input-sm kernel-object-note"
            data-object-note="${esc(obj.objectId)}"
            aria-label="${esc(obj.name)} 互动附言"
            maxlength="120"
            placeholder="${isSleeping ? "入睡期间暂不可互动" : "附言（可选，直接点互动使用默认）"}"
            ${isSleeping ? "disabled" : ""}
          />
          <button
            class="btn btn-secondary btn-sm"
            type="button"
            data-object-interact="${esc(obj.objectId)}"
            ${isSleeping ? 'disabled title="Atori 入睡期间不可操作角色"' : ""}
          >互动</button>
        </div>
      </div>`,
    )
    .join("");

  listEl.querySelectorAll<HTMLInputElement>("[data-object-note]").forEach((input) => {
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        if (e.isComposing || e.keyCode === 229) {
          e.preventDefault();
          return;
        }
        e.preventDefault();
        const objectId = input.getAttribute("data-object-note") || "";
        const btn = listEl.querySelector<HTMLButtonElement>(
          `[data-object-interact="${CSS.escape(objectId)}"]`,
        );
        btn?.click();
      }
    });
  });

  listEl.querySelectorAll<HTMLButtonElement>("[data-object-interact]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const objectId = btn.getAttribute("data-object-interact") || "";
      if (!objectId) return;
      const noteInput = listEl.querySelector<HTMLInputElement>(
        `[data-object-note="${CSS.escape(objectId)}"]`,
      );
      const note = noteInput?.value.trim() || undefined;
      btn.disabled = true;
      const prevLabel = btn.textContent;
      btn.textContent = "互动中...";
      try {
        const accepted = await submitKernelIntent(`interact:${objectId}`, undefined, note);
        if (accepted && noteInput) {
          noteInput.value = "";
        }
      } finally {
        btn.disabled = false;
        btn.textContent = prevLabel || "互动";
      }
    });
  });
}

function renderSnapshot(snap: KernelSnapshotPayload["snapshot"]): void {
  latestSnapshot = snap;
  worldStage.setSnapshot(snap);
  const cards = document.getElementById("kernel-presence-cards");
  const tokenEl = document.getElementById("kernel-fact-token");
  const transEl = document.getElementById("kernel-transitions");
  const goalsEl = document.getElementById("kernel-goals-list");
  const propsEl = document.getElementById("kernel-proposals-list");
  const epsEl = document.getElementById("kernel-episodes-list");
  const evtsEl = document.getElementById("kernel-events-list");
  const guardEl = document.getElementById("kernel-guard-summary");

  if (!cards || !tokenEl || !transEl || !goalsEl || !propsEl || !epsEl || !evtsEl || !guardEl) {
    return;
  }

  renderObjects(snap);
  const objPlaceSel = document.getElementById("select-new-object-place") as HTMLSelectElement | null;
  if (objPlaceSel && snap?.places) {
    const prevVal = objPlaceSel.value;
    objPlaceSel.innerHTML = snap.places
      .filter((pl) => !pl.isPrivate)
      .map((pl) => `<option value="${esc(pl.placeId)}">${esc(pl.name)} (${esc(pl.placeId)})</option>`)
      .join("");
    if (prevVal && Array.from(objPlaceSel.options).some((o) => o.value === prevVal)) {
      objPlaceSel.value = prevVal;
    }
  }

  if (!snap) {
    cards.innerHTML = `<div class="kernel-stat"><div class="kernel-stat-label">状态</div><div class="kernel-stat-val">请先创建或导入一位角色</div></div>`;
    tokenEl.textContent = "factToken: -";
    transEl.innerHTML = "";
    goalsEl.innerHTML = "";
    propsEl.innerHTML = "";
    epsEl.innerHTML = "";
    evtsEl.innerHTML = "";
    guardEl.textContent = "";
    return;
  }

  const p = snap.presence;
  const loc = snap.opportunity.currentLocation;
  cards.innerHTML = [
    ["当前位置", `${esc(loc.name)} (${esc(loc.placeId)})`],
    ["状态 / 姿态", `${p.enabled ? "已启用" : "已禁用(保护)"} · ${esc(p.posture)}`],
    ["Authority / Gen", `epoch=${p.authorityEpoch} · gen=${p.runtimeGeneration}`],
    ["位置说明", esc(loc.description)],
  ]
    .map(
      ([label, val]) =>
        `<div class="kernel-stat"><div class="kernel-stat-label">${label}</div><div class="kernel-stat-val">${val}</div></div>`,
    )
    .join("");

  tokenEl.textContent = `factToken: ${p.factToken}`;

  const isSleeping = p.posture === "sleeping";
  const autoCycleBtn = document.getElementById("btn-kernel-auto-cycle") as HTMLButtonElement | null;
  const proactiveBtn = document.getElementById("btn-kernel-proactive-qq") as HTMLButtonElement | null;
  const chatSendBtn = document.getElementById("btn-use-send") as HTMLButtonElement | null;
  const chatInput = document.getElementById("use-chat-input") as HTMLTextAreaElement | null;
  if (autoCycleBtn) autoCycleBtn.disabled = isSleeping;
  if (proactiveBtn) proactiveBtn.disabled = isSleeping;
  const lifeStepBtn = document.getElementById("btn-trigger-life-step") as HTMLButtonElement | null;
  if (lifeStepBtn) lifeStepBtn.disabled = isSleeping;
  const genPlanBtn = document.getElementById("btn-generate-daily-plan") as HTMLButtonElement | null;
  if (genPlanBtn) genPlanBtn.disabled = isSleeping;
  if (chatSendBtn) chatSendBtn.disabled = isSleeping;
  if (chatInput) {
    chatInput.disabled = isSleeping;
    chatInput.placeholder = isSleeping
      ? "Atori 正在安睡中（入睡期间不可操作角色）..."
      : "输入消息... (Enter 发送，Shift+Enter 换行)";
  }

  const directTransitions = snap.opportunity.allowedTransitions.filter(
    (t) => t.kind !== "interact" && t.kind !== "evolve",
  );
  transEl.innerHTML = isSleeping
    ? `<span class="meta-label">🌙 角色正在安睡整理记忆中，入睡期间暂不可操作角色。</span>`
    : directTransitions
        .map(
          (t) =>
            `<button class="btn btn-secondary btn-sm" type="button" data-kernel-action="${esc(t.actionId)}" data-kernel-target="${esc(t.targetLocationId || "")}">${esc(t.label)}</button>`,
        )
        .join("");

  transEl.querySelectorAll<HTMLButtonElement>("[data-kernel-action]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const actionId = btn.getAttribute("data-kernel-action") || "";
      const targetLocationId = btn.getAttribute("data-kernel-target") || undefined;
      void submitKernelIntent(actionId, targetLocationId);
    });
  });

  goalsEl.innerHTML = snap.goals.length
    ? snap.goals
        .map(
          (g) => `
      <div class="kernel-row">
        <div>
          <strong>${esc(g.title)}</strong>
          <span class="meta-label"> [${esc(g.status)} · ${g.progressCount}/${g.targetCount}]</span>
        </div>
        <div class="kernel-actions-row">
          ${
            g.status === "active"
              ? `<button class="btn btn-ghost btn-sm" type="button" data-goal-status="paused" data-goal-id="${esc(g.goalId)}">暂停</button>`
              : g.status === "paused"
                ? `<button class="btn btn-ghost btn-sm" type="button" data-goal-status="active" data-goal-id="${esc(g.goalId)}">恢复</button>`
                : ""
          }
        </div>
      </div>`,
        )
        .join("")
    : `<div class="meta-label">暂无目标（目标进度仅随已提交事件推进）</div>`;

  goalsEl.querySelectorAll<HTMLButtonElement>("[data-goal-id]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const goalId = btn.getAttribute("data-goal-id") || "";
      const status = btn.getAttribute("data-goal-status") || "";
      void updateGoalStatus(goalId, status);
    });
  });

  propsEl.innerHTML = snap.proposals.length
    ? snap.proposals
        .map(
          (pr) => `
      <div class="kernel-row">
        <div>
          <strong>${esc(pr.title)}</strong>
          <span class="meta-label"> [${esc(pr.status)}${pr.rescheduledNote ? ` · ${esc(pr.rescheduledNote)}` : ""}]</span>
        </div>
        ${
          pr.status === "pending" || pr.status === "rescheduled"
            ? `<div class="kernel-actions-row">
                <button class="btn btn-primary btn-sm" type="button" data-prop-dec="accept" data-prop-id="${esc(pr.proposalId)}">接受</button>
                <button class="btn btn-ghost btn-sm" type="button" data-prop-dec="reschedule" data-prop-id="${esc(pr.proposalId)}">改期</button>
                <button class="btn btn-ghost btn-sm" type="button" data-prop-dec="reject" data-prop-id="${esc(pr.proposalId)}">拒绝</button>
              </div>`
            : ""
        }
      </div>`,
        )
        .join("")
    : `<div class="meta-label">暂无提案（未接受的提案不会生成活动）</div>`;

  propsEl.querySelectorAll<HTMLButtonElement>("[data-prop-id]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const proposalId = btn.getAttribute("data-prop-id") || "";
      const decision = btn.getAttribute("data-prop-dec") as "accept" | "reject" | "reschedule";
      void respondProposal(proposalId, decision);
    });
  });

  epsEl.innerHTML = snap.episodes.length
    ? snap.episodes
        .map(
          (ep) =>
            `<div class="kernel-row"><div><strong>[${esc(ep.dayDate)}] ${esc(ep.title)}</strong><div class="meta-label">${esc(ep.summary)} · 覆盖 ${esc(ep.surfaces.join("/"))}</div></div></div>`,
        )
        .join("")
    : `<div class="meta-label">暂无共享经历</div>`;

  guardEl.textContent = `ExecutionGuard: total=${snap.guardSummary.totalRecords}, completed=${snap.guardSummary.completed}, delivery_unknown=${snap.guardSummary.deliveryUnknown}, needs_attention=${snap.guardSummary.needsAttentionActivities}`;

  evtsEl.innerHTML = snap.recentEvents.length
    ? snap.recentEvents
        .map(
          (ev) =>
            `<div class="kernel-row"><span>${esc(ev.summary)}</span><span class="meta-label">${esc(ev.factToken)}</span></div>`,
        )
        .join("")
    : `<div class="meta-label">暂无已提交事件</div>`;
}

function minutesToTimeInput(min: number): string {
  const m = ((Math.round(min) % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

function timeInputToMinutes(val: string, fallback: number): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec((val || "").trim());
  if (!m) return fallback;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  if (!Number.isInteger(hh) || !Number.isInteger(mm) || hh < 0 || hh > 23 || mm < 0 || mm > 59) {
    return fallback;
  }
  return hh * 60 + mm;
}

async function loadDailyPlan(): Promise<void> {
  if (!state.currentId) return;
  const listEl = document.getElementById("kernel-daily-plan-list");
  const metaEl = document.getElementById("kernel-daily-plan-meta");
  if (!listEl) return;
  try {
    const res = await kernelFetch<{
      ok?: boolean;
      dayDate?: string;
      plan?: {
        source?: string;
        model?: string;
        items?: Array<{
          itemId: string;
          timeLabel: string;
          placeId: string;
          actionId: string;
          note: string;
          status: string;
          rejectReason?: string;
        }>;
      } | null;
    }>(`/kernel/daily-plan?id=${encodeURIComponent(state.currentId)}`);
    renderDailyPlan(res.plan || null);
  } catch {
    if (metaEl) metaEl.textContent = "加载失败";
  }
}

function renderDailyPlan(plan: {
  source?: string;
  model?: string;
  items?: Array<{
    itemId: string;
    timeLabel: string;
    placeId: string;
    actionId: string;
    note: string;
    status: string;
    rejectReason?: string;
  }>;
} | null): void {
  const listEl = document.getElementById("kernel-daily-plan-list");
  const metaEl = document.getElementById("kernel-daily-plan-meta");
  if (!listEl) return;
  if (!plan || !Array.isArray(plan.items) || plan.items.length === 0) {
    if (metaEl) metaEl.textContent = "今日尚未规划";
    listEl.innerHTML = `<div class="meta-label">今天还没有日程，点击「生成 / 重排今日日程」或等待晨间唤醒后自动规划。</div>`;
    return;
  }
  const doneCnt = plan.items.filter((i) => i.status === "completed").length;
  const validCnt = plan.items.filter((i) => i.status !== "rejected").length;
  if (metaEl) {
    metaEl.textContent = `${plan.source === "llm" ? "大模型规划" : "兜底日程"} · ${doneCnt}/${validCnt} 完成`;
  }
  listEl.innerHTML = plan.items
    .map((it) => {
      const badge =
        it.status === "completed"
          ? "✅ 已完成"
          : it.status === "rejected"
            ? `⛔ 内核驳回(${it.rejectReason || "无效"})`
            : "🕒 待执行";
      return `<div class="kernel-row" style="padding:6px 10px;">
        <div><strong>[${esc(it.timeLabel)}]</strong> <span>${esc(it.note)}</span> <span class="meta-label">@ ${esc(it.placeId)}</span></div>
        <span class="meta-label">${esc(badge)}</span>
      </div>`;
    })
    .join("");
}

async function loadLifeRhythm(): Promise<void> {
  if (!state.currentId) return;
  try {
    const res = await kernelFetch<{
      ok?: boolean;
      enabled: boolean;
      minIntervalMinutes: number;
      maxIntervalMinutes: number;
      nextLifeStepAtMs?: number | null;
    }>(`/kernel/life-rhythm?id=${encodeURIComponent(state.currentId)}`);
    const sel = document.getElementById("select-life-rhythm-preset") as HTMLSelectElement | null;
    const pill = document.getElementById("kernel-life-rhythm-status");
    if (sel && document.activeElement !== sel) {
      if (!res.enabled) sel.value = "off";
      else if (res.maxIntervalMinutes <= 4) sel.value = "2-4";
      else if (res.maxIntervalMinutes <= 6) sel.value = "3-5";
      else sel.value = "8-15";
    }
    if (pill) {
      if (!res.enabled) {
        pill.textContent = "已暂停自动漫步";
      } else {
        const nextText = res.nextLifeStepAtMs
          ? ` · 下次约 ${new Date(res.nextLifeStepAtMs).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}`
          : "";
        pill.textContent = `每 ${res.minIntervalMinutes}–${res.maxIntervalMinutes} 分钟自主漫步${nextText}`;
      }
    }
  } catch {
    // non-fatal
  }
}

async function loadSleepSchedule(): Promise<void> {
  if (!state.currentId) return;
  try {
    const res = await kernelFetch<{
      ok?: boolean;
      quietHoursStartMinute: number;
      quietHoursEndMinute: number;
      isInQuietHours: boolean;
      posture: string;
    }>(`/kernel/sleep-schedule?id=${encodeURIComponent(state.currentId)}`);
    const startEl = document.getElementById("input-sleep-start") as HTMLInputElement | null;
    const endEl = document.getElementById("input-sleep-end") as HTMLInputElement | null;
    const pillEl = document.getElementById("kernel-sleep-status");
    const sStr = minutesToTimeInput(res.quietHoursStartMinute);
    const eStr = minutesToTimeInput(res.quietHoursEndMinute);
    if (startEl && document.activeElement !== startEl) startEl.value = sStr;
    if (endEl && document.activeElement !== endEl) endEl.value = eStr;
    if (pillEl) {
      pillEl.textContent = res.isInQuietHours
        ? `${sStr}–${eStr} · 夜间入睡/整理记忆时段`
        : `${sStr} 入睡 · ${eStr} 起床`;
    }
  } catch {
    // non-fatal
  }
}

export async function loadKernelSnapshot(): Promise<void> {
  const pid = state.currentId;
  if (pid !== lastRenderedPersonaId) {
    lastRenderedPersonaId = pid || null;
    renderBilibiliResult(null);
    const shadowOut = document.getElementById("kernel-proactive-shadow-output");
    if (shadowOut) {
      shadowOut.style.display = "none";
      shadowOut.innerHTML = "";
    }
    const lastReceipt = document.getElementById("kernel-last-receipt");
    if (lastReceipt) {
      lastReceipt.style.display = "none";
      lastReceipt.textContent = "";
    }
    const cycleWrap = document.getElementById("kernel-cycle-wrap") as HTMLDetailsElement | null;
    if (cycleWrap) cycleWrap.style.display = "none";
  }

  const query = pid ? `?id=${encodeURIComponent(pid)}` : "";
  try {
    const [payload] = await Promise.all([
      kernelFetch<KernelSnapshotPayload>(`/kernel/snapshot${query}`),
      pid ? loadProactiveAudit(pid) : Promise.resolve().then(() => {
        renderProactivePreferences([]);
        renderProactiveAudit(null);
      }),
      pid ? loadSleepSchedule() : Promise.resolve(),
      pid ? loadLifeRhythm() : Promise.resolve(),
      pid ? loadDailyPlan() : Promise.resolve(),
    ]);

    if (typeof payload.revision === "number") {
      latestRevision = payload.revision;
      if (kernelEventSource && kernelEventSource.readyState === EventSource.OPEN) {
        setSseStatus("connected");
      }
    }
    if (payload.killSwitches) {
      renderKillSwitches(payload.killSwitches);
    } else {
      renderKillSwitches();
    }
    if (Array.isArray(payload.proactivePreferences)) {
      renderProactivePreferences(payload.proactivePreferences);
    }
    renderSnapshot(payload.snapshot);
    connectKernelStream();
  } catch (err) {
    showError(`加载轻世界失败：${toErrorMessage(err)}`);
  }
}

async function triggerBilibiliSense(): Promise<void> {
  if (!state.currentId) {
    showError("请先创建或选择一位角色");
    return;
  }
  const btn = document.getElementById("btn-kernel-bilibili-sense") as HTMLButtonElement | null;
  const modeEl = document.getElementById("kernel-bilibili-mode") as HTMLSelectElement | null;
  const keywordEl = document.getElementById("kernel-bilibili-keyword") as HTMLInputElement | null;
  const statusPill = document.getElementById("kernel-bilibili-status");
  const resultEl = document.getElementById("kernel-bilibili-result");

  const mode = (modeEl?.value || "browse") as "browse" | "inspect" | "watch" | "listen";
  const rawInput = keywordEl?.value.trim() || "";
  const isBvid = /^BV[0-9A-Za-z]{8,}$/i.test(rawInput);

  const body: {
    id: string;
    mode: "browse" | "inspect" | "watch" | "listen";
    keyword?: string;
    bvid?: string;
  } = {
    id: state.currentId,
    mode,
  };
  if (rawInput) {
    if (isBvid) body.bvid = rawInput;
    else body.keyword = rawInput;
  }

  const prevLabel = btn?.textContent || "逛 B 站感知";
  if (btn) {
    btn.disabled = true;
    btn.textContent = "感知中...";
  }
  if (statusPill) {
    statusPill.textContent = "感知中";
    statusPill.classList.remove("is-ok", "is-err");
  }
  if (resultEl) {
    resultEl.innerHTML = `<div class="kernel-empty-state">正在执行 B 站 ${esc(mode)} 只读感知，请稍候...</div>`;
  }

  try {
    const res = await kernelFetch<KernelBilibiliSenseResponse>("/kernel/bilibili-sense", {
      method: "POST",
      body: JSON.stringify(body),
    });
    renderBilibiliResult(res);
    if (res.snapshot) {
      renderSnapshot(res.snapshot);
    }
    await loadKernelSnapshot();
    showToast(res.degradedByBudget ? "已完成感知（零用钱已达上限，已自动降级）" : "已完成 B 站只读感知");
  } catch (err) {
    const msg = toErrorMessage(err);
    renderBilibiliResult(null, msg);
    showError(`B 站感知失败：${msg}`);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = prevLabel;
    }
  }
}

async function triggerProactiveShadowPreview(): Promise<void> {
  if (!state.currentId) {
    showError("请先创建或选择一位角色");
    return;
  }
  const btn = document.getElementById("btn-kernel-proactive-shadow") as HTMLButtonElement | null;
  const shadowOut = document.getElementById("kernel-proactive-shadow-output");
  const prevLabel = btn?.textContent || "Shadow 预演";
  if (btn) {
    btn.disabled = true;
    btn.textContent = "预演中...";
  }
  if (shadowOut) {
    shadowOut.style.display = "block";
    shadowOut.innerHTML = `<div class="meta-label">正在执行 Shadow 预演（仅评估候选与策略门禁，0 真实外发）...</div>`;
  }
  try {
    const res = await kernelFetch<{
      ok?: boolean;
      status?: string;
      message?: string;
      evaluation?: unknown;
      snapshot?: KernelSnapshotPayload["snapshot"];
      [key: string]: unknown;
    }>("/kernel/proactive-share", {
      method: "POST",
      body: JSON.stringify({ id: state.currentId, shadowOnly: true }),
    });

    if (shadowOut) {
      const statusText = res.status || (res.ok === false ? "blocked" : "shadow");
      const msgText = res.message || "已完成 Shadow 评估（无真实外发）";
      shadowOut.style.display = "block";
      shadowOut.innerHTML = `
        <div class="kernel-shadow-head">
          <span class="kernel-mini-tag is-tier">Shadow 预演 · ${esc(statusText)}</span>
          <span class="meta-label">0 真实外发</span>
        </div>
        <div class="kernel-shadow-msg">${esc(msgText)}</div>
        ${res.evaluation ? `<pre class="kernel-pre">${esc(JSON.stringify(res.evaluation, null, 2))}</pre>` : ""}`;
    }

    setCycleOutput({
      text: JSON.stringify(res, null, 2),
      statusText: `Shadow 预演 · ${res.status || "完成"}`,
      tone: res.ok === false ? "err" : "ok",
    });

    if (res.snapshot) {
      renderSnapshot(res.snapshot);
    }
    await loadKernelSnapshot();
    showToast("已完成 Shadow 预演（0 真实外发）");
  } catch (err) {
    const msg = toErrorMessage(err);
    if (shadowOut) {
      shadowOut.style.display = "block";
      shadowOut.innerHTML = `<div class="kernel-empty-state is-error">Shadow 预演失败：${esc(msg)}</div>`;
    }
    showError(`Shadow 预演失败：${msg}`);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = prevLabel;
    }
  }
}

async function submitKernelIntent(
  actionId: string,
  targetLocationId?: string,
  note?: string,
): Promise<boolean> {
  if (!state.currentId || !latestSnapshot) {
    showError("请先创建或选择一位角色");
    return false;
  }
  const activeGoal = latestSnapshot.goals.find((g) => g.status === "active");
  try {
    const res = await kernelFetch<{
      receipt: KernelCommitReceipt;
      snapshot: KernelSnapshotPayload["snapshot"];
    }>("/kernel/intent", {
      method: "POST",
      body: JSON.stringify({
        id: state.currentId,
        actionId,
        targetLocationId,
        goalId: activeGoal?.goalId,
        ...(note?.trim() ? { note: note.trim() } : {}),
        idempotencyKey: `ui_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        expectedFactToken: latestSnapshot.presence.factToken,
        expectedGeneration: latestSnapshot.presence.runtimeGeneration,
      }),
    });
    const pre = document.getElementById("kernel-last-receipt");
    if (pre) {
      pre.style.display = "block";
      pre.textContent = JSON.stringify(res.receipt, null, 2);
    }
    if (res.snapshot) renderSnapshot(res.snapshot);
    if (res.receipt?.accepted === false) {
      showError(`动作未提交：${res.receipt.reasonCode || "REJECTED"}`);
      return false;
    }
    worldStage.setLastAction(actionId);
    if (actionId.startsWith("interact:")) {
      showToast("已完成事物互动并记录世界变化");
    } else if (actionId.startsWith("evolve:")) {
      showToast("已更新当前角落状态");
    }
    return true;
  } catch (err) {
    showError(`提交动作失败：${toErrorMessage(err)}`);
    return false;
  }
}


async function moveToLocation(targetLocationId: string): Promise<void> {
  if (!state.currentId) {
    showError("请先创建或选择一位角色");
    return;
  }
  try {
    const res = await kernelFetch<{
      ok?: boolean;
      receipt?: KernelCommitReceipt;
      snapshot?: KernelSnapshotPayload["snapshot"];
    }>("/kernel/move-to", {
      method: "POST",
      body: JSON.stringify({
        id: state.currentId,
        targetLocationId,
      }),
    });
    if (res.snapshot) {
      renderSnapshot(res.snapshot);
    } else {
      await loadKernelSnapshot();
    }
    showToast("Atori 已来到这里");
  } catch (err) {
    showError(`移动失败：${toErrorMessage(err)}`);
  }
}

async function updateGoalStatus(goalId: string, status: string): Promise<void> {
  if (!state.currentId) return;
  try {
    const res = await kernelFetch<{ snapshot: KernelSnapshotPayload["snapshot"] }>("/kernel/goals/status", {
      method: "POST",
      body: JSON.stringify({ id: state.currentId, goalId, status }),
    });
    renderSnapshot(res.snapshot);
  } catch (err) {
    showError(toErrorMessage(err));
  }
}

async function respondProposal(proposalId: string, decision: "accept" | "reject" | "reschedule"): Promise<void> {
  if (!state.currentId) return;
  try {
    const res = await kernelFetch<{ snapshot: KernelSnapshotPayload["snapshot"] }>("/kernel/proposals/respond", {
      method: "POST",
      body: JSON.stringify({ id: state.currentId, proposalId, decision }),
    });
    renderSnapshot(res.snapshot);
  } catch (err) {
    showError(toErrorMessage(err));
  }
}

export function bindKernelControls(): void {
  renderKillSwitches();
  renderBilibiliResult(null);
  renderProactivePreferences([]);
  renderProactiveAudit(null);
  worldStage.mount();
  connectKernelStream();

  window.addEventListener("beforeunload", () => {
    worldStage.unmount();
    closeKernelStream();
  });

  // Dynamic World Expansion + Penguin t2i Auto Texture Generation
  const setBuilderStatus = (text: string) => {
    const el = document.getElementById("kernel-builder-status");
    if (el) el.textContent = text;
  };

  document.getElementById("btn-create-world-place")?.addEventListener("click", async () => {
    const nameEl = document.getElementById("input-new-place-name") as HTMLInputElement | null;
    const descEl = document.getElementById("input-new-place-desc") as HTMLInputElement | null;
    const kindEl = document.getElementById("select-new-place-kind") as HTMLSelectElement | null;
    const btn = document.getElementById("btn-create-world-place") as HTMLButtonElement | null;
    const name = nameEl?.value.trim() || "";
    if (!name) {
      showError("请填写新地点名称");
      return;
    }
    if (btn) btn.disabled = true;
    setBuilderStatus("正在创建地点并调用 Penguin t2i 生成场景贴图...");
    try {
      const res = await kernelFetch<{
        ok?: boolean;
        mapId?: string;
        assetGen?: { generated?: boolean; skippedReason?: string; costUsd?: number };
        snapshot?: KernelSnapshotPayload["snapshot"];
      }>("/kernel/places", {
        method: "POST",
        body: JSON.stringify({
          name,
          kind: kindEl?.value || "outdoor",
          description: descEl?.value.trim() || undefined,
          personaId: state.currentId,
        }),
      });
      if (nameEl) nameEl.value = "";
      if (descEl) descEl.value = "";
      if (res.snapshot) renderSnapshot(res.snapshot);
      worldStage.invalidateMapCache();
      if (res.mapId) worldStage.selectMap(res.mapId, true);
      void loadBudgetSummary({ silent: true });
      const genText = res.assetGen?.generated
        ? "已生成地点场景贴图并计入生图预算"
        : `地点已创建（未生图：${res.assetGen?.skippedReason || "skipped"}）`;
      setBuilderStatus(genText);
      showToast(genText);
    } catch (err) {
      setBuilderStatus(`失败：${toErrorMessage(err)}`);
      showError(`创建地点失败：${toErrorMessage(err)}`);
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  document.getElementById("btn-create-world-object")?.addEventListener("click", async () => {
    const placeEl = document.getElementById("select-new-object-place") as HTMLSelectElement | null;
    const nameEl = document.getElementById("input-new-object-name") as HTMLInputElement | null;
    const descEl = document.getElementById("input-new-object-desc") as HTMLInputElement | null;
    const btn = document.getElementById("btn-create-world-object") as HTMLButtonElement | null;
    const placeId = placeEl?.value.trim() || "";
    const name = nameEl?.value.trim() || "";
    if (!placeId || !name) {
      showError("请选择所在地点并填写物品名称");
      return;
    }
    if (btn) btn.disabled = true;
    setBuilderStatus("正在创建物品并调用 Penguin t2i 生成透明贴图...");
    try {
      const res = await kernelFetch<{
        ok?: boolean;
        mapId?: string;
        assetGen?: { generated?: boolean; skippedReason?: string };
        snapshot?: KernelSnapshotPayload["snapshot"];
      }>("/kernel/objects", {
        method: "POST",
        body: JSON.stringify({
          placeId,
          name,
          description: descEl?.value.trim() || undefined,
          personaId: state.currentId,
        }),
      });
      if (nameEl) nameEl.value = "";
      if (descEl) descEl.value = "";
      if (res.snapshot) renderSnapshot(res.snapshot);
      worldStage.invalidateMapCache(res.mapId);
      if (res.mapId) worldStage.selectMap(res.mapId, true);
      void loadBudgetSummary({ silent: true });
      const genText = res.assetGen?.generated
        ? "已生成物品 UI 贴图并计入生图预算"
        : `物品已创建（未生图：${res.assetGen?.skippedReason || "skipped"}）`;
      setBuilderStatus(genText);
      showToast(genText);
    } catch (err) {
      setBuilderStatus(`失败：${toErrorMessage(err)}`);
      showError(`创建物品失败：${toErrorMessage(err)}`);
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  document.getElementById("btn-create-world-action")?.addEventListener("click", async () => {
    const titleEl = document.getElementById("input-new-action-title") as HTMLInputElement | null;
    const postureEl = document.getElementById("select-new-action-posture") as HTMLSelectElement | null;
    const btn = document.getElementById("btn-create-world-action") as HTMLButtonElement | null;
    const title = titleEl?.value.trim() || "";
    if (!title) {
      showError("请填写动作名称");
      return;
    }
    if (btn) btn.disabled = true;
    setBuilderStatus("正在创建交互动作并调用 Penguin t2i 生成 Atori 状态贴图...");
    try {
      const res = await kernelFetch<{
        ok?: boolean;
        action?: { actionId: string };
        assetGen?: { generated?: boolean; skippedReason?: string };
        snapshot?: KernelSnapshotPayload["snapshot"];
      }>("/kernel/actions", {
        method: "POST",
        body: JSON.stringify({
          title,
          posture: postureEl?.value || "idle",
          personaId: state.currentId,
        }),
      });
      if (titleEl) titleEl.value = "";
      if (res.snapshot) renderSnapshot(res.snapshot);
      worldStage.invalidateMapCache();
      if (res.action?.actionId) {
        await submitKernelIntent(res.action.actionId);
      }
      void loadBudgetSummary({ silent: true });
      const genText = res.assetGen?.generated
        ? "已生成动作状态贴图并计入生图预算"
        : `动作已创建（未生图：${res.assetGen?.skippedReason || "skipped"}）`;
      setBuilderStatus(genText);
      showToast(genText);
    } catch (err) {
      setBuilderStatus(`失败：${toErrorMessage(err)}`);
      showError(`创建动作失败：${toErrorMessage(err)}`);
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  const applyLifeRhythm = async (triggerNow: boolean) => {
    if (!state.currentId) {
      showError("请先创建或选择一位角色");
      return;
    }
    const sel = document.getElementById("select-life-rhythm-preset") as HTMLSelectElement | null;
    const val = sel?.value || "3-5";
    const enabled = val !== "off";
    const [minStr, maxStr] = val === "off" ? ["3", "5"] : val.split("-");
    try {
      const res = await kernelFetch<{
        ok?: boolean;
        snapshot?: KernelSnapshotPayload["snapshot"];
        stepResult?: { ok?: boolean; reason?: string };
      }>("/kernel/life-rhythm", {
        method: "POST",
        body: JSON.stringify({
          id: state.currentId,
          enabled,
          minIntervalMinutes: Number(minStr) || 3,
          maxIntervalMinutes: Number(maxStr) || 5,
          triggerNow,
        }),
      });
      if (res.snapshot) renderSnapshot(res.snapshot);
      await loadLifeRhythm();
      if (triggerNow) {
        showToast(res.stepResult?.ok ? "Atori 刚完成了一次自由活动" : `未执行活动：${res.stepResult?.reason || "skipped"}`);
      } else {
        showToast(enabled ? `已设置每 ${minStr}–${maxStr} 分钟自主活动` : "已暂停自动漫步");
      }
    } catch (err) {
      showError(`更新自主活动频率失败：${toErrorMessage(err)}`);
    }
  };
  document.getElementById("btn-generate-daily-plan")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget as HTMLButtonElement;
    if (!state.currentId) {
      showError("请先创建或选择一位角色");
      return;
    }
    btn.disabled = true;
    const prev = btn.textContent || "生成 / 重排今日日程";
    btn.textContent = "规划中...";
    try {
      const res = await kernelFetch<{ ok?: boolean; reason?: string; plan?: any }>("/kernel/daily-plan", {
        method: "POST",
        body: JSON.stringify({ id: state.currentId, force: true }),
      });
      if (res.plan) renderDailyPlan(res.plan);
      showToast(res.reason === "planned_by_llm" ? "已通过大模型生成今日日程并完成内核裁决" : "已生成今日兜底日程");
    } catch (err) {
      showError(`生成日程失败：${toErrorMessage(err)}`);
    } finally {
      btn.disabled = false;
      btn.textContent = prev;
    }
  });
  document.getElementById("btn-save-life-rhythm")?.addEventListener("click", () => void applyLifeRhythm(false));
  document.getElementById("btn-trigger-life-step")?.addEventListener("click", () => void applyLifeRhythm(true));

  document.getElementById("btn-save-sleep-schedule")?.addEventListener("click", async () => {
    if (!state.currentId) {
      showError("请先创建或选择一位角色");
      return;
    }
    const startEl = document.getElementById("input-sleep-start") as HTMLInputElement | null;
    const endEl = document.getElementById("input-sleep-end") as HTMLInputElement | null;
    const startMin = timeInputToMinutes(startEl?.value || "23:30", 23 * 60 + 30);
    const endMin = timeInputToMinutes(endEl?.value || "07:30", 7 * 60 + 30);
    try {
      const res = await kernelFetch<{
        ok?: boolean;
        isInQuietHours?: boolean;
        sleepTransition?: { action?: string; dreamTriggered?: boolean } | null;
        snapshot?: KernelSnapshotPayload["snapshot"];
      }>("/kernel/sleep-schedule", {
        method: "POST",
        body: JSON.stringify({
          id: state.currentId,
          quietHoursStartMinute: startMin,
          quietHoursEndMinute: endMin,
          applyNow: true,
        }),
      });
      if (res.snapshot) renderSnapshot(res.snapshot);
      await loadSleepSchedule();
      const trAction = res.sleepTransition?.action;
      if (trAction === "entered_sleep" || trAction === "already_sleeping") {
        showToast(res.sleepTransition?.dreamTriggered ? "已保存作息，已回卧室熄灯入睡并触发记忆整理" : "已保存作息，已回卧室熄灯入睡");
      } else if (trAction === "woke_up") {
        showToast("已保存作息，已切换为清晨清醒状态");
      } else {
        showToast("已保存作息时间");
      }
    } catch (err) {
      showError(`保存作息失败：${toErrorMessage(err)}`);
    }
  });

  document.getElementById("btn-kernel-refresh")?.addEventListener("click", () => {
    void loadKernelSnapshot();
  });

  document.getElementById("btn-kernel-bilibili-sense")?.addEventListener("click", () => {
    void triggerBilibiliSense();
  });

  const bilibiliKeywordEl = document.getElementById("kernel-bilibili-keyword") as HTMLInputElement | null;
  bilibiliKeywordEl?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      if (e.isComposing || e.keyCode === 229) {
        e.preventDefault();
        return;
      }
      e.preventDefault();
      void triggerBilibiliSense();
    }
  });

  document.getElementById("kernel-bilibili-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    void triggerBilibiliSense();
  });

  document.getElementById("btn-kernel-proactive-shadow")?.addEventListener("click", () => {
    void triggerProactiveShadowPreview();
  });

  document.getElementById("btn-kernel-auto-cycle")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget as HTMLButtonElement;
    if (!state.currentId) {
      showError("请先创建或选择一位角色");
      return;
    }
    const prevText = btn.textContent || "自主行动一轮";
    btn.disabled = true;
    btn.textContent = "自主行动中...";
    setCycleOutput({
      text: "正在执行自主行动一轮，请稍候...",
      statusText: "执行中",
      tone: "idle",
    });
    try {
      const res = await kernelFetch<{
        ok?: boolean;
        skipped?: boolean;
        reason?: string;
        snapshot?: KernelSnapshotPayload["snapshot"];
        [key: string]: unknown;
      }>("/kernel/autonomous-cycle", {
        method: "POST",
        body: JSON.stringify({ id: state.currentId }),
      });
      if (res.snapshot) {
        renderSnapshot(res.snapshot);
      }
      await loadKernelSnapshot();
      const statusText =
        res.skipped ? "已跳过" : res.ok === false ? "未提交" : "自主行动完成";
      setCycleOutput({
        text: JSON.stringify(res, null, 2),
        statusText,
        tone: res.ok === false ? "err" : "ok",
      });
      showToast(statusText);
    } catch (err) {
      const msg = toErrorMessage(err);
      setCycleOutput({
        text: `自主行动失败：${msg}`,
        statusText: "失败",
        tone: "err",
      });
      showError(`自主行动失败：${msg}`);
    } finally {
      btn.disabled = false;
      btn.textContent = prevText;
    }
  });

  document.getElementById("btn-kernel-proactive-qq")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget as HTMLButtonElement;
    if (!state.currentId) {
      showError("请先创建或选择一位角色");
      return;
    }
    const prevText = btn.textContent || "主动 QQ 分享今日";
    btn.disabled = true;
    btn.textContent = "分享投递中...";
    setCycleOutput({
      text: "正在汇总今日世界经历并投递 QQ 主动分享...",
      statusText: "投递中",
      tone: "idle",
    });
    try {
      const res = await kernelFetch<{
        ok?: boolean;
        delivered?: boolean;
        skipped?: boolean;
        reason?: string;
        snapshot?: KernelSnapshotPayload["snapshot"];
        [key: string]: unknown;
      }>("/kernel/proactive-share", {
        method: "POST",
        body: JSON.stringify({ id: state.currentId, force: true }),
      });
      if (res.snapshot) {
        renderSnapshot(res.snapshot);
      }
      const isSkipped =
        res.status === "no_candidate" ||
        res.status === "no_channel" ||
        res.status === "abstained" ||
        res.delivered === false ||
        res.skipped === true;
      const isDelivered = res.status === "delivered" || (res.ok !== false && !isSkipped);
      const reasonSuffix = res.reason ? `（${res.reason}）` : "";
      const statusText = isDelivered ? "已发送 QQ 分享" : isSkipped ? `已跳过${reasonSuffix}` : `投递失败${reasonSuffix}`;
      setCycleOutput({
        text: JSON.stringify(res, null, 2),
        statusText,
        tone: isDelivered ? "ok" : isSkipped ? "idle" : "err",
      });
      await loadKernelSnapshot();
      showToast(statusText);
    } catch (err) {
      const msg = toErrorMessage(err);
      setCycleOutput({
        text: `主动 QQ 分享失败：${msg}`,
        statusText: "失败",
        tone: "err",
      });
      showError(`主动 QQ 分享失败：${msg}`);
    } finally {
      btn.disabled = false;
      btn.textContent = prevText;
    }
  });

  document.getElementById("btn-kernel-toggle-enabled")?.addEventListener("click", async () => {
    if (!state.currentId || !latestSnapshot) return;
    try {
      const res = await kernelFetch<{ snapshot: KernelSnapshotPayload["snapshot"] }>("/kernel/actor-enabled", {
        method: "POST",
        body: JSON.stringify({ id: state.currentId, enabled: !latestSnapshot.presence.enabled }),
      });
      renderSnapshot(res.snapshot);
    } catch (err) {
      showError(toErrorMessage(err));
    }
  });

  const evolveNoteEl = document.getElementById("kernel-evolve-note") as HTMLInputElement | null;
  evolveNoteEl?.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && (e.isComposing || e.keyCode === 229)) {
      e.preventDefault();
    }
  });

  document.getElementById("kernel-evolve-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!state.currentId || !latestSnapshot) {
      showError("请先创建或选择一位角色");
      return;
    }
    const note = evolveNoteEl?.value.trim() || "";
    if (!note) {
      evolveNoteEl?.focus();
      return;
    }
    const submitBtn = document.getElementById("btn-kernel-evolve") as HTMLButtonElement | null;
    const placeId = latestSnapshot.opportunity.currentLocation.placeId;
    if (submitBtn) submitBtn.disabled = true;
    try {
      const accepted = await submitKernelIntent(`evolve:${placeId}`, undefined, note);
      if (accepted && evolveNoteEl) {
        evolveNoteEl.value = "";
      }
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  });

  document.getElementById("kernel-goal-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!state.currentId) return;
    const titleEl = document.getElementById("kernel-goal-title") as HTMLInputElement | null;
    const targetEl = document.getElementById("kernel-goal-target") as HTMLInputElement | null;
    const title = titleEl?.value.trim() || "";
    if (!title) return;
    try {
      const res = await kernelFetch<{ snapshot: KernelSnapshotPayload["snapshot"] }>("/kernel/goals", {
        method: "POST",
        body: JSON.stringify({
          id: state.currentId,
          title,
          targetCount: Number(targetEl?.value || 3),
        }),
      });
      if (titleEl) titleEl.value = "";
      renderSnapshot(res.snapshot);
    } catch (err) {
      showError(toErrorMessage(err));
    }
  });

  document.getElementById("kernel-proposal-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!state.currentId) return;
    const titleEl = document.getElementById("kernel-proposal-title") as HTMLInputElement | null;
    const actEl = document.getElementById("kernel-proposal-action") as HTMLSelectElement | null;
    const title = titleEl?.value.trim() || "";
    if (!title) return;
    try {
      const res = await kernelFetch<{ snapshot: KernelSnapshotPayload["snapshot"] }>("/kernel/proposals", {
        method: "POST",
        body: JSON.stringify({
          id: state.currentId,
          title,
          suggestedActionId: actEl?.value || "action:read_book",
        }),
      });
      if (titleEl) titleEl.value = "";
      renderSnapshot(res.snapshot);
    } catch (err) {
      showError(toErrorMessage(err));
    }
  });

  document.getElementById("btn-kernel-import-preview")?.addEventListener("click", async () => {
    const pathEl = document.getElementById("kernel-snapshot-path") as HTMLInputElement | null;
    const out = document.getElementById("kernel-import-output");
    if (!pathEl?.value.trim()) return;
    try {
      const res = await kernelFetch<unknown>("/kernel/import-legacy-preview", {
        method: "POST",
        body: JSON.stringify({ snapshotPath: pathEl.value.trim(), actorId: 1 }),
      });
      if (out) {
        out.style.display = "block";
        out.textContent = JSON.stringify(res, null, 2);
      }
    } catch (err) {
      showError(toErrorMessage(err));
    }
  });

  document.getElementById("kernel-import-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const pathEl = document.getElementById("kernel-snapshot-path") as HTMLInputElement | null;
    const out = document.getElementById("kernel-import-output");
    if (!pathEl?.value.trim()) return;
    try {
      const res = await kernelFetch<unknown>("/kernel/import-legacy-apply", {
        method: "POST",
        body: JSON.stringify({ snapshotPath: pathEl.value.trim(), actorId: 1 }),
      });
      if (out) {
        out.style.display = "block";
        out.textContent = JSON.stringify(res, null, 2);
      }
      showToast("已从只读快照导入副本角色");
    } catch (err) {
      showError(toErrorMessage(err));
    }
  });
}
