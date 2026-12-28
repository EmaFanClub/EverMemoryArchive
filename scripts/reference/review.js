"use strict";

// The readable line number is a hint. Use Git's original line for handbooks,
// or a short content tag for a draft / generated row. Never paste the prose.
function textTag(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
}
function lineHash(page, n, row, diagram, text) {
  const pin = text == null ? "@" + row.sha.slice(0, 10) + (row.at === n ? "" : "." + row.at) : "~" + textTag(text);
  return "#" + page + (diagram ? ":D" : ":L") + n + pin;
}
function lineTarget(key, params, rows, lines) {
  const match = /^[^:]+:[LD]([1-9]\d*)(?:@([a-f0-9]{10})(?:\.([1-9]\d*))?|~([a-z0-9]{1,7}))?$/.exec(key);
  if (!match) return;
  const [, n, rev, at = n, tag] = match;
  const hint = Number(n) - 1;
  const src = params.get("src"), quote = params.get("text"); // Pre-short-link bookmarks.
  const found = i => ({ index: i, rev, at, src });
  if (!tag && !rev && !src) return found(hint < rows.length ? hint : -1);
  let candidate = -1;
  for (const [i, r] of rows.entries()) {
    if (tag) {
      if (lines[i] == null || textTag(lines[i]) !== tag) continue;
    } else if (rev) {
      if (!r.sha.startsWith(rev) || r.at !== Number(at)) continue;
    } else {
      if (quote != null && quote !== lines[i]) continue;
      if (!(src.startsWith("worktree:") && quote != null) && r.sha + ":" + (r.old ?? r.file) + ":" + r.at !== src) continue;
    }
    if (i === hint) return found(i);
    candidate = candidate === -1 ? i : -2;
  }
  return found(candidate < 0 ? -1 : candidate);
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
    const oldCount = Number(/^@@ -\d+(?:,(\d+))? /.exec(header)[1] ?? 1);
    if (content.filter(text => /^[- ]/.test(text)).length < oldCount)
      pre.append(box("subtle", "仅显示改后内容。Git 增删统计包含省略的旧行。", "span"));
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
    el.append(node("strong", c.title), meta, totals(c.totals));
    if (withFiles) {
      for (const f of c.files) {
        const file = box("file-stat");
        const name = f.old ? f.old + " → " + f.file : f.file;
        const label = node("summary", name + (f.untracked ? " · 未跟踪" : ""));
        label.append(delta([f.add, f.del]));
        const details = node("details", "");
        details.append(label);
        details.ontoggle = () => {
          if (!details.open || details.childElementCount > 1) return;
          if (!f.hunks?.length) details.append(box("subtle", "生成器和未收录的源码仅显示增删行数。"));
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
    panel.append(box("subtle", "Reference 统计手册、图和生成器，代码统计其余源码和测试。全仓还包括其他已跟踪文本。符合条件的未跟踪文件按新增行计入所属类别和全仓。"));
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
    const exact = manuals.get(r.file) === id && commits[r.sha]?.at;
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
    for (const el of $$(".linked-line")) el.classList.remove("linked-line");
    $(".line-note")?.remove();
    // A missing page falls back to the overview, never to its same-numbered row.
    if (!key.startsWith(page + ":") || !docs.has(page)) return;
    const article = articles.get(page), figure = key.startsWith(page + ":D") || params.get("diagram") === "1";
    const id = figure ? pages.get(page).diagram?.file : page;
    const lines = docs.get(id)?.lines ?? [];
    const match = lineTarget(key, params, rows[id] ?? [], lines);
    if (!match) return;
    const { index, rev, at } = match;
    const file = figure ? id : pages.get(page).origin?.file;
    const src = rev && file ? rev + ":" + file + ":" + at : match.src;
    if (figure && index >= 0) {
      toggle.ariaPressed = "true";
      annotate(page);
      const panel = article.querySelector(".diagram-history");
      if (panel) panel.open = true;
    }
    const attr = figure ? "data-diagram-line" : "data-ref-line";
    const target = index >= 0 && article.querySelector(`[${attr}="${index+1}"]`);
    if (target) {
      target.classList.add("linked-line");
      if (match.src) history.replaceState(history.state, "", target.querySelector(".permalink").hash);
      return target;
    }
    const note = box("line-note");
    const found = lines[index] !== undefined;
    note.append(node("strong", found ? "Markdown 原文 · 第 " + (index+1) + " 行" : "此行已修改、移除或不再唯一，未定位到其他行。"));
    if (rev) note.append(node("code", rev + " · L" + at));
    if (found) note.append(jump("changes:" + id + ":" + (index+1), "查看原文位置 →"), node("p", lines[index]));
    else if (src && data.published) {
      const [sha, path, n] = src.split(":");
      if (path === file && manuals.has(file) && /^(?:[a-f0-9]{10}|[a-f0-9]{40})$/.test(sha) && /^[1-9]\d*$/.test(n))
        note.append(external(repo + "/blob/" + sha + "/" + file + "#L" + n, "在 GitHub 查看原版"));
    } else if (src && !offline && /^[0-9a-f]{10,40}:/.test(src)) {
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
