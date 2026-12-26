"use strict";

// A line number alone is only a hint. Committed manual lines have a stable
// Git identity; generated and worktree lines also carry their exact text.
function lineOrigin(r) {
  return r.sha + ":" + (r.old ?? r.file) + ":" + r.at;
}
function lineHash(page, n, row, diagram, quote) {
  const encode = s => encodeURIComponent(s).replaceAll("(", "%28").replaceAll(")", "%29");
  const src = encode(lineOrigin(row)).replaceAll("%3A", ":").replaceAll("%2F", "/");
  return "#" + page + ":L" + n + "?src=" + src + (diagram ? "&diagram=1" : "") +
    (quote == null ? "" : "&text=" + encode(quote));
}
function lineIndex(n, params, rows, lines) {
  const src = params.get("src"), quote = params.get("text");
  if (!src) return n-1;
  const uncommitted = src.startsWith("worktree:") && quote != null;
  const matches = [];
  for (const [i, r] of rows.entries()) {
    if (quote != null && quote !== lines[i]) continue;
    if (!uncommitted && lineOrigin(r) !== src) continue;
    if (i === n-1) return i;
    matches.push(i);
  }
  return matches.length === 1 ? matches[0] : -1;
}

// Kept inside the same offline viewer: no requests to GitHub or the worktree to view a diff.
function reviewTools() {
  const { commits, rows, hunks, recent, base, cycle, shallow } = data.trace;
  const repo = data.repo.split("/blob/")[0];
  const box = (name, text = "", tag = "div") => {
    const el = node(tag, text);
    el.className = name;
    return el;
  };
  const external = (url, text) => {
    const a = node("a", text + " ↗", url);
    a.target = "_blank";
    a.rel = "noopener";
    if (url.startsWith(repo)) a.title = "需要该提交已推送";
    return a;
  };
  const delta = ([plus, minus]) => {
    const el = box("delta", "", "span");
    el.append(box("add", "+" + plus, "b"), " ", box("del", "−" + minus, "b"));
    return el;
  };
  function totals(values) {
    const row = box("totals");
    for (const [key, name] of [["site", "Reference"], ["code", "代码"], ["all", "全仓"]]) {
      const el = node("span", name + " ");
      el.append(delta(values[key]));
      row.append(el);
    }
    return row;
  }
  const decisions = $$(".decision");
  const topics = new Map([["", decisions.length]]);
  for (const d of decisions) topics.set(d.dataset.topic, (topics.get(d.dataset.topic) ?? 0) + 1);
  function filter(topic) {
    for (const d of decisions) d.hidden = !!topic && topic !== d.dataset.topic;
    for (const button of $("#topics").children)
      button.setAttribute("aria-pressed", String(button.dataset.topic === topic));
    for (const a of $("#toc").children) a.hidden = !!document.getElementById(a.hash.slice(1))?.hidden;
    markSection();
  }
  for (const [topic, count] of topics) {
    const button = node("button", (pages.get(topic)?.label ?? (topic || "全部")) + " " + count);
    button.dataset.topic = topic;
    button.onclick = () => filter(topic);
    $("#topics").append(button);
  }

  const picker = $("#trace-picker"), list = $("#rows"), picked = $("#picked");
  const docs = new Map(), manuals = new Map();
  function option(page, key, title, body) {
    docs.set(key, { page, lines: body.split("\n") });
    const item = node("option", title);
    item.value = key;
    picker.append(item);
  }
  for (const p of pages.values()) {
    if (!p.body) continue;
    option(p.id, p.id, p.section + " / " + p.label, p.body);
    if (p.origin && !p.origin.line) manuals.set(p.origin.file, p.id);
    if (p.diagram) {
      manuals.set(p.diagram.file, p.diagram.file);
      option(p.id, p.diagram.file, "图示 / " + p.label, p.diagram.body);
    }
  }
  picker.onchange = () => { location.hash = "changes:" + picker.value; };
  function patch(index, line) {
    const pre = box("patch", "", "pre");
    pre.tabIndex = 0;
    const [header, ...content] = hunks[index].split("\n");
    pre.append(node("span", header));
    let at = Number(/ \+(\d+)/.exec(header)[1]);
    for (const text of content) {
      const el = box(text[0] === "+" ? "added" : text[0] === "-" ? "removed" : "", text, "span");
      if (/^[+ ]/.test(text) && at++ === line) el.classList.add("focus-line");
      pre.append(el);
    }
    return pre;
  }
  function summary(sha, withFiles) {
    const el = box("revision-info");
    const c = commits[sha];
    if (!c) {
      el.textContent = "浅克隆缺少此处的历史，无法确认原始提交或差异。";
      return el;
    }
    const meta = box("evidence");
    if (c.at) {
      meta.append(external(repo + "/commit/" + sha, sha.slice(0, 8)), node("time", c.at.replace("T", " ")));
      if (c.pr) meta.append(external(repo + "/pull/" + c.pr, "PR #" + c.pr));
    }
    for (const event of c.events ?? []) meta.append(jump(event.id, "轨迹 · " + event.title));
    el.append(node("strong", c.title), meta, totals(c.totals));
    if (withFiles) {
      for (const f of c.files) {
        const file = box("file-stat");
        const name = f.old ? f.old + " → " + f.file : f.file;
        const label = node("summary", name + (f.untracked ? " · 未跟踪" : f.evidence ? " · 轨迹源码" : ""));
        label.append(delta([f.add, f.del]));
        const details = node("details", "");
        details.append(label);
        details.ontoggle = () => {
          if (!details.open || details.childElementCount > 1) return;
          if (!f.hunks?.length) details.append(box("subtle", "无文本差异。"));
          else for (const i of f.hunks) details.append(patch(i));
        };
        file.append(details);
        if (manuals.has(f.file)) file.append(jump("changes:" + manuals.get(f.file), "逐行"));
        el.append(file);
      }
    }
    return el;
  }
  function impact() {
    const panel = $("#impact");
    for (const [title, value] of [
      ["本轮 · " + base.slice(0, 8) + " → 工作树", cycle],
      ["未提交 · " + data.revision.slice(0, 8) + " → 工作树", commits.worktree.totals],
    ]) {
      const row = box("impact-row");
      row.append(node("strong", title), value ? totals(value) : "缺少基线");
      panel.append(row);
    }
    panel.append(box("subtle", "按 Git 增删行计。Reference 含手册、图和生成器；代码含测试，不重复计入 Reference。全仓含其他文本。未跟踪只计入这两类及轨迹账本。"));
    if (shallow) panel.append(box("subtle", "当前为浅克隆，历史不完整。"));
    const links = box("evidence");
    links.append(jump("changes:commit:worktree", "工作树差异"), jump("changes:recent", "最近 " + recent.length + " 次 Reference 提交 ↓"));
    panel.append(links);
    for (const hash of ["worktree", ...recent]) {
      const el = box("recent-change");
      el.append(summary(hash, true));
      $("#recent").append(el);
    }
  }
  function showLine(r) {
    const info = box("line-info");
    const refs = box("evidence");
    refs.append(node("span", r.kind),
      external(localFile(r.file) + "#L" + r.line, r.file + ":" + r.line));
    if (r.sha !== "worktree" && r.sha !== "shallow") {
      const original = (r.old ?? r.file) + "#L" + r.at;
      refs.append(external(repo + "/blob/" + r.sha + "/" + original, r.old ? "原版 " + r.old + ":" + r.at : "原版第 " + r.at + " 行"));
    }
    if (commits[r.sha]?.files.length) refs.append(jump("changes:commit:" + r.sha, "相关文件差异"));
    info.append(refs, summary(r.sha, false));
    if (r.hunk != null) info.append(patch(r.hunk, r.at));
    else if (r.sha !== "shallow") info.append(box("subtle", "此处没有可对应的文本区块。"));
    return info;
  }
  // Keep the document and scroll position. The date and the patch resolve
  // through exactly the same input row as the full source view.
  const toggle = $("#blame"), detail = $("#blame-detail");
  const relative = new Intl.RelativeTimeFormat("en");
  function age(row) {
    const entry = commits[row.sha];
    if (!entry?.at) return row.sha === "worktree" ? "未提交" : "历史不足";
    const delta = (Date.parse(entry.at) - Date.now()) / 1000;
    for (const [unit, scale] of [["year",31536000], ["month",2592000], ["day",86400], ["hour",3600], ["minute",60]])
      if (Math.abs(delta) >= scale) return relative.format(Math.trunc(delta / scale), unit);
    return "just now";
  }
  function permalink(id, n, label = "") {
    const doc = docs.get(id), r = rows[id][n-1];
    const exact = manuals.has(r.file) && commits[r.sha]?.at;
    const link = box("permalink", label, "a");
    link.href = lineHash(doc.page, n, r, doc.page !== id, exact ? null : doc.lines[n-1]);
    link.title = "复制第 " + n + " 行的永久链接";
    link.setAttribute("aria-label", link.title);
    if (!label) link.innerHTML = '<svg aria-hidden="true"><use href="#i-link"/></svg>';
    link.onclick = e => {
      if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      copy(link.href, "已复制第 " + n + " 行的链接", "请右键此处，选择复制链接地址");
    };
    return link;
  }
  function locate(page, key, params) {
    $(".linked-line")?.classList.remove("linked-line");
    $(".line-note")?.remove();
    const match = /:L([1-9]\d*)$/.exec(key);
    if (!match) return;
    const article = articles.get(page), figure = params.has("diagram");
    const id = figure ? pages.get(page).diagram?.file : page;
    const src = params.get("src"), quote = params.get("text");
    const lines = docs.get(id)?.lines ?? [];
    const index = lineIndex(Number(match[1]), params, rows[id] ?? [], lines);
    if (figure && index >= 0) {
      toggle.ariaPressed = "true";
      annotate(page);
      const panel = article.querySelector(".diagram-history");
      if (panel) panel.open = true;
    }
    const target = article.querySelector((figure ? "[data-diagram-line=" : "[data-ref-line=") + '"' + (index+1) + '"]');
    if (target) {
      target.classList.add("linked-line");
      return target;
    }
    const note = box("line-note");
    const found = lines[index] !== undefined;
    note.append(node("strong", found ? "Markdown 原文 · 第 " + (index+1) + " 行" : "此行已修改、移除或不再唯一，未定位到其他行。"));
    if (src) note.append(node("code", src));
    if (found) note.append(jump("changes:" + id + ":" + (index+1), "查看原文位置 →"));
    if (found) note.append(node("p", lines[index]));
    else if (quote != null) note.append(node("p", "链接附带的文字（未经 Git 核验）：" + quote));
    else if (src && !offline) {
      fetch("?original=" + encodeURIComponent(src)).then(async res => {
        if (res.ok) note.append(node("p", await res.text()));
      }).catch(() => {});
    }
    article.prepend(note);
    return note;
  }
  function badge(id, n) {
    const r = rows[id][n-1], c = commits[r.sha];
    const button = box("age", age(r), "button");
    const date = c?.at ? new Date(c.at).toLocaleString() + " · " + r.sha.slice(0, 8) + " · " : "";
    button.title = date + (c?.title ?? "历史不足") + "\n" + r.kind + " · " + r.file + ":" + r.line;
    button.setAttribute("aria-haspopup", "dialog");
    button.setAttribute("aria-label", "第 " + n + " 行 · " + button.textContent + " · 查看修改");
    if (r.sha === "worktree") button.classList.add("pending");
    else if (Date.now() - Date.parse(c?.at) < 86400000) button.classList.add("recent");
    button.onclick = () => {
      $("#blame-title").textContent = current.label + " · 第 " + n + " 行 · " + age(r);
      const info = showLine(r);
      info.append(permalink(id,n,"复制行链接"), jump("changes:" + id + ":" + n, "逐行追溯 →"));
      $("#blame-body").replaceChildren(info);
      detail.showModal();
      const hot = detail.querySelector(".focus-line");
      if (hot) hot.parentNode.scrollTop = hot.offsetTop - 72;
    };
    return button;
  }
  function annotate(page) {
    const doc = pages.get(page), article = articles.get(page);
    if (!doc.body) return;
    if (!article.querySelector(".permalink")) for (const el of article.querySelectorAll("[data-ref-line]")) {
      const target = el.tagName === "TR" ? el.lastElementChild : el;
      target.append(permalink(page, +el.dataset.refLine));
    }
    if (toggle.ariaPressed !== "true" || article.classList.contains("blaming")) return;
    article.classList.add("blaming");
    for (const el of article.querySelectorAll("[data-ref-line]")) {
      const b = badge(page, +el.dataset.refLine);
      if (el.tagName === "TR") {
        const cell = box("when", "", el.firstElementChild.tagName);
        cell.dataset.label = "最后修改";
        cell.append(b);
        el.prepend(cell);
      } else if (el.closest("pre")) el.prepend(b);
      else el.append(b);
    }
    if (doc.diagram) {
      const { file, body } = doc.diagram;
      const panel = box("diagram-history", "", "details");
      panel.append(node("summary", "图示 · 逐行 Blame"));
      body.split("\n").forEach((line, i) => {
        const row = box("diagram-line");
        row.dataset.diagramLine = i+1;
        row.append(badge(file, i+1), node("span", line), permalink(file, i+1));
        panel.append(row);
      });
      article.querySelector(".map").before(panel);
    }
  }
  toggle.onclick = () => {
    toggle.ariaPressed = String(toggle.ariaPressed !== "true");
    if (toggle.ariaPressed === "true") annotate(current.id);
    else for (const article of $$("article.blaming")) {
      article.classList.remove("blaming");
      for (const el of article.querySelectorAll(".when, .age, .diagram-history")) el.remove();
    }
    markSection();
  };
  function select(id, line) {
    const doc = docs.get(id);
    picker.value = id;
    $("#trace-read").href = "#" + doc.page;
    list.replaceChildren();
    for (const [i, text] of doc.lines.entries()) {
      const n = i + 1, r = rows[id][i];
      const a = jump("changes:" + id + ":" + n, "");
      a.className = "line";
      const when = node("span", age(r));
      if (commits[r.sha]?.at) when.append(node("small", r.sha.slice(0, 8)));
      a.append(node("span", n), when, node("span", text || " "));
      a.title = r.file + ":" + r.line + " · " + (commits[r.sha]?.title ?? "历史不足");
      const entry = box("trace-row");
      entry.append(a, permalink(id, n));
      list.append(entry);
      if (n === line) {
        a.setAttribute("aria-current", "location");
        list.append(showLine(r));
      }
    }
    list.scrollTop = list.querySelector("[aria-current]")?.offsetTop ?? 0;
    const hot = list.querySelector(".focus-line");
    if (hot) hot.parentNode.scrollTop = hot.offsetTop - 72;
  }
  return (page, key, params) => {
    annotate(page);
    const selected = locate(page, key, params);
    if (selected) return selected;
    if (page === "chronology") filter("");
    if (page !== "changes") return;
    if (!$("#impact").children.length) impact();
    const [, part, number] = key.split(":");
    picked.replaceChildren();
    if (part === "commit" && (number === "worktree" || /^[a-f0-9]{40}$/.test(number))) {
      picked.append(summary(number, true));
      if (!list.children.length) select("overview", 0);
      return picked;
    }
    if (docs.has(part)) {
      select(part, Number(number));
      return document.getElementById("changes:lines");
    }
    if (!list.children.length) select("overview", 0);
  };
}
