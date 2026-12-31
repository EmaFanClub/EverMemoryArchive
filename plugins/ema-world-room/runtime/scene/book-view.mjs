import { sharedBookKey } from "./shared-model.mjs";
import { bookInput } from "./reading.mjs";

let paperDOM;
function installBookInput(dock, opts) {
  const btn = document.createElement("button");
  btn.id = "readControl";
  btn.title = "一起看小说 · B";
  btn.innerHTML =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 6C9 4 6 4 2 5v14c4-1 7-1 10 1 3-2 6-2 10-1V5c-4-1-7-1-10 1Zm0 0v14"/></svg><span>共读</span><kbd>B</kbd>';
  const focus = () => document.querySelector("#room")?.focus({ preventScroll: true });
  btn.onclick = () => {
    bookInput.value = "toggleBook";
    focus();
  };
  dock.insertBefore(btn, document.querySelector("#talk"));
  const root = document.createElement("section");
  root.id = "leaves";
  root.hidden = true;
  root.setAttribute("aria-label", "一起读小说");
  root.innerHTML =
    '<div class="spread" hidden><article></article><article></article></div>' +
    '<div class="readLine"><span></span><strong></strong></div>' +
    '<nav><button data-act="prevPage" aria-label="上一页" title="上一页 · Page Up">‹</button><div class="folio"><b>共读</b><small></small></div><button data-act="nextPage" aria-label="下一页" title="下一页 · Page Down">›</button><i></i><button data-act="folio:pin" title="给这本书夹一张书签">书签</button><button data-act="fullText">看正文</button></nav>';
  document.querySelector("#dock").prepend(root);
  const select = (q) => root.querySelector(q);
  paperDOM = {
    root,
    btn,
    caption: btn.querySelector("span"),
    prev: select('[data-act="prevPage"]'),
    next: select('[data-act="nextPage"]'),
    expand: select('[data-act="fullText"]'),
    spread: select(".spread"),
    excerpt: select(".readLine"),
    text: select(".readLine strong"),
    no: select(".readLine span"),
    folio: select("small"),
    pages: [...root.querySelectorAll("article")],
  };
  for (let b of root.querySelectorAll("button"))
    b.onclick = () => {
      bookInput.value = b.dataset.act;
      focus();
    };
  window.addEventListener(
    "keydown",
    (e) => {
      if (
        e.isComposing ||
        e.keyCode === 229 ||
        e.repeat ||
        e.altKey ||
        e.ctrlKey ||
        e.metaKey ||
        e.target.closest("textarea,input,[contenteditable]")
      )
        return;
      if (
        document.querySelector("dialog[open]") ||
        !document.querySelector("#conversation").hidden ||
        !document.querySelector("#panel").hidden
      )
        return;
      const k =
        e.code === "KeyB"
          ? "toggleBook"
          : root.hidden && !paperDOM?.shared
            ? null
            : { PageDown: "nextPage", PageUp: "prevPage" }[e.code];
      if (k) {
        e.preventDefault();
        bookInput.value = k;
      }
    },
    opts,
  );
  return () => {
    paperDOM = null;
    root.remove();
    btn.remove();
    document.querySelector("#dock")?.classList.remove("withBook", "largeBook", "onWay");
  };
}
function showBook(s) {
  const ui = paperDOM;
  if (!ui) return;
  const { root, btn, caption, prev, next, expand, spread, excerpt, text, no, folio, pages } = ui;
  const r = s.reading,
    active = !!(r || s.wantBook || s.library?.job || s.places?.after === "read"),
    ready = r && ["read", "turn"].includes(r.phase);
  const dock = root.parentNode;
  if (!dock) return;
  dock.classList.toggle("withBook", !!ready);
  dock.classList.toggle("onWay", active);
  dock.classList.toggle("largeBook", !!(ready && r.wide));
  const out = r?.quit || r?.phase === "leave";
  btn.disabled = !!out;
  btn.title = out ? "正在离开" : active ? "结束共读 · B" : "一起看小说 · B";
  caption.textContent = active ? (out ? "起身中" : ready ? "合书" : "取消") : "共读";
  const joint = sharedBookKey(s);
  ui.shared = !!joint;
  if (joint) {
    caption.textContent = joint.label;
    btn.title = joint.label + " · B ｜ 翻页 Page Up / Page Down";
  }
  root.hidden = !ready;
  if (!ready) return;
  const turning = r.phase === "turn",
    switched = turning && r.fold >= 0.5;
  const spreadNo = switched ? r.next : r.page,
    rows = switched ? r.newLines : r.lines;
  const current = switched ? 0 : r.line;
  prev.disabled = turning || r.page === 0;
  next.disabled = turning || r.page === r.count - 1;
  const stamp = String(r.volume ?? 0) + ":" + spreadNo;
  const pin = s.library?.marks[r.volume ?? 0]?.pin;
  const ribbon = root.querySelector('[data-act="folio:pin"]');
  ribbon.disabled = turning;
  ribbon.setAttribute("aria-pressed", String(pin === spreadNo));
  ribbon.textContent = pin === spreadNo ? "取下书签" : "夹书签";
  if (ui.last !== stamp) {
    ui.last = stamp;
    root.querySelector(".folio b").textContent = r.title || "共读";
    for (let j = 0; j < 2; j++) {
      const doc = pages[j],
        head = document.createElement("h3");
      head.textContent = j ? "书页" : r.title || "共读";
      doc.replaceChildren(head);
      for (const row of rows[j]) {
        const line = document.createElement("div");
        line.textContent = row;
        doc.append(line);
      }
      const n = document.createElement("footer");
      n.textContent = rows[j].length ? String(spreadNo * 2 + j + 1) : "完";
      doc.append(n);
    }
    ui.rows = [...spread.querySelectorAll("article div")];
    folio.textContent =
      2 * spreadNo +
      1 +
      (rows[1].length ? " – " + (2 * spreadNo + 2) : "") +
      "  /  " +
      r.total +
      " 页";
    ui.marker = -1;
  }
  if (ui.marker !== current) {
    ui.marker = current;
    for (let [i, line] of ui.rows.entries()) line.classList.toggle("here", i === current);
    no.textContent = String(spreadNo * 2 + (current < rows[0].length ? 1 : 2)).padStart(2, "0");
    text.textContent = ui.rows[current]?.textContent.trim() || "";
  }
  expand.textContent = r.wide ? "收起正文" : "看正文";
  spread.hidden = !r.wide;
  excerpt.hidden = r.wide;
}

export { installBookInput, paperDOM, showBook };
