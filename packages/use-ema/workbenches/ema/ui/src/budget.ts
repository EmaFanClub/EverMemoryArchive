import {
  apiUrl,
  escapeHtml,
  fmtClock,
  fmtMinutesToHHMM,
  fmtRmbApprox,
  fmtUsd,
  inputById,
  selectById,
  showError,
  showToast,
  state,
  toErrorMessage,
} from "./state.js";
import type {
  BudgetBreakdownItem,
  BudgetLedgerEntry,
  BudgetSummaryData,
  BudgetSummaryPayload,
} from "./types.js";

const USD_TO_RMB = 7.25;

export const BUDGET_CATEGORY_LABELS: Record<string, string> = {
  chat_reply: "聊天回复",
  dream_d0: "短期归档 D0",
  dream_d1: "长期压缩 D1",
  user_media_inspect: "点名查详情",
  user_media_watch: "点名看关键帧",
  user_media_listen: "点名听音频",
  system_maintenance: "系统维护",
  world_browse: "B站刷列表",
  world_inspect: "自主看详情",
  world_watch_frames: "自主看关键帧",
  world_listen_clip: "自主听歌切片",
  world_listen_full: "自主完整听歌",
  world_proactive: "自主活动巡检",
};

type LedgerFilter = "all" | "leisure" | "essential";

let activeLedgerFilter: LedgerFilter = "all";
let ledgerExpanded = false;

function fmtRmbClean(usd: unknown): string {
  const rmb = Number(usd || 0) * USD_TO_RMB;
  if (rmb === 0) return "¥0.00";
  if (rmb < 0.01) return `¥${rmb.toFixed(3)}`;
  if (rmb >= 100) return `¥${Math.round(rmb)}`;
  return `¥${rmb.toFixed(2)}`;
}

function fmtUsdCompact(usd: unknown): string {
  const n = Number(usd || 0);
  if (n === 0) return "$0.00";
  if (n < 0.01) return `$${n.toFixed(3)}`;
  return `$${n.toFixed(2)}`;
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
  const hint = document.getElementById("budget-dirty-hint");
  const btn = document.getElementById("btn-save-budget");
  if (hint) {
    hint.textContent = dirty
      ? "策略已调整，点击右侧保存后立即生效"
      : "由内核 BudgetGate 实时执行，绝不静默超支";
    hint.style.color = dirty ? "#6ee7b7" : "";
  }
  if (btn) {
    btn.textContent = dirty ? "保存更改" : "保存策略";
  }
}

export function syncBudgetPresetSelection(): void {
  const daily = Number(inputById("input-leis-daily")?.value || 0);
  const presetBar = document.getElementById("budget-preset-bar");
  if (presetBar) {
    presetBar.classList.toggle("dimmed", state.budgetMode === "text_only");
  }
  document.querySelectorAll("#budget-preset-selector .budget-preset-chip").forEach((btn) => {
    const targetDaily = Number(btn.getAttribute("data-preset-daily") || -1);
    const matched = Math.abs(daily - targetDaily) < 0.001;
    btn.classList.toggle("active", matched);
  });
}

