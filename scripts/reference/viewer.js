"use strict";
const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];
const data = JSON.parse($("#data").textContent);
const articles = new Map($$("article").map((a) => [a.dataset.page, a]));
const pages = new Map(data.pages.map((p) => [p.id, p]));
const offline = location.protocol === "file:";
const revision = data.revision.slice(0, 8) + (data.dirty ? " + 工作树" : "");
$("#revision code").textContent = revision;
$("#revision").title = data.revision + (data.dirty ? "（含未提交变更）" : "");
const localFile = (file) => data.published ? data.repo + file
  : offline ? "../../../" + file : "?source=" + encodeURIComponent(file);
for (const a of $$("a[data-file]")) a.href = localFile(a.dataset.file);
for (const a of $$("a[data-source]")) {
  const { file, at } = data.sources[a.dataset.source];
  a.href = localFile(file) + "#L" + at;
}

function node(tag, text, href) {
  const el = document.createElement(tag);
  el.textContent = text;
  if (href) el.href = href;
  return el;
}
const jump = (id, label = pages.get(id).label) => node("a", label, "#" + id);
const theme = $("#theme");
function color(dark) {
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  theme.querySelector("use").setAttribute("href", dark ? "#i-sun" : "#i-moon");
}
let dark = matchMedia("(prefers-color-scheme: dark)").matches;
try {
  dark = (localStorage.emaReferenceDark ?? String(dark)) === "true";
} catch {}
color(dark);
theme.onclick = () => {
  dark = !dark;
  color(dark);
  try {
    localStorage.emaReferenceDark = dark;
  } catch {}
};

const tree = $("#tree"),
  toc = $("#toc"),
  trail = $("#trail"),
  pager = $("#pager");
const order = [], paths = new Map();
const roots = data.pages.filter((p) => !p.id.includes("/"));
for (const section of new Set(roots.map((p) => p.section))) {
  const group = roots.filter((p) => p.section === section);
  const tab = jump((group.find((p) => p.landing) ?? group[0]).id, section);
  $("#global").append(tab);
  tree.append(node("h3", section));
  for (const p of group) {
    const items = data.pages.filter((x) => x.id.startsWith(p.id + "/"));
    const row = node("div", "");
    row.className = "entry";
    row.append(jump(p.id));
    tree.append(row);
    order.push(p, ...items);
    paths.set(p.id, { section, tab, title: p.label });
    for (const item of items)
      paths.set(item.id, { section, tab, parent: p, title: p.label + " / " + item.label });
    if (!items.length) continue;
    const list = node("div", ""),
      toggle = node("button", items.length);
    list.className = "branch";
    list.id = "branch-" + p.id;
    list.append(...items.map((x) => jump(x.id)));
    toggle.setAttribute("aria-label", "展开或收起" + p.label);
    toggle.setAttribute("aria-controls", list.id);
    const expand = (on) => {
      list.hidden = !on;
      toggle.setAttribute("aria-expanded", String(on));
    };
    expand(false);
    toggle.onclick = () => expand(list.hidden);
    row.append(toggle);
    tree.append(list);
  }
}
function menu(open) {
  $("#side").classList.toggle("visible", open);
  $("#menu").setAttribute("aria-expanded", String(open));
  $("#shade").hidden = !open;
}
$("#menu").onclick = () => menu($("#shade").hidden);
$("#shade").onclick = () => menu(false);
let current, linked,
  headings = [];
