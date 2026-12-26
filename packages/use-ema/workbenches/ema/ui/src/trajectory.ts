import { apiUrl, escapeHtml, state } from "./state.js";
import type { Trajectory, TrailEvent } from "../../../../src/services/trajectory.js";

type Week = Trajectory["weeks"][number];
type Metric = keyof Week["totals"];
const series = {
  explore: {
    name: "主动探索",
    unit: "次",
    help: "只数空闲时主动翻开的摘要和浏览、查看、视听记录。展示标题、手动测试和收到的媒体不算。",
    color: "#66d9c4",
    glyph: "M12 3a9 9 0 1 0 0 18 9 9 0 1 0 0-18 M16 8l-2.5 5.5L8 16l2.5-5.5z",
  },
  initiative: {
    name: "主动联系",
    unit: "次",
    help: "按绑定会话的主动发出记录计数。安排到点不代表已发送，发送也不代表对方读过。",
    color: "#a5b5ff",
    glyph: "M21 3 3 10l8 3 3 8z M11 13 21 3",
  },
  memory: {
    name: "记忆归档",
    unit: "段",
    help: "归档的场景段数，按归档时间统计。不是聊天次数，也不能证明以后一定能想起来。",
    color: "#eab87b",
    glyph: "M5 4h14v16H5z M9 4v16 M12 8h4 M12 12h3",
  },
  together: {
    name: "双向交流",
    unit: "天",
    help: "同一会话内，双方都有消息记录的天数。群消息也可能来自其他成员，不代表关系亲疏。",
    color: "#e29abc",
    glyph: "M4 5h11v9H8l-4 3z M12 17h5l3 3V10h-2",
  },
} as const;
const metrics = Object.keys(series) as Metric[];
let span = 4,
  selected = 3,
  metric: Metric = "explore",
  filter = "all",
  limit = 10;
let data: Trajectory | undefined,
  owner = "",
  controller: AbortController | undefined;
const root = () => document.getElementById("trail-root");
const two = (n: number) => String(n).padStart(2, "0");
const date = (n: number) => {
  const d = new Date(n);
  return two(d.getMonth() + 1) + "/" + two(d.getDate());
};
const clock = (n: number) => {
  const d = new Date(n);
  return two(d.getHours()) + ":" + two(d.getMinutes());
};
const period = (w: Week) => date(w.from) + " – " + date(w.to);
const ico = (path: string) =>
  '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="' +
  path +
  '"/></svg>';
