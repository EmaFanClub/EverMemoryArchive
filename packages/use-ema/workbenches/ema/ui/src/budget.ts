import {
  apiUrl,
  escapeHtml,
  fmtClock,
  fmtMinutesToHHMM,
  fmtUsd,
  inputById,
  selectById,
  showError,
  showToast,
  state,
  toErrorMessage,
} from "./state.js";
import type {
  BudgetLedgerEntry,
  BudgetSummaryData,
  BudgetSummaryPayload,
} from "./types.js";

const USD_TO_RMB = 7.25;

const SHARE_PALETTE = ["#e4e4e7", "#a1a1aa", "#71717a", "#52525b", "#3f3f46"];

export const BUDGET_CATEGORY_LABELS: Record<string, string> = {
  chat_reply: "陪聊对话",
  dream_d0: "短期记忆整理",
  dream_d1: "长期记忆整理",
  user_media_inspect: "查看内容详情",
  user_media_watch: "看视频画面",
  user_media_listen: "听歌",
  system_maintenance: "系统整理",
  world_browse: "逛逛动态",
  world_inspect: "查看视频详情",
  world_watch_frames: "看视频画面",
  world_listen_clip: "听歌片段",
  world_listen_full: "完整听歌",
  world_proactive: "自主逛逛",
};

function humanizeLedgerTitle(entry: BudgetLedgerEntry): string {
  const raw = String(entry.summary || "").trim();
  if (/^后台短期记忆归档/.test(raw)) return "整理短期记忆";
  if (/^后台长期记忆压缩/.test(raw)) return "整理长期记忆";
  const qqMatch = raw.match(/^回复\s+\w+\s+消息(?:\s*\((\d+)\s*条\))?/);
  if (qqMatch) {
    return qqMatch[1] ? `回复消息 · ${qqMatch[1]} 条` : "回复消息";
  }
  return raw || BUDGET_CATEGORY_LABELS[entry.category] || entry.category;
}

function formatFriendlyTime(tsMs: unknown): string {
  const n = Number(tsMs || 0);
  if (!Number.isFinite(n) || n <= 0) return fmtClock(tsMs);
  const d = new Date(n);
  const now = new Date();
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  if (
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  ) {
    return `今天 ${hh}:${mm}`;
  }
  const mo = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${mo}-${day} ${hh}:${mm}`;
}

function getLedgerIconSpec(category: string): { cls: string; svg: string } {
  if (category === "chat_reply") {
    return {
      cls: "chat",
      svg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/></svg>`,
    };
  }
  if (category === "dream_d0" || category === "dream_d1" || category === "system_maintenance") {
    return {
      cls: "memory",
      svg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2L2 7l10 5 10-5-10-5z"/><path d="M2 17l10 5 10-5"/><path d="M2 12l10 5 10-5"/></svg>`,
    };
  }
  if (category.includes("listen")) {
    return {
      cls: "audio",
      svg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>`,
    };
  }
  if (category.includes("watch") || category.includes("inspect")) {
    return {
      cls: "vision",
      svg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="4" width="20" height="16" rx="3"/><polygon points="10 9 15 12 10 15 10 9"/></svg>`,
    };
  }
  return {
    cls: "world",
    svg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76"/></svg>`,
  };
}

const MODE_LABELS: Record<string, string> = {
  allowance: "零用钱自主",
  text_only: "仅文本",
  ask_before_heavy: "重消费询问",
};

type LedgerFilter = "all" | "leisure" | "essential";

let activeLedgerFilter: LedgerFilter = "all";
let ledgerExpanded = false;
let autoSaveTimer: number | null = null;
let savedClearTimer: number | null = null;

function fmtRmbClean(usd: unknown): string {
  const rmb = Number(usd || 0) * USD_TO_RMB;
  if (rmb === 0) return "¥0.00";
  if (rmb < 0.01) return `¥${rmb.toFixed(3)}`;
  if (rmb >= 100) return `¥${Math.round(rmb)}`;
  return `¥${rmb.toFixed(2)}`;
}