function markSection() {
  const last =
    window.scrollY > 0 && innerHeight + scrollY >= document.documentElement.scrollHeight - 2;
  const visible = headings.filter((h) => !h.hidden);
  // A centered line can belong to the next section, or to a short section
  // just above the bottom of the document. Follow it while it remains visible.
  const row = linked?.getBoundingClientRect();
  const active = row && row.top < innerHeight && row.bottom > $("header").offsetHeight
    ? visible.findLast(h => h.getBoundingClientRect().top <= row.top)
    : last
    ? visible.at(-1)
    : visible.findLast((h) => h.getBoundingClientRect().top < 118) || visible[0];
  for (const [i, a] of [...toc.children].entries()) {
    a.classList.toggle("selected", headings[i] === active);
    if (headings[i] === active) a.setAttribute("aria-current", "location");
    else a.removeAttribute("aria-current");
  }
}
addEventListener("scroll", markSection, { passive: true });
const review = reviewTools();
// Match only exact published bookmarks, never a line or diagram identity.
const movedSections = new Map([
  ["cli:penguin-ema-act", "http:现场行动与回忆"],
  ["interfaces/Act", "interfaces/ActInput"],
  ["interfaces/Act:源码声明", "interfaces/ActInput:源码声明"],
  ["interfaces/Act:相关契约", "interfaces/ActInput:相关契约"],
  ["kernel:collectreply", "actor:任务与回复"],
  ["kernel:publicspeech", "actor:任务与回复"],
]);
for (const [page, currentSlug, ...oldSlugs] of [
  ["kernel", "actoractions-call", "actoractions-invoke", "actoractions-post"],
  ["world", "事件与来信", "world-合流设计", "三种交谈的实际入口", "观察与输入"],
  ["world", "行动与回执", "居住场景"],
  ["world", "qq-来信与主动联系", "qq-来信经过哪里", "她什么时候能主动发-qq"],
  ["perception", "现场与见证", "灯亮了谁能看见"],
  ["perception", "交给注意力的事实", "什么时候算是在和她说话"],
  ["perception", "时效与断线", "断线后还算刚刚发生吗"],
  ["attention", "常规观察与短判断", "同一盏灯为什么有时值得打断她"],
  ["attention", "前台优先级", "来信和背景动静"],
  ["attention", "观察范围与联系权限", "没有主动联系时查什么"],
  ["attention", "调度与恢复", "谁拥有时钟"],
  ["actor", "任务与回复", "一次-task-里能做什么"],
  ["actor", "提交与回执", "谁决定提交什么"],
  ["actor", "中断与恢复", "一轮如何执行", "中断后从哪里继续"],
  ["memory", "在场与入档", "各份记录的职责", "动作-说话与回执"],
  ["memory", "角色的私有表达", "os-到底在哪里被用到", "角色留下的感受"],
  ["memory", "后台整理与回忆索引", "从提交到-d0", "d1-与下一轮可见性"],
  ["memory", "近期对话的选取", "例子-一句-以后不用表情", "短窗之外的原话"],
  ["boot", "现场变化与动作回执", "变化与回执怎么传"],
  ["boot", "进程关系图", "为什么保留-world-子进程"],
  ["boot", "挂载与运行状态", "谁在运行"],
  ["resources", "插件卸载与等待范围", "正常卸载与异步缺口"],
  ["storage", "空间与恢复风险", "先看风险"],
  ["migration", "旧会话与回执", "已退出在线选择", "换交谈对象-还是换-actor"],
  ["migration", "适配器与-sdk", "不能仅靠同名判断的地方"],
  ["migration", "兼容路径的删除条件", "当前仍在运行", "何时才算替换完成"],
  ["maintain", "行链接与变更记录", "从正文追到这次修改"],
  ["maintain", "内容来源", "哪些内容从哪里来"],
  ["maintain", "更新正文与导航", "修改时怎么做"],
  ["maintain", "校验范围", "校验不能证明什么"],
]) {
  for (const slug of oldSlugs) movedSections.set(page + ":" + slug, page + ":" + currentSlug);
}
function route() {
  menu(false);
  let [key, query] = location.hash.slice(1).split("?");
  try {
    key = decodeURIComponent(key).replace(/^life(?=:|$)/, "attention");
    key = movedSections.get(key) ?? key;
  } catch {}
  const p = pages.get(key.split(":")[0]) ?? pages.get("overview");
  const article = articles.get(p.id);
  if (current !== p) {
    if (current) articles.get(current.id).hidden = true;
    current = p;
    article.hidden = false;
    document.title = p.title + " · EMA Reference";
    const { section, tab, parent } = paths.get(p.id);
    trail.replaceChildren(jump(tab.hash.slice(1), section));
    if (parent) trail.append(" / ", jump(parent.id));
    trail.append(" / ", node("span", p.label));
    $("#copy").hidden = $("#trace-link").hidden = $("#blame").hidden = !p.body;
    $("#trace-link").href = "#changes:" + p.id;
    for (const a of $$("#global a")) {
      a.classList.toggle("selected", a === tab);
      if (a === tab) a.setAttribute("aria-current", "location");
      else a.removeAttribute("aria-current");
    }
    const active = $("#tree a[href='#" + p.id + "']");
    $("#tree a[aria-current]")?.removeAttribute("aria-current");
    active.setAttribute("aria-current", "page");
    if (parent && active.parentElement.hidden)
      active.parentElement.previousElementSibling.querySelector("button").click();
    const side = $("#side");
    if (
      active.offsetTop < side.scrollTop + $("#search").offsetHeight ||
      active.offsetTop > side.scrollTop + side.clientHeight - 40
    )
      side.scrollTop = active.offsetTop - side.clientHeight / 2;
    headings = [...article.querySelectorAll("h2")];
    toc.replaceChildren(...headings.map((h) => jump(h.id, h.firstChild.textContent)));
    pager.replaceChildren();
    const ix = order.indexOf(p);
    for (const [sibling, rel] of [[order[ix - 1], "prev"], [order[ix + 1], "next"]]) {
      if (!sibling) continue;
      const link = jump(sibling.id, rel === "prev" ? "← " + sibling.label : sibling.label + " →");
      link.rel = rel;
      pager.append(link);
    }
  }
  const section = review(p.id, key, new URLSearchParams(query)) ?? document.getElementById(key);
  linked = section?.classList.contains("linked-line") ? section : undefined;
  if (section && article.contains(section))
    section.scrollIntoView({ block: (linked || section.matches("tr")) &&
      section.offsetHeight < innerHeight - 2 * $("header").offsetHeight ? "center" : "start" });
  else scrollTo(0, 0);
  markSection();
}
addEventListener("hashchange", route);
if ("scrollRestoration" in history) history.scrollRestoration = "manual";

