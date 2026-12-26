// A local Git adapter. Collect each input's blame once, then query *sets* of commits.
// No checkout, index writes, external diff drivers, network calls or author fields.
import fs from "node:fs";
import path from "node:path";
import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);
const flags = ["--no-optional-locks", "-c", "core.quotePath=false"];
const diff = ["--no-color", "--no-ext-diff", "--no-textconv", "--find-renames", "--src-prefix=a/", "--dst-prefix=b/"];
const site = ["docs/reference", "scripts/reference", "scripts/reference.mjs"];
const inSite = (file) => site.some((root) => file === root || file.startsWith(root + "/"));
const code = (file) => /\.(?:[cm]?[jt]sx?|css|html|py|sh|ps1)$/.test(file);
const lines = (text) => text ? text.replace(/\n$/, "").split("\n") : [];
const settings = (root) => ({ cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, windowsHide: true });

export function gitAt(root) {
  return (...args) => execFileSync("git", [...flags, ...args], settings(root)).replace(/\n$/, "");
}

// Only historical handbook rows and drawing templates are addressable.
// Never use a request as a filesystem path or accept arbitrary Git revspecs.
export function originalLine(git, ref) {
  const match = /^([a-f0-9]{40}):(docs\/reference\/[\p{L}\p{N}_-]+\.md|scripts\/reference\/(?:map|process|attention)\.html):([1-9]\d{0,6})$/u.exec(ref);
  if (!match) return;
  const [, rev, file, line] = match;
  try {
    git("merge-base", "--is-ancestor", rev, "HEAD");
    return git("cat-file", "blob", rev + ":" + file).split("\n")[Number(line)-1];
  } catch { /* Shallow history or an obsolete reference. */ }
}

// --numstat -z includes a pair of paths for renames, and "-" for binary files.
function stats(raw, additions = []) {
  const tokens = raw.split("\0");
  const files = [];
  for (let i = 0; i < tokens.length; i++) {
    const row = tokens[i].replace(/^\n/, "");
    if (!row) continue;
    const [add, del, ...parts] = row.split("\t");
    let file = parts.join("\t"), old;
    if (!file) {
      old = tokens[++i];
      file = tokens[++i];
    }
    if (add !== "-") files.push({ file, old, add: Number(add), del: Number(del) });
  }
  files.push(...additions);
  const totals = { site: [0, 0], code: [0, 0], all: [0, 0] };
  for (const { file, add, del } of files) {
    const scope = inSite(file) ? "site" : code(file) ? "code" : null;
    for (const key of scope ? [scope, "all"] : ["all"]) {
      totals[key][0] += add;
      totals[key][1] += del;
    }
  }
  return { totals, files };
}