function rmbToUsd(rmb: number): number {
  return Math.max(0, Math.round((rmb / USD_TO_RMB) * 1000) / 1000);
}

function setSaveStatus(text: string, saved = false): void {
  const el = document.getElementById("budget-save-status");
  if (!el) return;
  if (savedClearTimer !== null) {
    window.clearTimeout(savedClearTimer);
    savedClearTimer = null;
  }
  el.textContent = text;
  el.classList.toggle("saved", saved);
  if (saved && text) {
    savedClearTimer = window.setTimeout(() => {
      el.textContent = "";
      el.classList.remove("saved");
      savedClearTimer = null;
    }, 1800);
  }
}

function updateLiveBarPreview(kind: "essential" | "leisure", capRmb: number): void {
  const summary = state.budget?.summary;
  if (!summary) return;
  const spentUsd = kind === "essential" ? summary.essential.todayUsd : summary.leisure.todayUsd;
  const spentRmb = spentUsd * USD_TO_RMB;
  const pct = capRmb > 0 ? Math.round((spentRmb / capRmb) * 100) : 0;

  if (kind === "essential") {
    const pctEl = document.getElementById("budget-ess-pct");
    const fill = document.getElementById("budget-ess-today-fill");
    const badge = document.getElementById("budget-ess-badge");
    const warn = capRmb > 0 && spentRmb >= capRmb;
    if (pctEl) {
      pctEl.textContent = `${pct}%`;
      pctEl.className = `budget-bar-pct${warn ? " warn" : ""}`;
    }
    if (fill) {
      fill.style.width = `${Math.min(100, pct)}%`;
      fill.className = `budget-labeled-fill ${warn ? "warn" : "essential"}`;
    }
    if (badge) {
      badge.style.display = warn ? "inline" : "none";
    }
  } else {
    const pctEl = document.getElementById("budget-leis-pct");
    const fill = document.getElementById("budget-leis-today-fill");
    const badge = document.getElementById("budget-leis-badge");
    const capped = capRmb > 0 && spentRmb >= capRmb;
    const tone = capped ? "capped" : pct >= 75 ? "warn" : "leisure";
    if (pctEl) {
      pctEl.textContent = `${pct}%`;
      pctEl.className = `budget-bar-pct${tone === "capped" ? " capped" : tone === "warn" ? " warn" : ""}`;
    }
    if (fill) {
      fill.style.width = `${Math.min(100, pct)}%`;
      fill.className = `budget-labeled-fill ${tone}`;
    }
    if (badge && state.budgetMode !== "text_only") {
      badge.style.display = capped ? "inline" : "none";
      badge.textContent = "超额";
      badge.className = "budget-inline-status capped";
    }
  }
}

export function scheduleBudgetAutoSave(delayMs = 600): void {
  if (autoSaveTimer !== null) {
    window.clearTimeout(autoSaveTimer);
  }
  setSaveStatus("保存中…");
  autoSaveTimer = window.setTimeout(() => {
    autoSaveTimer = null;
    void saveBudgetPolicy({ silent: true });
  }, delayMs);
}

export function flushBudgetAutoSave(): void {
  if (autoSaveTimer !== null) {
    window.clearTimeout(autoSaveTimer);
    autoSaveTimer = null;
    void saveBudgetPolicy({ silent: true });
  }
}

export function onDailyRmbCapInput(kind: "essential" | "leisure"): void {
  const input = inputById(kind === "essential" ? "input-ess-daily-rmb" : "input-leis-daily-rmb");
  if (!input || input.value.trim() === "") return;
  const rmb = Number(input.value);
  if (!Number.isFinite(rmb) || rmb < 0) return;

  const usd = rmbToUsd(rmb);
  const monthlyInput = inputById(kind === "essential" ? "input-ess-monthly" : "input-leis-monthly");
  if (monthlyInput) {
    monthlyInput.value = String(Math.round(usd * 20 * 100) / 100);
  }
  updateLiveBarPreview(kind, rmb);
  scheduleBudgetAutoSave(600);
}

