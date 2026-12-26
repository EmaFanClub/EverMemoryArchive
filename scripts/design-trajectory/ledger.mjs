// Penguin Design Trajectory's append-only ledger: from[] is an explained edge;
// only a verified git event connects a commit to a decision, not a path match.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const sha = s => typeof s === "string" && /^[a-f0-9]{40}$/.test(s);
const key = s => typeof s === "string" && /^[a-z0-9][a-z0-9-]*$/.test(s);
const text = (s) => typeof s === "string" && s.trim().length > 0;

export function ledger(root, read) {
  const folder = "docs/trajectory/ledger";
  const batches = new Set(), symbols = new Map(), events = new Map();
  let base;
  for (const file of fs.readdirSync(path.join(root, folder)).sort()) {
    if (!file.endsWith(".json")) continue;
    const batch = JSON.parse(read(folder + "/" + file));
    if (!key(batch.id) || batches.has(batch.id)) throw Error("Invalid trajectory batch: " + file);
    batches.add(batch.id);
    base ??= batch.base;
    for (const [id, s] of Object.entries(batch.symbols ?? {})) {
      if (!key(id) || symbols.has(id) || !sha(s.rev) || !sha(s.blob) || !text(s.file) ||
          !/^(?:packages|scripts|docs|e2e)\/(?:[\w.-]+\/)*[\w.-]+$/.test(s.file) ||
          s.file.split("/").includes("..") || !Number.isInteger(s.line) || s.line < 1 ||
          !Number.isInteger(s.end) || s.end < s.line || ![s.marker, s.symbol, s.kind, s.module].every(text))
        throw Error("Invalid trajectory symbol: " + id);
      symbols.set(id, s);
    }
    for (const event of batch.events) {
      const { id, path: topic, clock, at, from, pr } = event;
      if (events.has(id) || !key(id) || !key(topic) || ![event.kind, event.title, event.note].every(text) ||
          !["turn", "reply", "review", "pr", "git"].includes(clock) ||
          !text(at) || !/(Z|[+-]\d\d:\d\d)$/.test(at) || !Number.isFinite(Date.parse(at)) || !Array.isArray(from) ||
          (clock === "git" ? !sha(event.sha) : event.sha !== undefined) ||
          (event.symbols !== undefined && !Array.isArray(event.symbols)) ||
          (pr !== undefined && (!Number.isSafeInteger(pr) || pr < 1)))
        throw Error("Invalid trajectory event: " + id);
      for (const symbol of event.symbols ?? [])
        if (!symbols.has(symbol)) throw Error("Unknown trajectory symbol: " + symbol);
      for (const [prior, reason] of from) {
        if (!events.has(prior) || !text(reason)) throw Error("Invalid trajectory edge: " + prior + " → " + id);
      }
      events.set(id, event);
    }
  }
  if (!sha(base)) throw Error("Missing trajectory baseline");
  return { base, symbols, events: [...events.values()].sort((a, b) => Date.parse(a.at) - Date.parse(b.at)) };
}

// Export only reviewed prose, explicit edges and the coordinates they cite.
// Git source, matching markers and arbitrary extra ledger fields stay local.
export function publicRecords(book) {
  const events = book.events.map(({ id, path, at, clock, kind, title, note, from, sha, pr, symbols }) =>
    ({ id, path, at, clock, kind, title, note, from: from.map(([parent, why]) => [parent, why]), sha, pr, symbols }));
  const symbols = {};
  for (const id of new Set(events.flatMap(e => e.symbols ?? []))) {
    const { file, module, symbol, line, end, rev, kind } = book.symbols.get(id);
    symbols[id] = { file, module, symbol, line, end, rev, kind };
  }
  return { events, symbols };
}

// Resolve the *pinned* tree entry, not a same-named symbol in the current checkout.
// --batch sizes are bytes, including when the source contains multibyte text.
export function verifySymbols(root, symbols) {
  const files = [...new Set([...symbols.values()].map((s) => s.rev + ":" + s.file))];
  if (!files.length) return;
  const data = execFileSync("git", ["--no-optional-locks", "cat-file", "--batch"], {
    cwd: root, input: files.join("\n") + "\n", maxBuffer: 32 * 1024 * 1024,
  });
  const blobs = new Map(), fileLines = new Map();
  let offset = 0;
  for (const file of files) {
    const end = data.indexOf(10, offset);
    const [hash, type, size] = data.toString("utf8", offset, end).split(" ");
    offset = end + 1;
    if (type !== "blob") throw Error("Unknown trajectory source: " + file);
    const lines = data.toString("utf8", offset, offset + Number(size)).replaceAll("\r\n", "\n").split("\n");
    offset += Number(size) + 1;
    blobs.set(file, hash);
    fileLines.set(file, lines);
  }
  for (const s of symbols.values()) {
    const file = s.rev + ":" + s.file;
    const lines = fileLines.get(file);
    if (blobs.get(file) !== s.blob || s.end > lines.length || !lines[s.line - 1]?.includes(s.marker))
      throw Error("Trajectory source drift: " + file + ":" + s.line);
  }
}
