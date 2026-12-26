// Penguin Design Trajectory's append-only ledger: from[] is an explained edge;
// only a verified git event connects a commit to a decision, not a path match.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const sha = /^[a-f0-9]{40}$/;
const key = /^[a-z0-9][a-z0-9-]*$/;
const text = (s) => typeof s === "string" && s.trim().length > 0;

export function ledger(root, read) {
  const folder = "docs/trajectory/ledger";
  const batches = new Set(), symbols = new Map(), events = new Map();
  let base;
  for (const file of fs.readdirSync(path.join(root, folder)).sort()) {
    if (!file.endsWith(".json")) continue;
    const batch = JSON.parse(read(folder + "/" + file));
    if (!text(batch.id) || !key.test(batch.id) || batches.has(batch.id)) throw Error("Invalid trajectory batch: " + file);
    batches.add(batch.id);
    base ??= batch.base;
    for (const [id, symbol] of Object.entries(batch.symbols ?? {})) {
      const s = symbol;
      if (symbols.has(id) || !sha.test(s.rev) || !sha.test(s.blob) ||
          !/^(?:packages|scripts|docs|e2e)\/(?:[\w.-]+\/)*[\w.-]+$/.test(s.file) ||
          s.file.split("/").includes("..") || !Number.isInteger(s.line) || s.line < 1 ||
          !Number.isInteger(s.end) || s.end < s.line || ![s.marker, s.symbol, s.kind, s.module].every(text))
        throw Error("Invalid trajectory symbol: " + id);
      symbols.set(id, s);
    }
    for (const event of batch.events) {
      const { id, path: topic, clock, at, from, pr } = event;
      if (events.has(id) || !key.test(id) || !key.test(topic) || ![id, topic, event.kind, event.title, event.note].every(text) ||
          !["turn", "reply", "review", "pr", "git"].includes(clock) ||
          !Number.isFinite(Date.parse(at)) || !Array.isArray(from) ||
          (clock === "git" ? !sha.test(event.sha) : event.sha !== undefined) ||
          (pr !== undefined && (!Number.isSafeInteger(pr) || pr < 1)))
        throw Error("Invalid trajectory event: " + id);
      for (const symbol of event.symbols ?? [])
        if (!symbols.has(symbol)) throw Error("Unknown trajectory symbol: " + symbol);
      for (const [prior, reason] of from) {
        if (!events.has(prior) || !text(reason)) throw Error("Invalid trajectory edge: " + prior + " → " + id);
        events.get(prior).next.push([id, reason]);
      }
      events.set(id, { ...event, anchor: "graph/" + topic + "/" + id, next: [] });
    }
  }
  if (!sha.test(base)) throw Error("Missing trajectory baseline");
  return { base, symbols, events: [...events.values()].sort((a, b) => Date.parse(a.at) - Date.parse(b.at)) };
}

// Resolve the *pinned* tree entry, not a same-named symbol in the current checkout.
// --batch sizes are bytes, including when the source contains multibyte text.
export function snapshots(root, symbols, sources, fileLines, shallow) {
  const files = [...new Set([...symbols.values()].map((s) => s.rev + ":" + s.file))];
  if (!files.length) return;
  const data = execFileSync("git", ["--no-optional-locks", "cat-file", "--batch"], {
    cwd: root, input: files.join("\n") + "\n", maxBuffer: 32 * 1024 * 1024,
  });
  const blobs = new Map();
  let offset = 0;
  for (const file of files) {
    const end = data.indexOf(10, offset);
    const [hash, type, size] = data.toString("utf8", offset, end).split(" ");
    offset = end + 1;
    if (type === "missing" && shallow) continue;
    if (type !== "blob") throw Error("Unknown trajectory source: " + file);
    const lines = data.toString("utf8", offset, offset + Number(size)).replaceAll("\r\n", "\n").split("\n");
    offset += Number(size) + 1;
    blobs.set(file, hash);
    fileLines.set(file, lines);
  }
  for (const s of symbols.values()) {
    const file = s.rev + ":" + s.file;
    const lines = fileLines.get(file);
    if (!lines && shallow) continue;
    if (blobs.get(file) !== s.blob || s.end > lines.length || !lines[s.line - 1]?.includes(s.marker))
      throw Error("Trajectory source drift: " + file + ":" + s.line);
    s.index = sources.push({
      file: s.file, rev: s.rev, blob: s.blob, at: s.line, first: s.line, end: s.end,
      lines: lines.slice(s.line - 1, s.end),
    }) - 1;
  }
}

export function reports({ events, symbols, pages, esc, repository }) {
  const map = new Map(events.map((e) => [e.id, e]));
  const link = (href, label, attrs = "") => `<a href="${esc(href)}"${attrs}>${esc(label)}</a>`;
  const edges = (items, label) => items.map(([id, why]) =>
    `<div class="edge"><span>${label}</span> ${link("#" + map.get(id).anchor, map.get(id).title)} · ${esc(why)}</div>`
  ).join("");
  const cards = events.map((e) => {
    const refs = new Set([e.path]);
    const evidence = (e.symbols ?? []).map((id) => {
      const s = symbols.get(id);
      refs.add(s.module);
      const href = `${repository}/blob/${s.rev}/${s.file}#L${s.line}-L${s.end}`;
      return link(href, `${s.symbol} · ${s.rev.slice(0, 8)}:${s.line}–${s.end}`,
        s.index == null ? ' target="_blank" rel="noopener"' :
          ` class="source" data-source="${s.index}" title="${esc(s.file)}"`);
    });
    for (const name of refs)
      if (pages.get(name)?.body) evidence.push(link("#" + name, "Reference · " + pages.get(name).label));
    if (e.sha) evidence.push(link("#changes:commit:" + e.sha, e.sha.slice(0, 8) + " · 查看变更"));
    if (e.pr) evidence.push(link(repository + "/pull/" + e.pr, "PR #" + e.pr));
    return `<section id="${e.anchor}" class="decision" data-topic="${e.path}">
      <div class="stamp"><time datetime="${esc(e.at)}">${new Date(e.at).toISOString().replace("T", " ").slice(0, 19)} UTC</time> · ${esc(e.clock)} · ${esc(e.kind)}</div>
      <h3>${link("#" + e.anchor, e.title)}</h3><p>${esc(e.note)}</p>
      <div class="evidence">${evidence.join("")}</div>
      ${edges(e.from, "← 起因")}${edges(e.next, "后续 →")}
    </section>`;
  });
  return [
    `<article data-page="changes" hidden>
       <h1>Reference changes</h1>
       <p class="subtle">按行查看来源与差异，或从<a href="#chronology">设计轨迹</a>回看改动的起因。</p>
       <div id="impact"></div>
       <div id="picked"></div>
       <h2 id="changes:lines">逐行追溯</h2>
       <div class="line-choice"><select id="trace-picker" aria-label="选择 Reference 页面"></select>
         <a id="trace-read">阅读本页 →</a></div>
       <div id="rows"></div>
       <h2 id="changes:recent">近期变更</h2>
       <div id="recent"></div>
     </article>`,
    `<article data-page="chronology" hidden>
       <h1>Design Trajectory</h1>
       <p class="subtle">${events.length} 条记录，按时间排列。复核不是提交；源码固定在当时的版本。<a href="#changes">查看 Reference 变更 →</a></p>
       <nav id="topics" aria-label="按主题查看设计轨迹"></nav>
       ${cards.join("\n")}
     </article>`,
  ];
}