export function setBudgetLedgerFilter(filter: LedgerFilter): void {
  activeLedgerFilter = filter;
  ledgerExpanded = false;
  document.querySelectorAll("#budget-ledger-filters .budget-filter-btn").forEach((b) => {
    b.classList.toggle("active", b.getAttribute("data-ledger-filter") === filter);
  });
  renderLedgerRows(state.budget?.summary?.recentEntries || []);
}

export function toggleBudgetLedgerExpanded(): void {
  ledgerExpanded = !ledgerExpanded;
  renderLedgerRows(state.budget?.summary?.recentEntries || []);
}

export function markBudgetDirty(dirty: boolean): void {
  if (dirty) {
    scheduleBudgetAutoSave(400);
  }
}

export async function loadLifeRhythmSummary(): Promise<void> {
  const metaEl = document.getElementById("life-rhythm-meta");
  const gridEl = document.getElementById("life-rhythm-grid");
  const ticksEl = document.getElementById("life-recent-ticks");
  if (!gridEl) return;
  try {
    const res = await fetch(apiUrl("world/activity/status"));
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const personas = data?.personas || {};
    const pid =
      state.currentId && personas[state.currentId]
        ? state.currentId
        : Object.keys(personas)[0];
    const p = pid ? personas[pid] : null;
    if (!p) {
      if (metaEl) metaEl.textContent = "暂未启用自主作息";
      gridEl.innerHTML = "";
      if (ticksEl) ticksEl.innerHTML = "";
      return;
    }
    const reasonMap: Record<string, string> = {
      morning_wake: "明早自然醒",
      open_loop_due: "待办承诺履约",
      organic_rhythm: "自然节律巡检",
      startup_catch_up: "重启后补巡检",
      first_run_warmup: "首次启动热身",
      self_paced: "自定节奏",
    };
    const nextReason = String(p.nextWakeReason || "");
    const nextStr = p.nextWakeAtMs
      ? `${fmtClock(p.nextWakeAtMs)} (${reasonMap[nextReason] || nextReason || "排期"})`
      : "未排期";
    const quietStr = p.quietPolicy
      ? `${fmtMinutesToHHMM(p.quietPolicy.quietHoursStartMinute)} – ${fmtMinutesToHHMM(p.quietPolicy.quietHoursEndMinute)}`
      : "23:30 – 07:30";
    if (metaEl) {
      metaEl.textContent = p.pinnedRoute?.label
        ? `绑定频道：${p.pinnedRoute.label}`
        : `绑定路由：${p.pinnedRoute?.channelId || "未绑定"}`;
    }
    gridEl.innerHTML = [
      { label: "下次自主唤醒", val: nextStr },
      { label: "安静时段", val: quietStr },
      { label: "今日主动冒泡", val: `${p.personaSentTodayCount ?? 0} / ${p.quietPolicy?.dailyProactiveCap ?? 4}` },
      { label: "未闭合承诺 / 手账", val: `${p.openLoopsCount ?? 0} 条 / ${p.journalCount ?? 0} 篇` },
    ]
      .map(
        (box) =>
          `<div class="life-stat-box"><span class="life-stat-label">${escapeHtml(box.label)}</span><span class="life-stat-val">${escapeHtml(box.val)}</span></div>`,
      )
      .join("");

    const ticks: Array<Record<string, unknown>> = Array.isArray(p.recentTicks)
      ? p.recentTicks.slice(0, 3)
      : [];
    if (ticksEl) {
      ticksEl.innerHTML = ticks.length
        ? ticks
            .map((t) => {
              const statusTag =
                t.deliveryStatus === "delivered"
                  ? "已发群"
                  : t.intentKind === "diary_only"
                    ? "记手账"
                    : t.deliveryStatus || "静默";
              const preview = t.messagePreview || t.title || t.intentReason || "自主巡检";
              return `<div class="life-tick-row"><span class="life-tick-main"><strong>[${escapeHtml(statusTag)}]</strong> ${escapeHtml(preview)}</span><span class="life-tick-time">${escapeHtml(fmtClock(t.evaluatedAtMs))}</span></div>`;
            })
            .join("")
        : `<div class="meta-label">暂无近期自主动态记录</div>`;
    }
  } catch {
    if (metaEl) metaEl.textContent = "自主作息状态暂不可用";
  }
}