function untracked(root, git, inputs) {
  const files = [], patches = new Map();
  const list = git("ls-files", "-z", "--others", "--exclude-standard").split("\0");
  for (const file of list) {
    // Do not open arbitrary untracked files (saves, .env, local notes, ...).
    if (!(inSite(file) && (code(file) || file.endsWith(".md"))) && !/^docs\/trajectory\/ledger\/[\w-]+\.json$/.test(file) &&
        !(code(file) && /^(packages|e2e|scripts)\//.test(file))) continue;
    const target = path.join(root, file);
    if (!fs.lstatSync(target).isFile()) continue;
    const text = fs.readFileSync(target, "utf8").replaceAll("\r\n", "\n");
    if (text.includes("\0")) continue;
    const added = lines(text);
    files.push({ file, add: added.length, del: 0, untracked: true });
    if (added.length && (inputs.has(file) || inSite(file)))
      patches.set(file, ["@@ -0,0 +1," + added.length + " @@\n+" + added.join("\n+")]);
  }
  return { files, patches };
}

// Incremental blame describes contiguous ranges. Retain the original file and
// line as well as today's location: a rename or insertion can move either one.
function ranges(raw, boundaries) {
  const map = [];
  let span;
  for (const line of lines(raw)) {
    const header = /^([a-f0-9]{40}) (\d+) (\d+) (\d+)$/.exec(line);
    if (header) span = header;
    if (!line.startsWith("filename ")) continue;
    const [, hash, start, here, count] = span;
    const sha = /^0+$/.test(hash) ? "worktree" : boundaries.has(hash) ? "shallow" : hash;
    for (let i = 0; i < Number(count); i++)
      map[Number(here) + i] = [sha, line.slice(9), Number(start) + i];
  }
  return map;
}

const cache = new Map();
async function blame(root, revision, files, dirty, newFiles, boundaries) {
  const todo = [...files], result = new Map();
  const version = revision + ":" + [...boundaries].join(",");
  async function worker() {
    while (todo.length) {
      const file = todo.shift();
      if (newFiles.has(file)) continue;
      const key = root + ":" + file;
      const previous = cache.get(key);
      if (previous?.version === version && !dirty.has(file)) {
        result.set(file, previous.map);
        continue;
      }
      const { stdout } = await run("git", [...flags, "blame", "--incremental", "--", file], settings(root));
      const map = ranges(stdout, boundaries);
      result.set(file, map);
      if (!dirty.has(file)) cache.set(key, { version, map });
    }
  }
  await Promise.all(Array.from({ length: Math.min(6, files.size) }, worker));
  return result;
}

function patches(raw) {
  const map = new Map();
  for (const patch of raw.replaceAll("\r\n", "\n").split(/^diff --git /m).slice(1)) {
    const file = /^\+\+\+ b\/(.+)$/m.exec(patch)?.[1] ?? /^--- a\/(.+)$/m.exec(patch)?.[1];
    if (file) map.set(file, patch.replace(/\n$/, "").split(/^(?=@@ )/m).slice(1));
  }
  return map;
}

// The two git show results are immutable for these exact commits and paths.
// Clone only the small metadata before attaching worktree and ledger information.
let last;
function commitsAt(git, hashes, paths) {
  const key = JSON.stringify([hashes, paths]);
  if (last?.key === key) return { commits: structuredClone(last.commits), changes: new Map(last.changes) };
  const commits = {}, changes = new Map();
  if (!hashes.length) return { commits, changes };
  const show = (...opts) => git("show", "--no-walk", "--diff-merges=first-parent", ...diff, ...opts,
    ...hashes, "--", ...(opts.includes("-z") ? [] : paths)).split("\x1e").slice(1);
  for (const item of show("--format=%x1e%H %cI %s", "--numstat", "-z")) {
    const [sha, at, ...title] = item.slice(0, item.indexOf("\0")).split(" ");
    commits[sha] = { at, title: title.join(" "), ...stats(item.slice(item.indexOf("\0") + 1)) };
  }
  for (const item of show("--format=%x1e%H", "-U2"))
    changes.set(item.slice(0, 40), patches(item.slice(40)));
  last = { key, commits: structuredClone(commits), changes: new Map(changes) };
  return { commits, changes };
}

export async function history({ root, revision, git, inputs, base, events, symbols = new Map() }) {
  const boundaries = new Set();
  const shallow = path.resolve(root, git("rev-parse", "--git-path", "shallow"));
  if (fs.existsSync(shallow)) for (const h of lines(fs.readFileSync(shallow, "utf8"))) boundaries.add(h);
  const reachable = boundaries.size && new Set(lines(git("rev-list", revision)));
  const unavailable = (sha) => reachable && !reachable.has(sha);
  const files = new Set();
  for (const rows of inputs.values()) for (const [file] of rows) files.add(file);
  const fresh = untracked(root, git, files);
  const dirty = new Set(git("diff", ...diff, "--name-only", "-z", revision, "--").split("\0"));
  const origins = await blame(root, revision, files, dirty, fresh.patches, boundaries);
  const recent = lines(git("log", "-8", "--format=%H", revision, "--", ...site))
    .filter((sha) => !boundaries.has(sha));
  const hashes = new Set(recent), paths = new Set(site), cited = new Map();
  for (const event of events) {
    if (!event.sha || boundaries.has(event.sha) || unavailable(event.sha)) continue;
    hashes.add(event.sha);
    if (!cited.has(event.sha)) cited.set(event.sha, new Set());
    for (const id of event.symbols ?? []) {
      const s = symbols.get(id);
      if (s?.rev !== event.sha || !code(s.file)) continue;
      paths.add(s.file);
      cited.get(event.sha).add(s.file);
    }
  }
  const rows = {};
  for (const [id, list] of inputs) {
    rows[id] = list.map(([file, line, kind]) => {
      const origin = fresh.patches.has(file) ? ["worktree", file, line] : origins.get(file)?.[line];
      if (!origin) throw Error("Missing Reference blame: " + file + ":" + line);
      const [sha, old, at] = origin;
      if (sha !== "worktree" && sha !== "shallow") hashes.add(sha);
      if (!inSite(old)) paths.add(old);
      return { file, line, kind, sha, at, old: old === file ? undefined : old };
    });
  }
  const { commits, changes } = commitsAt(git, [...hashes].sort(), [...paths].sort());
  const compared = (sha) => stats(git("diff", ...diff, "--numstat", "-z", sha, "--"), fresh.files);
  const work = compared(revision);
  const cycle = base === revision ? work : unavailable(base) ? null : compared(base);
  commits.worktree = { title: work.totals.all.some(Boolean) ? "工作树 · 未提交" : "工作树 · 无文本变更", ...work };
  changes.set("worktree", new Map([
    ...patches(git("diff", ...diff, "-U2", revision, "--", ...paths)), ...fresh.patches,
  ]));
  // Embed only Reference diffs, directly cited files and hunks backing a displayed line.
  const hunks = [], indexes = new Map();
  function keep(hunk) {
    if (!indexes.has(hunk)) indexes.set(hunk, hunks.push(hunk) - 1);
    return indexes.get(hunk);
  }
  for (const list of Object.values(rows)) {
    for (const row of list) {
      const hunk = changes.get(row.sha)?.get(row.old ?? row.file)?.find((text) => {
        const [, start, count] = / \+(\d+)(?:,(\d+))? @@/.exec(text);
        return row.at >= +start && row.at < +start + Number(count ?? 1);
      });
      if (hunk) row.hunk = keep(hunk);
      else if (row.sha !== "shallow") throw Error("Missing Reference diff: " + row.file + ":" + row.line);
    }
  }
  for (const [sha, entry] of Object.entries(commits)) {
    entry.files = entry.files.filter(({ file }) => inSite(file) || cited.get(sha)?.has(file));
    for (const file of entry.files) {
      if (!inSite(file.file)) file.evidence = true;
      file.hunks = (changes.get(sha)?.get(file.file) ?? []).map(keep);
    }
  }
  // Hash-to-discussion joins are explicit. Matching paths, titles and dates are not proof.
  for (const event of events) {
    const entry = commits[event.sha];
    if (!entry) continue;
    (entry.events ??= []).push({ id: event.anchor, title: event.title });
    if (event.pr) entry.pr = event.pr;
  }
  return { base, cycle: cycle?.totals, rows, commits, recent, hunks, shallow: Boolean(boundaries.size) };
}