const labels: Record<string, string> = {
  chat: "收到消息",
  defer: "稍后跟进",
  idle: "空闲时醒来",
  thought: "想起一件事",
  commitment: "约定提醒",
  self_activity: "自己的安排",
  other: "日常行动",
  page: "翻开公开摘要",
  browse: "浏览内容",
  inspect: "查看详情",
  watch: "查看视频画面",
  listen: "听音频",
  archive: "记忆归档",
  dialogue: "这天有双向交流",
  sticker: "翻看表情",
  save: "收藏表情",
  memory: "查找记忆",
  memo: "处理备忘",
  plan: "安排时间",
  post: "发送消息",
  act: "选择现场行动",
  recall: "回忆经历",
};
const outputs: Record<string, string> = {
  posted: "有发出记录",
  quiet: "未见发出记录",
  failed: "本次中断",
  superseded: "因新消息让位",
  cancelled: "已取消",
  pending: "还在等待",
  fired: "安排已触发",
  expired: "已过期",
  recorded: "有记录",
};
function group(e: TrailEvent) {
  if (e.kind === "archive") return "memory";
  if (e.kind === "dialogue" || e.kind === "chat" || e.kind === "defer") return "together";
  if (["listen", "browse", "inspect", "watch", "page"].includes(e.kind)) return "explore";
  return "initiative";
}
function has(w: Week, m: Metric) {
  return !!data?.first[m] && w.to >= data.first[m];
}
function delta(i: number, m: Metric) {
  const w = data!.weeks[i],
    p = data!.weeks[i - 1],
    first = data!.first[m];
  if (!has(w, m)) return "尚无这一段的记录";
  if (!p || !first || p.from < first || data!.warnings.length) {
    const days = w.days.filter((d) => d[m] > 0).length;
    if (m === "explore") return "有探索记录 " + days + " 天";
    if (m === "initiative") return "因新消息让位 " + w.changed + " 次";
    if (m === "memory") return "分布在 " + days + " 天";
    return "收到来信 " + w.inboundDays + " 天";
  }
  const x = w.totals[m] - p.totals[m];
  return (
    "较前 7 天" + (x === 0 ? "持平" : (x > 0 ? "多 " : "少 ") + Math.abs(x) + " " + series[m].unit)
  );
}
function daily(w: Week, m: Metric) {
  const peak = Math.max(1, ...w.days.map((d) => d[m]));
  const bars = w.days
    .map((d) => {
      const known = data!.first[m] && d.at + 86400000 > data!.first[m];
      const hint = date(d.at) + " · " + (known ? d[m] + series[m].unit : "尚无记录");
      return (
        '<i title="' +
        hint +
        '" style="height:' +
        (known ? Math.max(2, Math.round((29 * d[m]) / peak)) : 2) +
        "px;opacity:" +
        (d[m] ? 1 : 0.16) +
        '"></i>'
      );
    })
    .join("");
  return '<span class="trail-days" aria-label="逐日分布">' + bars + "</span>";
}
function insight(w: Week, m: Metric) {
  if (!has(w, m)) return ["这段时间还没有可核对的记录", "没有记录的日期留空，不按零次计算。"];
  if (m === "explore")
    return [
      (w.page
        ? "翻开摘要 " +
          w.page +
          (w.related ? "（顺着看了 " + w.related + " 条新内容）" : "") +
          " · "
        : "") +
        "浏览 " +
        w.browse +
        " · 详情 " +
        w.inspect +
        " · 看视频 " +
        w.watch +
        " · 听音频 " +
        w.listen,
      w.returned
        ? "其中 " + w.returned + " 次在不同日期再次查找同一关键词或接触同一内容。"
        : "未发现跨日重访的证据。看过什么和喜欢什么，是两件事。",
    ];
  if (m === "initiative")
    return [
      "主动发出 " + w.totals.initiative + " 次 · " + w.changed + " 个安排因来信让位",
      "其中 " +
        w.withInbound +
        " 次在一小时内、下次主动联系之前出现了新消息。只能确认先后，不能确定是回复。",
    ];
  if (m === "memory")
    return [
      "累计归档 " + w.totals.memory + " 段经历",
      "这里保留日期和数量。要查看具体记忆，请打开对话页的记忆档案。",
    ];
  return [
    "有来信 " + w.inboundDays + " 天 · 有发出记录 " + w.actorDays + " 天",
    "其中 " +
      w.totals.together +
      " 天两边都有消息。另有 " +
      w.changed +
      " 个原安排因为来了新消息而让位。",
  ];
}
function eventTitle(e: TrailEvent) {
  if (e.result === "superseded") return "来了新消息，原安排让位";
  if (e.kind === "archive") return "这天归档了 " + e.count + " 段经历";
  if (e.kind === "chat") return "收到 " + e.received + " 条消息";
  if (e.kind === "commitment" && e.result === "posted") return "到了约定时间，主动联系";
  if (e.via === "byline") return "又翻开了同署名的另一条";
  if (e.via === "section") return "顺着同一分区看了另一条";
  if (e.via === "revisit") return "重新翻开了上次的摘要";
  if (e.previous) return "再次" + labels[e.kind];
  if (e.kind === "idle" && e.result === "posted") return "空闲时主动联系";
  return labels[e.kind] || "一次行动";
}
function steps(e: TrailEvent) {
  const lines: string[] = [];
  const add = (at: number | undefined, title: string, desc = "") =>
    lines.push(
      "<li><time>" +
        (at ? date(at) + " " + clock(at) : "·") +
        "</time><div><b>" +
        escapeHtml(title) +
        "</b>" +
        (desc ? "<p>" + escapeHtml(desc) + "</p>" : "") +
        "</div></li>",
    );
  if (e.fromPage)
    add(
      e.fromPage,
      "之前翻开过一条摘要",
      "后来再次提供了相关选择。这次主动打开了其中一条，不代表已经形成偏好。",
    );
  else if (e.previous)
    add(e.previous, "此前有过同一项探索", "仅按相同搜索词或内容标识连接，不展示原词。");
  if (e.planned)
    add(e.planned, "定下安排", e.due ? "原定 " + date(e.due) + " " + clock(e.due) : "");
  if (e.started)
    add(e.started, e.kind === "chat" ? "新消息进入这一轮" : labels[e.kind] || "行动开始");
  if (e.shown || e.reaction)
    add(
      undefined,
      "当时可见的内容",
      [e.shown ? e.shown + " 个公开标题" : "", e.reaction ? "1 张候选表情" : ""]
        .filter(Boolean)
        .join("、") + "。展示不等于读过或收藏。",
    );
  for (const a of e.actions ?? [])
    add(
      undefined,
      labels[a.name] || "调用其他能力",
      a.blocked ? "请求被阻止，未执行" : "有调用记录，不能单凭调用判断是否成功。",
    );
  const note = e.receipt
    ? "有平台回执标识，不代表已读。"
    : e.result === "superseded"
      ? "原安排因会话里有新消息而停止，未按原计划继续。"
      : e.result === "posted"
        ? "有发出记录，没有据此判断对方是否已读。"
        : e.result === "fired"
          ? "有到点记录，未找到同一安排的发出记录。"
          : e.kind === "archive"
            ? "这里只汇总归档数量，不展示原文。"
            : e.kind === "dialogue"
              ? "只表示同一天里两边均有消息。"
              : group(e) === "explore"
                ? e.kind === "page"
                  ? "从当时可选的标题中主动翻开了一条。只确认取到了公开摘要，不代表读过全文、看过视频或喜欢它。"
                  : "来自空闲探索记录。不包含手动测试和用户交来的媒体。"
                : e.result === "quiet"
                  ? "没有确认发出消息，不代表这一轮什么也没做。"
                  : "";
  add(
    e.kind === "dialogue" ? undefined : e.at,
    (e.result === "recorded" ? eventTitle(e) : outputs[e.result]) +
      (e.posted ? " · " + e.posted + " 条" : ""),
    note,
  );
  if (e.later)
    add(
      e.later,
      "随后，同一会话有了新消息",
      "相隔约 " +
        Math.max(1, Math.round((e.later - e.at) / 60000)) +
        " 分钟。不能仅凭时间判断是否回应了这次联系。",
    );
  if (!e.started && group(e) === "initiative")
    add(undefined, "仅有历史记录", "早期未记录的执行步骤不做推测。");
  return '<ol class="trail-chain">' + lines.join("") + "</ol>";
}
function row(e: TrailEvent) {
  const icon = series[group(e) as Metric];
  const sub = [
    e.started ? Math.max(0, (e.at - e.started) / 1000).toFixed(1) + " 秒" : "",
    e.actions?.length ? e.actions.length + " 项调用" : "",
    e.later ? "随后有来信" : "",
  ]
    .filter(Boolean)
    .join(" · ");
  return `<details class="trail-row" style="--tone:${icon.color}">
 <summary><time>${date(e.at)} <span>${["archive", "dialogue"].includes(e.kind) ? "当天" : clock(e.at)}</span></time>
 <span class="trail-ico">${ico(icon.glyph)}</span><div><b>${escapeHtml(eventTitle(e))}</b>${sub ? "<small>" + sub + "</small>" : ""}</div>
 <span class="trail-result">${outputs[e.result]}</span><span class="trail-arrow" aria-hidden="true">›</span></summary>${steps(e)}</details>`;
}
function exportWeekly() {
  if (!data || state.currentId !== owner) return;
  const list = [
    [
      "开始日期",
      "截至日期",
      ...metrics.map((m) => series[m].name),
      "因来信让位",
      "随后一小时有来信",
      "跨日重访次数",
      "记录覆盖",
    ],
    ...data.weeks.map((w) => [
      new Date(w.from).toLocaleDateString("sv-SE"),
      new Date(w.to).toLocaleDateString("sv-SE"),
      ...metrics.map((m) => (has(w, m) ? w.totals[m] : "")),
      w.changed,
      w.withInbound,
      w.returned,
      metrics.every((m) => has(w, m) && w.from >= data!.first[m]) && !data!.warnings.length
        ? "已有记录"
        : "记录不全",
    ]),
  ];
  const url = URL.createObjectURL(
    new Blob(["\ufeff" + list.map((r) => r.join(",")).join("\r\n")], {
      type: "text/csv;charset=utf-8",
    }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = "EMA-weekly-" + span + ".csv";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
function draw(focus?: string) {
  const el = root();
  if (!el || !data || state.currentId !== owner) return;
  const w = data.weeks[selected],
    s = series[metric];
  const max = Math.max(1, ...data.weeks.map((a) => a.totals[metric]));
  const cards = metrics
    .map((m) => {
      const v = series[m];
      return `<button class="trail-card" data-trail="metric:${m}" style="--tone:${v.color}" aria-pressed="${m === metric}">
   <span class="trail-card-name">${ico(v.glyph)}${v.name}</span>
   <span class="trail-count"><span><strong>${has(w, m) ? w.totals[m] : "—"}</strong> ${v.unit}</span>${daily(w, m)}</span>
   <small>${delta(selected, m)}</small></button>`;
    })
    .join("");
  const bars = data.weeks
    .map((p, i) => {
      const known = has(p, metric),
        v = p.totals[metric];
      const caption = period(p) + " · " + (known ? v + s.unit : "暂无记录");
      return `<button class="trail-bar" data-trail="week:${i}" aria-pressed="${selected === i}" aria-label="${caption}" title="${caption}">
  <span>${known ? v : "—"}</span><i style="height:${known ? Math.max(3, (80 * v) / max) : 0}px"></i>
  <small>${date(p.from)}</small></button>`;
    })
    .join("");
  const inWeek = data.events.filter((e) => w.from <= e.at && e.at <= w.to);
  const events = inWeek.filter((e) => filter === "all" || group(e) === filter);
  const [head, why] = insight(w, metric);
  const controls = [
    ["all", "全部"],
    ["initiative", "主动与安排"],
    ["explore", "探索"],
    ["together", "交流"],
    ["memory", "记忆"],
  ]
    .map(
      ([v, name]) =>
        `<button data-trail="filter:${v}" aria-pressed="${filter === v}">${name}</button>`,
    )
    .join("");
  const label = escapeHtml(document.getElementById("nav-companion-name")?.textContent || "角色");
  const enough = has(w, metric) && data.first[metric] <= w.from;
  el.style.setProperty("--tone", s.color);
  el.innerHTML = `<div class="trail-top"><div><h1>${label}的足迹</h1><p>每段 7 天 · ${period(w)}${selected === span - 1 ? "，截至今天" : ""}</p></div>
 <div class="trail-tools"><div class="trail-chips">${[4, 8, 12].map((n) => '<button data-trail="span:' + n + '" aria-pressed="' + (n === span) + '">' + n + " 周</button>").join("")}</div>
 <button data-trail="reload" title="刷新足迹">刷新</button><button data-trail="export" title="只导出每周统计，不含原文">导出周报</button></div></div>
 ${data.warnings.length ? '<p class="trail-warning" role="status">部分记录暂时读不到。以下为可用记录，不代表完整历史。</p>' : ""}
 <div class="trail-cards">${cards}</div>
 <section class="trail-chart"><div><div class="trail-eyebrow">${s.name} · ${span} 周</div><h2>${head}</h2><p>${why}</p><p class="trail-hint">${s.help}</p></div>
 <div><div class="trail-bars" role="group" aria-label="选择一周查看行动">${bars}</div><p class="trail-key">选一周查看记录 · — 表示暂无数据${enough ? "" : " · 本段仅有部分记录"}</p></div></section>
 <div class="trail-sub"><h2>行动回放 <small>${events.length}</small></h2><div class="trail-chips">${controls}</div></div>
 <div class="trail-list">${events.length ? events.slice(0, limit).map(row).join("") : '<div class="trail-empty">这段时间没有可回放的记录。可以切换分组或选择其他周。</div>'}</div>
 ${events.length > limit ? '<button class="trail-more" data-trail="more">再看 10 条</button>' : ""}
 ${w.omitted ? "<p>每周展示最近 240 条行动，周统计仍包含更早记录。</p>" : ""}
 <details class="trail-help"><summary>这些足迹是怎样记录的？</summary><p>卡片内的七条短柱从左到右对应这一段的七天；记录足够时会显示与前七天的差值。点开一条行动可以看前后经过。新记录只保留行动类型、次数、时间和结果，不记录原话、内心独白、工具参数和身份标识。详细步骤最多保留 90 天或最近 6,000 轮，早期记录不会补写。</p>
 <p>探索与归档按角色统计，交流与主动联系${data.pinned ? "来自绑定会话" : "目前仅参考控制台对话"}。统计只覆盖仍有记录的日期，缺少历史或变更会话会影响比较。双向天数不等于亲密度。</p></details>`;
  if (focus)
    el.querySelector<HTMLElement>('[data-trail="' + focus + '"]')?.focus({ preventScroll: true });
}
export function resetTrajectory() {
  controller?.abort();
  controller = undefined;
  data = undefined;
  owner = "";
  const el = root();
  if (el) el.textContent = "";
}
export async function loadTrajectory() {
  const el = root(),
    id = state.currentId;
  if (!el || !id || state.step !== "trajectory") return;
  const changed = id !== owner;
  if (changed) {
    metric = "explore";
    filter = "all";
    selected = span - 1;
    limit = 10;
  }
  controller?.abort();
  const task = new AbortController();
  controller = task;
  owner = id;
  el.innerHTML = '<p role="status">正在整理足迹…</p>';
  try {
    const res = await fetch(
      apiUrl("persona/trajectory?id=" + encodeURIComponent(id) + "&weeks=" + span),
      { signal: task.signal, cache: "no-store" },
    );
    if (!res.ok) throw new Error();
    const report = (await res.json()) as Trajectory;
    if (task !== controller || id !== state.currentId || state.step !== "trajectory") return;
    data = report;
    draw();
  } catch {
    if (task === controller && !task.signal.aborted && id === state.currentId)
      el.innerHTML =
        '<p role="alert">暂时读不到足迹。</p><button data-trail="reload">重试</button>';
  }
}
export function bindTrajectory() {
  root()?.addEventListener("click", (ev) => {
    const action = (ev.target as Element).closest<HTMLElement>("[data-trail]")?.dataset.trail;
    if (!action) return;
    const [op, val] = action.split(":");
    if (op === "reload") {
      void loadTrajectory();
      return;
    }
    if (op === "export") {
      exportWeekly();
      return;
    }
    if (op === "span") {
      span = Number(val);
      selected = span - 1;
      limit = 10;
      filter = "all";
      void loadTrajectory();
      return;
    }
    if (op === "metric") metric = val as Metric;
    if (op === "filter") filter = val;
    if (op === "week") {
      selected = Number(val);
      filter = "all";
    }
    limit = op === "more" ? limit + 10 : 10;
    draw(action);
  });
}