export function updateTopbarBudgetPill(summary: BudgetSummaryData | null | undefined): void {
  const pillText = document.getElementById("topbar-budget-text");
  const pillDot = document.getElementById("topbar-budget-dot");
  if (!pillText || !summary?.leisure) return;
  const l = summary.leisure;
  pillText.textContent = `零用钱 ${fmtRmbClean(l.todayUsd)} / ${fmtRmbClean(l.dailyCapUsd)}`;
  if (pillDot) {
    pillDot.classList.remove("warn", "capped");
    if (l.dailyCapped || l.monthlyCapped) {
      pillDot.classList.add("capped");
    } else if (l.dailyPercent >= 75 || (summary.pendingApprovals || []).length > 0) {
      pillDot.classList.add("warn");
    }
  }
}

export async function loadBudgetSummary(opts: { silent?: boolean } = {}): Promise<void> {
  try {
    const q = state.currentId ? `?personaId=${encodeURIComponent(state.currentId)}` : "";
    const res = await fetch(apiUrl(`budget${q}`));
    const data = (await res.json()) as BudgetSummaryPayload;
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    state.budget = data;
    updateTopbarBudgetPill(data.summary);
    if (!opts.silent) {
      renderBudgetView(data);
    }
  } catch (err) {
    if (!opts.silent) {
      showError(`加载预算账本失败: ${toErrorMessage(err)}`);
    }
  }
}

function renderMergedBreakdown(summary: BudgetSummaryData): void {
  const el = document.getElementById("budget-today-breakdown");
  if (!el) return;
  const rows: Array<{ track: "essential" | "leisure"; category: string; count: number; costUsd: number }> = [
    ...(summary.essential.todayBreakdown || []).map((b) => ({ track: "essential" as const, ...b })),
    ...(summary.leisure.todayBreakdown || []).map((b) => ({ track: "leisure" as const, ...b })),
  ].sort((a, b) => b.costUsd - a.costUsd);

  const totalUsd = rows.reduce((sum, r) => sum + Math.max(0, r.costUsd), 0);
  if (rows.length === 0 || totalUsd <= 0) {
    el.innerHTML = "";
    return;
  }

  const top = rows.slice(0, 5);
  const segsHtml = top
    .map((item, idx) => {
      const pct = (Math.max(0, item.costUsd) / totalUsd) * 100;
      const color = SHARE_PALETTE[idx % SHARE_PALETTE.length];
      return `<div class="budget-share-seg" style="width:${pct.toFixed(2)}%;background:${color};"></div>`;
    })
    .join("");

  const listHtml = top
    .map((item, idx) => {
      const label = BUDGET_CATEGORY_LABELS[item.category] || item.category;
      const pct = Math.round((Math.max(0, item.costUsd) / totalUsd) * 100);
      const color = SHARE_PALETTE[idx % SHARE_PALETTE.length];
      return `<div class="budget-cat-row">
        <span class="budget-cat-name">
          <span class="budget-cat-swatch" style="background:${color};" aria-hidden="true"></span>
          ${escapeHtml(label)}<span class="budget-cat-count">×${item.count}</span>
        </span>
        <span class="budget-cat-pct">${pct}%</span>
        <span class="budget-cat-val">${fmtRmbClean(item.costUsd)}</span>
      </div>`;
    })
    .join("");

  el.innerHTML = `<div class="budget-share-bar">${segsHtml}</div><div class="budget-breakdown-list">${listHtml}</div>`;
}