// Two independent views: logical architecture and manifest relationships.
for (const button of $$(".switch button"))
  button.onclick = () => {
    for (const b of $$(".switch button")) {
      const selected = button === b;
      b.setAttribute("aria-pressed", String(selected));
      document.getElementById(b.getAttribute("aria-controls")).hidden = !selected;
    }
  };
const layers = $("#layers");
for (const role of new Set(data.packages.map((p) => p.role))) {
  const row = node("div", "");
  row.append(node("span", role));
  for (const pkg of data.packages.filter((p) => p.role === role)) {
    const a = jump("packages/" + pkg.dir);
    a.dataset.dir = pkg.dir;
    row.append(a);
  }
  layers.append(row);
}
function inspectMap(area, selector, show) {
  const hint = area.querySelector(".hint"),
    help = hint.textContent;
  for (const a of area.querySelectorAll(selector)) {
    a.onmouseenter = a.onfocus = () => {
      hint.textContent = show(a);
    };
    a.onmouseleave = a.onblur = () => {
      hint.textContent = help;
      for (const el of area.querySelectorAll(selector))
        el.classList.remove("focus", "dep", "used", "contribution", "dim");
    };
  }
}
inspectMap($("#flow"), "a", (a) => a.dataset.hint);
inspectMap($("#relations"), "a", (a) => {
  const packages = data.packages;
  const p = packages.find((x) => x.dir === a.dataset.dir);
  const related = [];
  for (const el of $$("#layers a")) {
    const q = packages.find((x) => x.dir === el.dataset.dir);
    const slots = [
      ...p.contributes.filter((k) => q.receives.includes(k)),
      ...q.contributes.filter((k) => p.receives.includes(k)),
    ];
    const edge = p.deps.includes(q.dir)
      ? "dep"
      : q.deps.includes(p.dir)
        ? "used"
        : slots.length
          ? "contribution"
          : "";
    el.className = q === p ? "focus" : edge || "dim";
    related.push(...slots);
  }
  return (
    p.dir +
    " · 依赖 " +
    p.deps.length +
    " 个包，被 " +
    packages.filter((q) => q.deps.includes(p.dir)).length +
    " 个包依赖" +
    (related.length
      ? " · " +
        [...new Set(related)]
          .map((k) => (p.receives.includes(k) ? "接收 " : "贡献到 ") + k)
          .join("、")
      : "")
  );
});

const find = $("#find"),
  query = $("#query"),
  hits = $("#hits"),
  source = $("#source");
