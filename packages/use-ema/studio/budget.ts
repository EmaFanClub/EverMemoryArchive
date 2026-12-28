import {
  apiUrl,
  buttonById,
  editing,
  inspecting,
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
import { editFetch } from "./changes.js";
import { editFields, editorSignal, finishEdit } from "./panels.js";
import type {
  BudgetLedgerEntry,
  BudgetSummaryData,
  BudgetSummaryPayload,
} from "./types.js";

import { hd0Labels } from "../../ema/src/worlds/hd0-actions.js";
import { allowanceUsd, USD_TO_RMB } from "../src/currency.js";

const CATEGORY_COLORS: Record<string, string> = {
  chat_reply: "#3b82f6",
  dream_d0: "#8b5cf6",
  dream_d1: "#a855f7",
  user_media_listen: "#10b981",
  user_media_watch: "#f59e0b",
  user_media_inspect: "#ec4899",
  system_maintenance: "#64748b",
  world_proactive: "#06b6d4",
  world_browse: "#0ea5e9",
  world_listen_clip: "#34d399",
  world_listen_full: "#2dd4bf",
  world_watch_frames: "#fb923c",
  world_inspect: "#f472b6",
};

function getCategoryColor(category: string): string {
  return CATEGORY_COLORS[category] || "#71717a";
}

function renderTrackSegments(
  containerId: string,
  breakdown: Array<{ category: string; count: number; costUsd: number }> | undefined,
  spentUsd: number,
  capUsd: number,
): void {
  const el = document.getElementById(containerId);
  if (!el) return;
  const fillPct =
    capUsd > 0 ? Math.min(100, (spentUsd / capUsd) * 100) : spentUsd > 0 ? 100 : 0;
  const items = (breakdown || [])
    .filter((b) => Number(b.costUsd) > 0)
    .sort((a, b) => b.costUsd - a.costUsd);
  const sumUsd = items.reduce((s, b) => s + Number(b.costUsd || 0), 0);

  if (fillPct <= 0 || sumUsd <= 0) {
    el.innerHTML = "";
    return;
  }

  el.innerHTML = items
    .map((item) => {
      const share = Number(item.costUsd) / sumUsd;
      const w = fillPct * share;
      const color = getCategoryColor(item.category);
      const label = BUDGET_CATEGORY_LABELS[item.category] || item.category;
      const pctLabel = Math.round(share * 100);
      return `<div class="budget-seg" style="width:${w.toFixed(2)}%;background:${color};" title="${escapeHtml(`${label} · ${fmtRmbClean(item.costUsd)} (${pctLabel}%)`)}"></div>`;
    })
    .join("");
}

export const BUDGET_CATEGORY_LABELS: Record<string, string> = {
  teacher: "Ema 设置（已计价）",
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

function fmtRmbClean(usd: unknown): string {
  const rmb = Number(usd || 0) * USD_TO_RMB;
  if (rmb === 0) return "¥0.00";
  if (rmb < 0.0005) return "¥<0.001";
  if (rmb < 0.01) return `¥${rmb.toFixed(3)}`;
  if (rmb >= 100) return `¥${Math.round(rmb)}`;
  return `¥${rmb.toFixed(2)}`;
}

function setSaveStatus(text: string): void {
  const el = document.getElementById("budget-save-status");
  if (el) el.textContent = text;
}

function updateLiveBarPreview(kind: "essential" | "leisure", capRmb: number): void {
  const summary = state.budget?.summary;
  if (!summary) return;
  const capUsd = capRmb / USD_TO_RMB;
  const spentUsd = kind === "essential" ? summary.essential.todayUsd : summary.leisure.todayUsd;
  const spentRmb = spentUsd * USD_TO_RMB;
  const pct = capRmb > 0 ? Math.round((spentRmb / capRmb) * 100) : 0;

  if (kind === "essential") {
    const pctEl = document.getElementById("budget-ess-pct");
    const badge = document.getElementById("budget-ess-badge");
    const warn = capRmb > 0 && spentRmb >= capRmb;
    if (pctEl) pctEl.textContent = `${pct}%`;
    if (badge) badge.style.display = warn ? "inline" : "none";
    renderTrackSegments("budget-ess-segments", summary.essential.todayBreakdown, spentUsd, capUsd);
  } else {
    const pctEl = document.getElementById("budget-leis-pct");
    const badge = document.getElementById("budget-leis-badge");
    const capped = capRmb > 0 && spentRmb >= capRmb;
    if (pctEl) pctEl.textContent = `${pct}%`;
    if (badge && state.budgetMode !== "text_only") {
      badge.style.display = capped ? "inline" : "none";
      badge.textContent = "超额";
    }
    renderTrackSegments("budget-leis-segments", summary.leisure.todayBreakdown, spentUsd, capUsd);
  }
}

let budgetLoadSeq = 0;
let budgetSaveSeq = 0;
let inspectSeq = 0, inspectId = "", activitySeq = 0;
let ledger: BudgetLedgerEntry[] = [];

export function leaveBudget() {
  ++budgetLoadSeq;
  ++budgetSaveSeq;
  ++inspectSeq;
  inspectId = "";
  ledger = [];
  lockBudget(false);
  setSaveStatus("");
}

// The same panel may briefly show B's spending over A's open policy editor.
// Only A's load/save owns the form. The inspector owns just the displayed ledger.
export function syncBudgetMode(id?: string) {
  ++inspectSeq;
  inspectId = id ?? "";
  if (id && inspecting("step-budget")) void loadBudgetSummary();
  else if (editing("step-budget")) {
    renderSummary(state.budget?.personaId === state.currentId ? state.budget.summary : undefined);
    previewBudget();
  }
}

export function setBudgetLedgerFilter(filter: LedgerFilter): void {
  activeLedgerFilter = filter;
  ledgerExpanded = false;
  document.querySelectorAll("#budget-ledger-filters .budget-filter-btn").forEach((b) => {
    b.classList.toggle("active", b.getAttribute("data-ledger-filter") === filter);
  });
  renderLedgerRows(ledger);
}

export function toggleBudgetLedgerExpanded(): void {
  ledgerExpanded = !ledgerExpanded;
  renderLedgerRows(ledger);
}

export async function loadActivitySummary(): Promise<void> {
  if (!inspecting("step-routine")) return;
  const seq = ++activitySeq;
  const metaEl = document.getElementById("activity-rhythm-meta");
  const gridEl = document.getElementById("activity-rhythm-grid");
  const ticksEl = document.getElementById("activity-recent-ticks");
  if (!gridEl) return;
  const id = state.currentId;
  if (metaEl) metaEl.textContent = "正在读取作息…";
  gridEl.replaceChildren();
  ticksEl?.replaceChildren();
  try {
    const res = await fetch(apiUrl("world/activity/status?persona=" + encodeURIComponent(id)));
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (seq !== activitySeq || state.currentId !== id || !inspecting("step-routine")) return;
    const p = id && data?.personaId === id ? data.status : null;
    if (!p) {
      if (metaEl) metaEl.textContent = "暂未启用";
      gridEl.innerHTML = "";
      if (ticksEl) ticksEl.innerHTML = "";
      return;
    }
    const render = (rows: Array<{label:string; val:string}>) => {
      gridEl.innerHTML = rows.map(({label,val}) =>
        `<div class="activity-stat-box"><span class="activity-stat-label">${escapeHtml(label)}</span><span class="activity-stat-val">${escapeHtml(val)}</span></div>`
      ).join("");
    };
    if (p.actor) {
      const a = p.actor;
      const labels: Record<string,string> = {
        online:"在线", paused:"已暂停", offline:"离线", starting:"启动中",
        ready:"待命", deciding:"思考中", deferred:"稍后再看", blocked:"已暂停",
        resting:"休息", reading:"读书", browsing:"浏览资料",
      };
      if (metaEl) metaEl.textContent = labels[a.state] ?? "状态未知";
      render([
        {label:"当前活动", val:labels[a.activity] ?? hd0Labels[a.activity] ?? "—"},
        {label:"注意力", val:labels[a.attention] ?? "—"},
        {label:"常规定时", val:fmtClock(a.nextAt * 1000)},
        {label:"今日主动交流", val:`${p.personaSentTodayCount ?? 0} 轮`},
      ]);
      if (ticksEl) ticksEl.textContent = a.reason ? "原因：" + a.reason : "";
      return;
    }
    const reasonMap: Record<string, string> = {
      self_schedule_due: "自己定下的",
      morning_wake: "明早醒来",
      safety_net: "长周期兜底",
      open_loop_due: "约定提醒",
      organic_rhythm: "兜底看看",
      startup_catch_up: "重启后检查",
      first_run_warmup: "首次问候",
      self_paced: "自定节奏",
    };
    const nextReason = String(p.nextWakeReason || "");
    const nextStr = p.nextWakeAtMs
      ? `${fmtClock(p.nextWakeAtMs)}（${reasonMap[nextReason] || nextReason || "排期"}）`
      : "未安排";
    const quietStr = p.quietPolicy
      ? `${fmtMinutesToHHMM(p.quietPolicy.quietHoursStartMinute)} – ${fmtMinutesToHHMM(p.quietPolicy.quietHoursEndMinute)}`
      : "23:30 – 07:30";
    if (metaEl) {
      metaEl.textContent = p.pinnedRoute?.label
        ? `所在群聊：${p.pinnedRoute.label}`
        : `所在频道：${p.pinnedRoute?.channelId || "未绑定"}`;
    }
    render([
      { label: "下次醒来", val: nextStr },
      { label: "休息时间", val: quietStr },
      {
        label: "今日主动交流",
        val: p.quietPolicy?.dailyProactiveCap != null && p.quietPolicy.mode !== "advisory"
          ? `${p.personaSentTodayCount ?? 0} / ${p.quietPolicy.dailyProactiveCap} 轮`
          : `${p.personaSentTodayCount ?? 0} 轮`,
      },
      {
        label: "自排期 / 日记",
        val: `${p.pendingSelfSchedulesCount ?? 0} 条 / ${p.journalCount ?? 0} 篇`,
      },
    ]);

    const upcomingSchedules: Array<Record<string, unknown>> = Array.isArray(p.upcomingSelfSchedules)
      ? p.upcomingSelfSchedules.slice(0, 4)
      : [];
    const kindMap: Record<string, string> = {
      thought: "念头",
      commitment: "约定",
      self_activity: "小安排",
    };
    const scheduleRows = upcomingSchedules.map((s) => {
      const kindLabel = kindMap[String(s.kind || "thought")] || "安排";
      const noteText = String(s.note || "").trim() || "待定";
      return `<div class="activity-tick-row"><span class="activity-tick-main"><strong>[计划·${escapeHtml(kindLabel)}]</strong> ${escapeHtml(noteText)}</span><span class="activity-tick-time">${escapeHtml(fmtClock(s.fireAtMs))}</span></div>`;
    });

    const ticks: Array<Record<string, unknown>> = Array.isArray(p.recentTicks)
      ? p.recentTicks.slice(0, 3)
      : [];
    if (ticksEl) {
      const tickRows = ticks.map((t) => {
        const policyAction = String(t.policyAction || "");
        const deliveryStatus = String(t.deliveryStatus || "");
        const rawReason = String(t.intentReason || "");
        const isSilentCap =
          policyAction === "record_as_diary_only" || rawReason.includes("missing spoken text");
        const statusTag =
          deliveryStatus === "delivered"
            ? "已发送"
            : t.intentKind === "diary_only"
              ? "记了日记"
              : isSilentCap
                ? "没打扰"
                : deliveryStatus === "failed"
                  ? "未发送"
                  : "安静待着";
        const rawTitle = String(t.messagePreview || t.title || "").trim();
        const preview =
          !rawTitle || rawTitle === "actor_session_idle" || rawTitle === "ambient_check"
            ? isSilentCap
              ? String(t.policyReason || "").startsWith("daily_cap_reached")
                ? "今日主动交流已达设定轮数"
                : "本轮未主动发言"
              : "醒来看了一眼，没有发消息"
            : rawTitle;
        return `<div class="activity-tick-row"><span class="activity-tick-main"><strong>[${escapeHtml(statusTag)}]</strong> ${escapeHtml(preview)}</span><span class="activity-tick-time">${escapeHtml(fmtClock(t.evaluatedAtMs))}</span></div>`;
      });
      ticksEl.innerHTML =
        scheduleRows.length > 0 || tickRows.length > 0
          ? [...scheduleRows, ...tickRows].join("")
          : `<div class="meta-label">暂无安排与近期动态</div>`;
    }
  } catch {
    if (seq !== activitySeq || state.currentId !== id || !inspecting("step-routine")) return;
    if (metaEl) metaEl.textContent = "作息状态暂不可用";
    gridEl.innerHTML = "";
    if (ticksEl) ticksEl.innerHTML = "";
  }
}

export function updateTopbarBudgetPill(summary: BudgetSummaryData | null | undefined): void {
  const pillText = document.getElementById("topbar-budget-text");
  if (!pillText) return;
  const e = summary?.essential?.todayUsd;
  const l = summary?.leisure?.todayUsd;
  pillText.textContent = "今日 —";
  if (typeof e !== "number" || typeof l !== "number" || !Number.isFinite(e + l) || e < 0 || l < 0) return;
  const total = e + l;
  pillText.textContent = "今日 ≈ " + fmtRmbClean(total);
}

function renderShare(summary: BudgetSummaryData) {
  const share = document.getElementById("spending-share");
  if (!share) return;
  const e = summary.essential.todayUsd, l = summary.leisure.todayUsd, total = e + l;
  if (!total) { share.textContent = ""; return; }
  const pct = (part: number, sum: number) => Math.round(100 * part / sum) + "%";
  const rows = summary?.essential.todayBreakdown?.filter(b => b.category === "teacher") ?? [];
  const t = rows.reduce((a, row) => a + row.costUsd, 0);
  // Only a separately attributed expense can be reported as Teacher. Never add it twice.
  share.textContent = "必要开销 " + pct(e,total) + "　零花钱 " + pct(l,total) +
    (rows.length && e && t >= 0 && t <= e ? "　Ema 占必要开销 " + pct(t,e) + "，占全部 " + pct(t,total) : "");
}

export function refreshCurrentSpending() {
  if (!editing("step-budget") && !inspecting("step-budget")) void loadBudgetSummary({ silent: true });
}

export async function loadBudgetSummary(opts: { silent?: boolean } = {}): Promise<void> {
  const readonly = !opts.silent && inspecting("step-budget");
  const targetPersonaId = readonly ? inspectId : state.currentId;
  if (!targetPersonaId || (!opts.silent && !readonly && !editing("step-budget"))) return;
  const seq = readonly ? ++inspectSeq : ++budgetLoadSeq;
  const current = () => readonly
    ? seq === inspectSeq && inspecting("step-budget")
    : seq === budgetLoadSeq && targetPersonaId === state.currentId;
  if (!opts.silent) {
    if (!readonly) { state.budget = null; setSaveStatus(""); }
    renderSummary();
  }
  try {
    const res = await fetch(apiUrl(`budget?personaId=${encodeURIComponent(targetPersonaId)}`));
    const data = (await res.json()) as BudgetSummaryPayload;
    if (!current()) return;
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    const { essential, leisure } = data.summary ?? {};
    if (data.personaId !== targetPersonaId || !Number.isFinite(essential?.todayUsd) || !Number.isFinite(leisure?.todayUsd))
      throw Error("暂无当天的计费数据");
    if (readonly) return renderSummary(data.summary);
    updateTopbarBudgetPill(data.summary);
    if (!opts.silent) {
      state.budget = data;
      renderBudgetView(data, true);
    }
  } catch (err) {
    if (!current()) return;
    if (!readonly) updateTopbarBudgetPill(null);
    if (!opts.silent) {
      if (readonly || editing("step-budget")) renderSummary(undefined, "暂时无法读取开销");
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

  const totalUsd = summary.essential.todayUsd + summary.leisure.todayUsd;
  if (rows.length === 0 || totalUsd <= 0) {
    el.innerHTML = "";
    return;
  }

  const top = rows.slice(0, 6);
  const listHtml = top
    .map((item) => {
      const label = BUDGET_CATEGORY_LABELS[item.category] || item.category;
      const pct = Math.round((Math.max(0, item.costUsd) / totalUsd) * 100);
      const color = getCategoryColor(item.category);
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

  el.innerHTML = `<div class="budget-breakdown-list">${listHtml}</div>`;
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

function renderSummary(summary?: BudgetSummaryData, message = "正在读取开销…") {
  const pane = document.getElementById("step-budget");
  if (!pane) return;
  const readonly = inspecting("step-budget");
  pane.querySelectorAll<HTMLElement>("[data-edit-only]").forEach(el => { el.hidden = readonly || !summary; });
  pane.querySelectorAll<HTMLElement>("[data-inspect-only]").forEach(el => {
    el.hidden = !readonly || (!summary && el.id !== "btn-refresh-budget");
  });
  const panel = pane.querySelector<HTMLElement>(".budget-panel");
  if (panel) panel.hidden = !summary;
  const monthTotal = document.getElementById("budget-month-total");
  ledger = readonly ? summary?.recentEntries ?? [] : [];
  if (!summary) {
    if (monthTotal) monthTotal.textContent = message;
    return;
  }
  const { essential: ess, leisure: leis, policy } = summary;
  renderShare(summary);
  const essCap = document.getElementById("budget-ess-cap"), leisCap = document.getElementById("budget-leis-cap");
  if (essCap) essCap.textContent = fmtRmbClean(ess.dailyWarnUsd);
  if (leisCap) leisCap.textContent = fmtRmbClean(leis.dailyCapUsd);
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
  const essBadge = document.getElementById("budget-ess-badge");
  const essPct = ess.dailyWarnUsd > 0 ? Math.round((ess.todayUsd / ess.dailyWarnUsd) * 100) : 0;
  if (essSpent) essSpent.textContent = fmtRmbClean(ess.todayUsd);
  if (essPctEl) essPctEl.textContent = `${essPct}%`;
  if (essBadge) {
    const warn = Boolean(ess.dailyWarnTriggered || ess.monthlyWarnTriggered);
    essBadge.style.display = warn ? "inline" : "none";
    essBadge.textContent = "预警";
  }
  renderTrackSegments("budget-ess-segments", ess.todayBreakdown, ess.todayUsd, ess.dailyWarnUsd);

  // Row 2: Leisure
  const leisSpent = document.getElementById("budget-leis-spent");
  const leisPctEl = document.getElementById("budget-leis-pct");
  const leisBadge = document.getElementById("budget-leis-badge");
  const leisPct = leis.dailyCapUsd > 0 ? Math.round((leis.todayUsd / leis.dailyCapUsd) * 100) : 0;
  if (leisSpent) leisSpent.textContent = fmtRmbClean(leis.todayUsd);
  if (leisPctEl) leisPctEl.textContent = `${leisPct}%`;
  if (leisBadge) {
    if (policy.mode === "text_only") {
      leisBadge.style.display = "inline";
      leisBadge.textContent = "仅文本";
    } else if (leis.dailyCapped || leis.monthlyCapped) {
      leisBadge.style.display = "inline";
      leisBadge.textContent = "超额";
    } else {
      leisBadge.style.display = "none";
    }
  }
  renderTrackSegments("budget-leis-segments", leis.todayBreakdown, leis.todayUsd, leis.dailyCapUsd);

  renderMergedBreakdown(summary);
  if (readonly) renderLedgerRows(ledger);
}

function renderBudgetView(data: BudgetSummaryPayload, initial = false) {
  const summary = data.summary;
  if (!summary) return;
  if (editing("step-budget")) renderSummary(summary);
  // Approval receipts update spending without replacing the open draft.
  if (initial) fillBudgetInputs(summary.policy);
  previewBudget();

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
          if (!btn.isConnected || data.personaId !== state.currentId) return;
          void resolveBudgetApproval(
            btn.getAttribute("data-approve-id"),
            btn.getAttribute("data-decision"),
          );
        });
      });
    }
  }
}

type Policy = BudgetSummaryData["policy"];
const amounts = {
  daily_cny: "input-leis-daily-rmb", monthly_cny: "input-leis-monthly-rmb",
  essential_daily_cny: "input-ess-daily-rmb", essential_monthly_cny: "input-ess-monthly-rmb",
  max_watch_frames_per_day: "input-max-watch-day", max_listen_clips_per_day: "input-max-listen-day",
  max_listen_clip_seconds: "input-max-listen-sec", confirm_threshold_usd: "input-confirm-usd",
};
const senses = ["audio", "vision"] as const;
const modes = () => document.querySelectorAll<HTMLButtonElement>("#budget-mode-selector [data-budget-mode]");

function setMode(mode: string) {
  state.budgetMode = mode;
  document.getElementById("budget-mode-summary")!.textContent = MODE_LABELS[mode] || mode;
  modes().forEach(b => b.classList.toggle("active", b.dataset.budgetMode === mode));
}

function fillBudgetInputs(policy: Policy) {
  const fields = editFields();
  for (const [field, id] of Object.entries(amounts)) {
    const input = inputById(id)!;
    const value = Number(policy[input.dataset.policy as keyof Policy]);
    input.defaultValue = id.endsWith("-rmb") ? (value * USD_TO_RMB).toFixed(2) : String(value);
    input.value = String(fields[field] ?? input.defaultValue);
  }
  for (const kind of senses) {
    const el = selectById(`select-${kind}-model`)!;
    const proposal = fields[`${kind}_model`];
    el.value = typeof proposal === "string" && Array.from(el.options).some(o => o.value === proposal)
      ? proposal : `${policy[`${kind}Provider`]}::${policy[`${kind}Model`]}`;
  }
  setMode(typeof fields.mode === "string" && Object.hasOwn(MODE_LABELS, fields.mode) ? fields.mode : policy.mode);
  const details = document.getElementById("budget-advanced-details") as HTMLDetailsElement;
  details.open = Object.keys(fields).some(k => !["daily_cny", "monthly_cny", "essential_daily_cny", "essential_monthly_cny"].includes(k));
}

// Compare with the displayed amount before converting: untouched rounded yuan
// must never overwrite the more precise dollar amount, or a custom provider.
function changedPolicy(policy: Policy): Partial<Policy> | undefined {
  const patch: Partial<Policy> = {};
  for (const id of Object.values(amounts)) {
    const input = inputById(id)!;
    if (input.valueAsNumber === Number(input.defaultValue)) continue;
    const value = id.endsWith("-rmb") ? allowanceUsd(input.value) : input.valueAsNumber;
    if (!input.validity.valid || !Number.isFinite(value)) return;
    Object.assign(patch, { [input.dataset.policy!]: value });
  }
  for (const kind of senses) {
    const value = selectById(`select-${kind}-model`)!.value;
    if (!value || value === `${policy[`${kind}Provider`]}::${policy[`${kind}Model`]}`) continue;
    [patch[`${kind}Provider`], patch[`${kind}Model`]] = value.split("::", 2);
  }
  if (state.budgetMode !== policy.mode) patch.mode = state.budgetMode;
  return patch;
}

function previewBudget() {
  if (!editing("step-budget") || !state.currentId || state.budget?.personaId !== state.currentId || !state.budget.summary) return;
  const patch = changedPolicy(state.budget.summary.policy);
  const changed = patch && Object.keys(patch).length;
  buttonById("btn-save-budget")!.disabled = !changed;
  setSaveStatus(patch ? "" : "请检查金额或范围");
  if (!patch) return;
  updateLiveBarPreview("essential", inputById(amounts.essential_daily_cny)!.valueAsNumber);
  updateLiveBarPreview("leisure", inputById(amounts.daily_cny)!.valueAsNumber);
  return changed ? patch : undefined;
}

function lockBudget(locked: boolean) {
  document.querySelectorAll<HTMLElement>("#step-budget [data-edit-only]").forEach(el => el.inert = locked);
}

export function bindBudgetEditor() {
  document.getElementById("step-budget")!.addEventListener("input", previewBudget);
  modes().forEach(b => b.onclick = () => {
    setMode(b.dataset.budgetMode!);
    previewBudget();
  });
  buttonById("btn-save-budget")!.onclick = saveBudgetPolicy;
}

async function saveBudgetPolicy(): Promise<void> {
  const policy = previewBudget();
  if (!policy) return;
  const signal = editorSignal();
  lockBudget(true);
  setSaveStatus("保存中…");
  ++budgetLoadSeq;
  const targetPersonaId = state.currentId;
  const saveSeq = ++budgetSaveSeq;
  try {
    const res = await editFetch(apiUrl("budget"), {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ personaId: targetPersonaId, policy }),
    });
    const data = await res.json();
    if (saveSeq !== budgetSaveSeq || targetPersonaId !== state.currentId) return;
    if (!res.ok || !data.ok || !data.summary) throw new Error(data.error || `HTTP ${res.status}`);
    if (data.personaId !== targetPersonaId) throw Error("伙伴已变更");
    state.budget = data;
    updateTopbarBudgetPill(data.summary);
    finishEdit(signal);
  } catch (err) {
    if (saveSeq !== budgetSaveSeq || targetPersonaId !== state.currentId) return;
    setSaveStatus("保存失败");
    showError(`保存预算策略失败: ${toErrorMessage(err)}`);
  } finally {
    if (saveSeq === budgetSaveSeq) lockBudget(false);
  }
}

export async function resolveBudgetApproval(
  approvalId: string | null,
  decision: string | null,
): Promise<void> {
  if (!editing("step-budget") || !approvalId || !decision || state.budget?.personaId !== state.currentId) return;
  const saveSeq = ++budgetSaveSeq;
  const targetPersonaId = state.currentId;
  try {
    const res = await fetch(apiUrl(`budget/approvals/${encodeURIComponent(approvalId)}`), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ personaId: targetPersonaId, decision }),
    });
    const data = await res.json();
    if (saveSeq !== budgetSaveSeq || targetPersonaId !== state.currentId) return;
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    if (data.personaId !== targetPersonaId) throw Error("伙伴已变更");
    state.budget = { ...(state.budget || {}), summary: data.summary };
    updateTopbarBudgetPill(data.summary);
    renderBudgetView(state.budget);
    showToast(decision === "approved" ? "已放行本次请求" : "已拒绝本次请求");
  } catch (err) {
    if (saveSeq !== budgetSaveSeq || targetPersonaId !== state.currentId) return;
    showError(`审批处理失败: ${toErrorMessage(err)}`);
  }
}