function renderLedgerRows(allEntries: BudgetLedgerEntry[]): void {
  const ledgerEl = document.getElementById("budget-ledger-list");
  const moreWrap = document.getElementById("budget-ledger-more-wrap");
  const moreBtn = document.getElementById("btn-budget-ledger-more");
  if (!ledgerEl) return;

  const filtered =
    activeLedgerFilter === "all"
      ? allEntries
      : allEntries.filter((e) => e.track === activeLedgerFilter);

  if (filtered.length === 0) {
    ledgerEl.innerHTML = `<div class="meta-label" style="padding: 20px; text-align: center;">暂无消费记录</div>`;
    if (moreWrap) moreWrap.style.display = "none";
    return;
  }

  const limit = ledgerExpanded ? filtered.length : 8;
  const visible = filtered.slice(0, limit);
  ledgerEl.innerHTML = visible
    .map((e) => {
      const trackLabel = e.track === "essential" ? "基础" : "零用钱";
      const icon = getLedgerIconSpec(e.category);
      const title = humanizeLedgerTitle(e);
      const metaParts = [formatFriendlyTime(e.createdAtMs), trackLabel];
      if (Number(e.audioSeconds) > 0) metaParts.push(`${e.audioSeconds} 秒`);
      if (Number(e.frameCount) > 0) metaParts.push(`${e.frameCount} 帧`);
      const tooltipParts = [e.summary || e.category];
      if (e.model) tooltipParts.push(e.model);
      return `<div class="budget-ledger-row" title="${escapeHtml(tooltipParts.join(" · "))}">
        <div class="budget-ledger-left">
          <span class="budget-ledger-icon ${icon.cls}" aria-hidden="true">${icon.svg}</span>
          <div class="budget-ledger-text">
            <span class="budget-ledger-summary">${escapeHtml(title)}</span>
            <span class="budget-ledger-meta">${escapeHtml(metaParts.join(" · "))}</span>
          </div>
        </div>
        <span class="budget-ledger-cost">${fmtRmbClean(e.costUsd)}</span>
      </div>`;
    })
    .join("");

  if (moreWrap && moreBtn) {
    if (filtered.length > 8) {
      moreWrap.style.display = "flex";
      moreBtn.textContent = ledgerExpanded ? "收起" : `展开全部 (${filtered.length})`;
    } else {
      moreWrap.style.display = "none";
    }
  }
}