let selected = 0;
function selectHit(i) {
  if (!hits.children.length) return;
  selected = (i + hits.children.length) % hits.children.length;
  hits.querySelector(".selected")?.classList.remove("selected");
  const el = hits.children[selected];
  el.classList.add("selected");
  el.scrollIntoView({ block: "nearest" });
}
const entries = order.flatMap((p) => {
  const article = articles.get(p.id);
  const { section, title: pageTitle } = paths.get(p.id);
  let id = p.id,
    title = pageTitle;
  const items = [];
  for (const el of article.children) {
    if (el.tagName === "H2") {
      id = el.id;
      title = pageTitle + " / " + el.firstChild.textContent;
    }
    if (el.matches(".map")) {
      const text = el.getAttribute("aria-label");
      if (text) items.push({ id, title, text, section, heading: true });
      continue;
    }
    if (el.matches("#impact, #picked, #rows, #recent, .line-choice")) continue;
    const rows = el.matches(".gridtable") ? el.querySelectorAll("tbody tr") : [el];
    for (const r of rows) {
      const text = (
        r.tagName === "TR"
          ? [...r.cells].map((c) => c.textContent).join("  ")
          : r.tagName === "H2"
            ? r.firstChild.textContent
            : r.textContent
      ).trim();
      items.push({
        id: r.id || id,
        title,
        text: r.tagName === "H1" && !text.includes(p.label) ? p.label + " · " + text : text,
        section,
        heading: r.tagName === "H1" || r.tagName === "H2",
      });
    }
  }
  return items;
});
function search() {
  const q = query.value.trim().toLowerCase();
  const words = q.split(/\s+/);
  const results = q
    ? entries
        .flatMap((item) => {
          const hay = item.text.toLowerCase();
          if (!words.every((w) => hay.includes(w))) return [];
          const score =
            (hay === q ? 100 : 0) +
            (item.heading ? 30 : 0) +
            (hay.startsWith(q) ? 20 : 0) +
            (hay.includes(q) ? 40 : 0);
          return [{ ...item, score }];
        })
        .sort((a, b) => b.score - a.score)
        .slice(0, 40)
    : entries.filter((e) => e.heading && !/[:/]/.test(e.id));
  hits.replaceChildren();
  for (const hit of results) {
    const link = jump(hit.id, "");
    const needle = hit.text.toLowerCase().includes(q) ? q : words[0];
    const i = hit.text.toLowerCase().indexOf(needle);
    const start = Math.max(0, i - 35),
      stop = Math.min(hit.text.length, Math.max(100, i + 70));
    const label = node("div", (start ? "…" : "") + hit.text.slice(start, i));
    if (q) label.append(node("mark", hit.text.slice(i, i + needle.length)));
    label.append(hit.text.slice(i + needle.length, stop) + (stop < hit.text.length ? "…" : ""));
    link.append(node("small", hit.section + " / " + hit.title), label);
    hits.append(link);
  }
  if (results.length) selectHit(0);
  else hits.textContent = "没有找到匹配项。可尝试符号名、路径或中文关键词。";
}
function openSearch() {
  menu(false);
  query.value = "";
  find.showModal();
  search();
  query.focus();
}
$("#search").onclick = $("#quick").onclick = openSearch;
query.oninput = search;
query.onkeydown = (e) => {
  if (e.isComposing) return;
  if (["ArrowDown", "ArrowUp"].includes(e.key)) {
    e.preventDefault();
    selectHit(selected + (e.key === "ArrowDown" ? 1 : -1));
  } else if (e.key === "Enter") hits.children[selected]?.click();
};
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") menu(false);
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
    e.preventDefault();
    if (!$("dialog[open]")) openSearch();
  }
});

function preview(index) {
  const s = data.sources[index];
  $("#path").textContent = s.file + ":" + s.at;
  $("#version").textContent = revision;
  $("#version").title = data.revision;
  const open = $("#open");
  open.href = localFile(s.file) + "#L" + s.at;
  open.title = data.published ? "在 GitHub 查看此版本的完整源码"
    : offline ? "在本地仓库中打开文件，内容可能与此快照不同" : "在新标签页查看完整源码";
  $("#github").hidden = !!data.published;
  $("#github").href = data.repo + s.file + "#L" + s.at;
  $("#source .contract")?.remove();
  const related = $("article[data-page^='interfaces/'] a[data-source='" + index + "']")?.closest(
    "article",
  );
  if (related && related.dataset.page !== current.id) {
    const extra = jump(related.dataset.page, "查看契约");
    extra.className = "contract";
    open.before(extra);
  }
  $("#source code").replaceChildren(
    ...s.lines.map((line, i) => {
      const row = node("span", "");
      // Only the build-time highlighter emits markup. Plain source is text.
      const html = s.html?.[i];
      if (typeof html === "string") row.innerHTML = html + "\n";
      else row.textContent = line + "\n";
      row.dataset.line = s.first + i;
      if (s.first + i === s.at) row.className = "target";
      return row;
    }),
  );
  source.showModal();
  $("#source pre").scrollTo(0, 0);
}
for (const d of $$("dialog")) {
  d.querySelector(".close").onclick = () => d.close();
  d.onclick = (e) => {
    if (e.target === d) d.close();
  };
}
document.addEventListener("click", (e) => {
  const a = e.target.closest("a");
  if (!a || e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  if (a.classList.contains("skip")) {
    e.preventDefault();
    $("#content").focus();
  } else if (a.dataset.source !== undefined) {
    e.preventDefault();
    preview(a.dataset.source);
  } else if (a.getAttribute("href")?.startsWith("#")) {
    $("dialog[open]")?.close();
    menu(false);
    if (a.hash === location.hash) {
      e.preventDefault();
      route();
    }
  }
});

let timer;
async function copy(text, message = "已复制", failure = "未能写入剪贴板，请手动复制") {
  const parent = $("dialog[open]") ?? document.body;
  let ok = true;
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const field = node("textarea", text);
    parent.append(field);
    field.select();
    ok = document.execCommand("copy");
    field.remove();
  }
  const toast = $("#toast");
  parent.append(toast);
  toast.textContent = ok ? message : failure;
  clearTimeout(timer);
  timer = setTimeout(() => {
    toast.textContent = "";
  }, 1800);
}
$("#copy").onclick = () => copy(current.body);
$("#share").onclick = () => copy(location.href);
$("#position").onclick = () => copy($("#path").textContent);

// The diagram and search index must be complete before scrolling to an initial line.
route();