export function applyBudgetPreset(btn: Element): void {
  const daily = btn.getAttribute("data-preset-daily");
  const monthly = btn.getAttribute("data-preset-monthly");
  const watch = btn.getAttribute("data-preset-watch");
  const listen = btn.getAttribute("data-preset-listen");
  const setVal = (id: string, v: string | null): void => {
    const el = inputById(id);
    if (el && v !== null) el.value = v;
  };
  setVal("input-leis-daily", daily);
  setVal("input-leis-monthly", monthly);
  setVal("input-max-watch-day", watch);
  setVal("input-max-listen-day", listen);
  if (state.budgetMode === "text_only") {
    state.budgetMode = "allowance";
    document.querySelectorAll("#budget-mode-selector .budget-mode-btn").forEach((b) => {
      b.classList.toggle("active", b.getAttribute("data-budget-mode") === "allowance");
    });
  }
  syncBudgetPresetSelection();
  markBudgetDirty(true);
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

export function renderBreakdownChips(
  containerId: string,
  items: BudgetBreakdownItem[] | undefined,
): void {
  const el = document.getElementById(containerId);
  if (!el) return;
  if (!Array.isArray(items) || items.length === 0) {
    el.innerHTML = "";
    return;
  }
  el.innerHTML = items
    .slice(0, 4)
    .map((item) => {
      const label = BUDGET_CATEGORY_LABELS[item.category] || item.category;
      return `<div class="budget-cat-row">
        <span class="budget-cat-name">${escapeHtml(label)}<span class="budget-cat-count">×${item.count}</span></span>
        <span class="budget-cat-val">${fmtRmbClean(item.costUsd)}</span>
      </div>`;
    })
    .join("");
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
    ledgerEl.innerHTML = `<div class="meta-label" style="padding: 12px 2px;">该分类暂无消费记录。</div>`;
    if (moreWrap) moreWrap.style.display = "none";
    return;
  }

  const limit = ledgerExpanded ? filtered.length : 8;
  const visible = filtered.slice(0, limit);
  ledgerEl.innerHTML = visible
    .map((e) => {
      const isEss = e.track === "essential";
      const dotCls = isEss ? "essential" : "leisure";
      const catLabel = BUDGET_CATEGORY_LABELS[e.category] || e.category;
      const metaParts = [fmtClock(e.createdAtMs), isEss ? "必需" : "零用钱", catLabel];
      if (e.model) metaParts.push(e.model);
      if (Number(e.audioSeconds) > 0) metaParts.push(`${e.audioSeconds}s音频`);
      if (Number(e.frameCount) > 0) metaParts.push(`${e.frameCount}帧`);
      return `<div class="budget-ledger-row">
        <div class="budget-ledger-left">
          <span class="budget-ledger-dot ${dotCls}" aria-hidden="true"></span>
          <div class="budget-ledger-text">
            <span class="budget-ledger-summary">${escapeHtml(e.summary || catLabel)}</span>
            <span class="budget-ledger-meta">${escapeHtml(metaParts.join(" · "))}</span>
          </div>
        </div>
        <div class="budget-ledger-cost-col">
          <span class="budget-ledger-cost">${fmtRmbClean(e.costUsd)}</span>
          <span class="budget-ledger-cost-usd">${fmtUsdCompact(e.costUsd)}</span>
        </div>
      </div>`;
    })
    .join("");

  if (moreWrap && moreBtn) {
    if (filtered.length > 8) {
      moreWrap.style.display = "flex";
      moreBtn.textContent = ledgerExpanded
        ? "收起记录"
        : `查看全部 (${filtered.length} 条)`;
    } else {
      moreWrap.style.display = "none";
    }
  }
}