export function renderBudgetView(data: BudgetSummaryPayload | null | undefined): void {
  const summary = data?.summary;
  if (!summary) return;
  const { essential: ess, leisure: leis, policy } = summary;
  state.budgetMode = policy.mode;

  // Left Pane: Unified Budget (hero total + 2 in-bar rows)
  const monthTotal = document.getElementById("budget-month-total");
  if (monthTotal) {
    monthTotal.textContent = `本月 ${fmtRmbClean(ess.monthUsd + leis.monthUsd)}`;
  }

  const todayTotal = document.getElementById("budget-today-total");
  if (todayTotal) {
    const formatted = fmtRmbClean(ess.todayUsd + leis.todayUsd);
    const numPart = formatted.replace(/^¥/, "");
    todayTotal.innerHTML = `<span class="budget-hero-currency">¥</span>${escapeHtml(numPart)}`;
  }

  // Row 1: Essential
  const essSpent = document.getElementById("budget-ess-spent");
  const essPctEl = document.getElementById("budget-ess-pct");
  const essFill = document.getElementById("budget-ess-today-fill");
  const essBadge = document.getElementById("budget-ess-badge");
  const essTone = ess.dailyWarnTriggered ? "warn" : "essential";
  const essPct = ess.dailyWarnUsd > 0 ? Math.round((ess.todayUsd / ess.dailyWarnUsd) * 100) : 0;
  if (essSpent) {
    essSpent.textContent = fmtRmbClean(ess.todayUsd);
  }
  if (essPctEl) {
    essPctEl.textContent = `${essPct}%`;
    essPctEl.className = `budget-bar-pct${ess.dailyWarnTriggered ? " warn" : ""}`;
  }
  if (essFill) {
    essFill.style.width = `${Math.min(100, essPct)}%`;
    essFill.className = `budget-labeled-fill ${essTone}`;
  }
  if (essBadge) {
    const warn = Boolean(ess.dailyWarnTriggered || ess.monthlyWarnTriggered);
    essBadge.style.display = warn ? "inline" : "none";
    essBadge.textContent = "预警";
    essBadge.className = "budget-inline-status warn";
  }

  // Row 2: Leisure
  const leisSpent = document.getElementById("budget-leis-spent");
  const leisPctEl = document.getElementById("budget-leis-pct");
  const leisFill = document.getElementById("budget-leis-today-fill");
  const leisBadge = document.getElementById("budget-leis-badge");
  const leisPct = leis.dailyCapUsd > 0 ? Math.round((leis.todayUsd / leis.dailyCapUsd) * 100) : 0;
  if (leisSpent) {
    leisSpent.textContent = fmtRmbClean(leis.todayUsd);
  }
  const leisTone =
    leis.dailyCapped || leis.monthlyCapped
      ? "capped"
      : leisPct >= 75
        ? "warn"
        : "leisure";
  if (leisPctEl) {
    leisPctEl.textContent = `${leisPct}%`;
    leisPctEl.className = `budget-bar-pct${leisTone === "capped" ? " capped" : leisTone === "warn" ? " warn" : ""}`;
  }
  if (leisFill) {
    leisFill.style.width = `${Math.min(100, leisPct)}%`;
    leisFill.className = `budget-labeled-fill ${leisTone}`;
  }
  if (leisBadge) {
    if (policy.mode === "text_only") {
      leisBadge.style.display = "inline";
      leisBadge.textContent = "仅文本";
      leisBadge.className = "budget-inline-status muted";
    } else if (leis.dailyCapped || leis.monthlyCapped) {
      leisBadge.style.display = "inline";
      leisBadge.textContent = "超额";
      leisBadge.className = "budget-inline-status capped";
    } else {
      leisBadge.style.display = "none";
    }
  }

  renderMergedBreakdown(summary);

  // Sync inline cap inputs & advanced settings (without clobbering active typing focus)
  const modeSummary = document.getElementById("budget-mode-summary");
  if (modeSummary) {
    modeSummary.textContent = MODE_LABELS[policy.mode] || policy.mode;
  }

  document.querySelectorAll("#budget-mode-selector .budget-mode-btn").forEach((b) => {
    b.classList.toggle("active", b.getAttribute("data-budget-mode") === policy.mode);
  });

  const setValIfNotFocused = (id: string, v: unknown): void => {
    const el = inputById(id);
    if (el && document.activeElement !== el) {
      el.value = String(v);
    }
  };
  setValIfNotFocused("input-ess-daily-rmb", (policy.essentialDailyWarnUsd * USD_TO_RMB).toFixed(2));
  setValIfNotFocused("input-leis-daily-rmb", (policy.leisureDailyCapUsd * USD_TO_RMB).toFixed(2));
  setValIfNotFocused("input-ess-monthly", policy.essentialMonthlyWarnUsd);
  setValIfNotFocused("input-leis-monthly", policy.leisureMonthlyCapUsd);
  setValIfNotFocused("input-max-watch-day", policy.maxWatchFramesPerDay);
  setValIfNotFocused("input-max-listen-day", policy.maxListenClipsPerDay);
  setValIfNotFocused("input-max-listen-sec", policy.maxListenClipSeconds);
  setValIfNotFocused("input-confirm-usd", policy.confirmThresholdUsd);

  const audioKey = `${policy.audioProvider}::${policy.audioModel}`;
  const visionKey = `${policy.visionProvider}::${policy.visionModel}`;
  const audioSel = selectById("select-audio-model");
  const visionSel = selectById("select-vision-model");
  if (audioSel && Array.from(audioSel.options).some((o) => o.value === audioKey)) {
    audioSel.value = audioKey;
  }
  if (visionSel && Array.from(visionSel.options).some((o) => o.value === visionKey)) {
    visionSel.value = visionKey;
  }

  // Pending approvals
  const approvalsCard = document.getElementById("budget-approvals-card");
  const approvalsList = document.getElementById("budget-approvals-list");
  const pending = Array.isArray(summary.pendingApprovals) ? summary.pendingApprovals : [];
  if (approvalsCard && approvalsList) {
    if (pending.length === 0) {
      approvalsCard.style.display = "none";
      approvalsList.innerHTML = "";
    } else {
      approvalsCard.style.display = "flex";
      approvalsList.innerHTML = pending
        .map(
          (req) => `<div class="budget-approval-row">
            <div class="budget-ledger-text">
              <span class="budget-ledger-summary">${escapeHtml(req.title || req.itemId)} (${escapeHtml(req.modality)})</span>
              <span class="budget-ledger-meta">预估 ${fmtRmbClean(req.estimatedUsd)} (${fmtUsd(req.estimatedUsd)}) · ${escapeHtml(req.reason)}</span>
            </div>
            <div style="display:flex;gap:6px;flex-shrink:0;">
              <button class="btn btn-primary btn-sm" data-approve-id="${escapeHtml(req.id)}" data-decision="approved" type="button">放行</button>
              <button class="btn btn-ghost btn-sm" data-approve-id="${escapeHtml(req.id)}" data-decision="denied" type="button">拒绝</button>
            </div>
          </div>`,
        )
        .join("");
      approvalsList.querySelectorAll("button[data-approve-id]").forEach((btn) => {
        btn.addEventListener("click", () => {
          void resolveBudgetApproval(
            btn.getAttribute("data-approve-id"),
            btn.getAttribute("data-decision"),
          );
        });
      });
    }
  }

  renderLedgerRows(Array.isArray(summary.recentEntries) ? summary.recentEntries : []);
}

export async function saveBudgetPolicy(opts: { silent?: boolean } = {}): Promise<void> {
  const num = (id: string, fallback: number): number => {
    const v = Number(inputById(id)?.value);
    return Number.isFinite(v) ? v : fallback;
  };
  const splitModel = (
    id: string,
    defP: string,
    defM: string,
  ): { provider: string; model: string } => {
    const raw = String(selectById(id)?.value || "");
    const idx = raw.indexOf("::");
    return idx > 0
      ? { provider: raw.slice(0, idx), model: raw.slice(idx + 2) }
      : { provider: defP, model: defM };
  };
  const audio = splitModel("select-audio-model", "penguin-go", "gemini-4-argon");
  const vision = splitModel("select-vision-model", "penguin-go", "gemini-3.8-flash");
  const policy = {
    mode: state.budgetMode || "allowance",
    leisureDailyCapUsd: rmbToUsd(num("input-leis-daily-rmb", 0.36)),
    leisureMonthlyCapUsd: num("input-leis-monthly", 1.0),
    essentialDailyWarnUsd: rmbToUsd(num("input-ess-daily-rmb", 7.25)),
    essentialMonthlyWarnUsd: num("input-ess-monthly", 20.0),
    maxWatchFramesPerDay: num("input-max-watch-day", 4),
    maxListenClipsPerDay: num("input-max-listen-day", 3),
    maxListenClipSeconds: num("input-max-listen-sec", 60),
    confirmThresholdUsd: num("input-confirm-usd", 0.01),
    audioProvider: audio.provider,
    audioModel: audio.model,
    visionProvider: vision.provider,
    visionModel: vision.model,
  };
  try {
    const res = await fetch(apiUrl("budget"), {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ personaId: state.currentId, policy }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    state.budget = data;
    updateTopbarBudgetPill(data.summary);
    renderBudgetView(data);
    setSaveStatus("已保存", true);
    if (!opts.silent) {
      showToast(data.message || "预算策略已保存");
    }
  } catch (err) {
    setSaveStatus("保存失败");
    showError(`保存预算策略失败: ${toErrorMessage(err)}`);
  }
}

export async function resolveBudgetApproval(
  approvalId: string | null,
  decision: string | null,
): Promise<void> {
  if (!approvalId || !decision) return;
  try {
    const res = await fetch(apiUrl(`budget/approvals/${encodeURIComponent(approvalId)}`), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ personaId: state.currentId, decision }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    state.budget = { ...(state.budget || {}), summary: data.summary };
    updateTopbarBudgetPill(data.summary);
    renderBudgetView(state.budget);
    showToast(decision === "approved" ? "已放行本次请求" : "已拒绝本次请求");
  } catch (err) {
    showError(`审批处理失败: ${toErrorMessage(err)}`);
  }
}