export function renderBudgetView(data: BudgetSummaryPayload | null | undefined): void {
  const summary = data?.summary;
  if (!summary) return;
  const { essential: ess, leisure: leis, policy, estimatedUnitCosts: unit } = summary;
  state.budgetMode = policy.mode;

  // Leisure hero card
  const leisHero = document.getElementById("budget-leis-hero");
  const leisToday = document.getElementById("budget-leis-today");
  const leisUsd = document.getElementById("budget-leis-usd");
  const leisMonth = document.getElementById("budget-leis-month");
  const leisTodayFill = document.getElementById("budget-leis-today-fill");
  const leisMonthFill = document.getElementById("budget-leis-month-fill");
  const leisBadge = document.getElementById("budget-leis-badge");
  if (leisHero) leisHero.textContent = fmtRmbClean(leis.todayUsd);
  if (leisToday) leisToday.textContent = `/ 日上限 ${fmtRmbClean(leis.dailyCapUsd)}`;
  if (leisUsd) leisUsd.textContent = `${fmtUsdCompact(leis.todayUsd)} / ${fmtUsdCompact(leis.dailyCapUsd)}`;
  if (leisMonth) leisMonth.textContent = `${fmtRmbClean(leis.monthUsd)} / ${fmtRmbClean(leis.monthlyCapUsd)}`;
  const leisTone = leis.dailyCapped || leis.monthlyCapped ? "capped" : leis.dailyPercent >= 75 ? "warn" : "leisure";
  if (leisTodayFill) {
    leisTodayFill.style.width = `${Math.min(100, leis.dailyPercent)}%`;
    leisTodayFill.className = `budget-bar-fill ${leisTone}`;
  }
  if (leisMonthFill) {
    leisMonthFill.style.width = `${Math.min(100, leis.monthPercent)}%`;
    leisMonthFill.className = `budget-bar-fill ${leis.monthlyCapped ? "capped" : leis.monthPercent >= 75 ? "warn" : "leisure"}`;
  }
  if (leisBadge) {
    leisBadge.textContent =
      policy.mode === "text_only"
        ? "仅文本省钱"
        : leis.dailyCapped || leis.monthlyCapped
          ? "已触顶 · 仅文本"
          : "独立硬顶";
    leisBadge.className = `budget-badge ${leis.dailyCapped || leis.monthlyCapped ? "budget-badge-capped" : "budget-badge-leisure"}`;
  }
  const countersEl = document.getElementById("budget-sense-counters");
  if (countersEl) {
    countersEl.innerHTML = [
      `看帧 ${leis.watchFramesToday}/${leis.maxWatchFramesPerDay}`,
      `听歌 ${leis.listenClipsToday}/${leis.maxListenClipsPerDay}`,
      `今日余量 ${fmtRmbClean(leis.dailyRemainingUsd)}`,
    ]
      .map((t) => `<span class="budget-counter-chip">${escapeHtml(t)}</span>`)
      .join("");
  }
  renderBreakdownChips("budget-leis-breakdown", leis.todayBreakdown);

  // Essential hero card
  const essHero = document.getElementById("budget-ess-hero");
  const essToday = document.getElementById("budget-ess-today");
  const essUsd = document.getElementById("budget-ess-usd");
  const essMonth = document.getElementById("budget-ess-month");
  const essTodayFill = document.getElementById("budget-ess-today-fill");
  const essMonthFill = document.getElementById("budget-ess-month-fill");
  const essBadge = document.getElementById("budget-ess-badge");
  if (essHero) essHero.textContent = fmtRmbClean(ess.todayUsd);
  if (essToday) essToday.textContent = `/ 预警 ${fmtRmbClean(ess.dailyWarnUsd)}`;
  if (essUsd) essUsd.textContent = `${fmtUsdCompact(ess.todayUsd)} / ${fmtUsdCompact(ess.dailyWarnUsd)}`;
  if (essMonth) essMonth.textContent = `${fmtRmbClean(ess.monthUsd)} / ${fmtRmbClean(ess.monthlyWarnUsd)}`;
  if (essTodayFill) {
    essTodayFill.style.width = `${Math.min(100, ess.todayPercent)}%`;
    essTodayFill.className = `budget-bar-fill ${ess.dailyWarnTriggered ? "warn" : "essential"}`;
  }
  if (essMonthFill) {
    essMonthFill.style.width = `${Math.min(100, ess.monthPercent)}%`;
    essMonthFill.className = `budget-bar-fill ${ess.monthlyWarnTriggered ? "warn" : "essential"}`;
  }
  if (essBadge) {
    essBadge.textContent = ess.dailyWarnTriggered || ess.monthlyWarnTriggered ? "已达预警" : "永不阻断";
    essBadge.className = `budget-badge ${ess.dailyWarnTriggered || ess.monthlyWarnTriggered ? "budget-badge-warn" : "budget-badge-essential"}`;
  }
  renderBreakdownChips("budget-ess-breakdown", ess.todayBreakdown);

  // Mode buttons & advanced form inputs
  document.querySelectorAll("#budget-mode-selector .budget-mode-btn").forEach((b) => {
    b.classList.toggle("active", b.getAttribute("data-budget-mode") === policy.mode);
  });
  const setVal = (id: string, v: unknown): void => {
    const el = inputById(id);
    if (el) el.value = String(v);
  };
  setVal("input-leis-daily", policy.leisureDailyCapUsd);
  setVal("input-leis-monthly", policy.leisureMonthlyCapUsd);
  setVal("input-ess-daily", policy.essentialDailyWarnUsd);
  setVal("input-ess-monthly", policy.essentialMonthlyWarnUsd);
  setVal("input-max-watch-day", policy.maxWatchFramesPerDay);
  setVal("input-max-listen-day", policy.maxListenClipsPerDay);
  setVal("input-max-listen-sec", policy.maxListenClipSeconds);
  setVal("input-confirm-usd", policy.confirmThresholdUsd);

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

  const advBrief = document.getElementById("budget-advanced-brief");
  if (advBrief) {
    advBrief.textContent = `听觉 ${policy.audioModel} · 视觉 ${policy.visionModel}`;
  }

  const unitHint = document.getElementById("budget-unit-cost-hint");
  if (unitHint && unit) {
    unitHint.textContent = `单次估算：看帧 ${fmtRmbClean(unit.watchFramesUsd)} · 听歌切片 ${fmtRmbClean(unit.listenClip45sUsd)}`;
  }
  const cacheHint = document.getElementById("budget-cache-hint");
  if (cacheHint) {
    cacheHint.textContent = `已缓存 ${summary.cacheCount ?? 0} 条 · 同视频不重复扣费`;
  }

  syncBudgetPresetSelection();
  markBudgetDirty(false);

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
              <button class="btn btn-primary btn-sm" data-approve-id="${escapeHtml(req.id)}" data-decision="approved" type="button">放行本次</button>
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

  // Recent ledger entries
  const entries = Array.isArray(summary.recentEntries) ? summary.recentEntries : [];
  renderLedgerRows(entries);
}

export async function saveBudgetPolicy(): Promise<void> {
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
    leisureDailyCapUsd: num("input-leis-daily", 0.05),
    leisureMonthlyCapUsd: num("input-leis-monthly", 1.0),
    essentialDailyWarnUsd: num("input-ess-daily", 1.0),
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
    showToast(data.message || "预算与零用钱策略已保存");
  } catch (err) {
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
    showToast(decision === "approved" ? "已签发本次临时授权" : "已拒绝本次请求");
  } catch (err) {
    showError(`审批处理失败: ${toErrorMessage(err)}`);
  }
}
