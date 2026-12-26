import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { gitAt, history, originalLine } from "./history.mjs";
import { ledger, snapshots } from "./trajectory.mjs";
import { mdPathToSpaRoute, penguin, renderTypeScript } from "./penguin.mjs";

test("Reference attribution: a rename, an edit, a deletion and a new page in an isolated tiny repository", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ema-reference-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const git = gitAt(root);
  for (const name of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE"]) assert(!process.env[name], name);
  const write = (file, content) => {
    const dest = path.join(root, file);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, content);
  };
  // All Git writes in this test are confined to the new, otherwise empty repository.
  git("init", "-q", "--template=", "--initial-branch=fixture");
  assert.equal(fs.realpathSync(git("rev-parse", "--show-toplevel")), fs.realpathSync(root));
  git("config", "core.hooksPath", "empty-hooks");
  git("config", "core.autocrlf", "false");
  const checkpoint = (message) => {
    git("add", "--", "docs", "packages");
    git("-c", "user.name=Fixture", "-c", "user.email=test@invalid",
      "commit", "--no-gpg-sign", "-qm", message);
    return git("rev-parse", "HEAD");
  };
  const first = "docs/reference/旧名.md", now = "docs/reference/新名.md", extra = "docs/reference/new.md";
  const code = "packages/demo.ts";
  const manual = "# 手册\n说明一\n说明二\n说明三\n说明四\n说明五\n说明六\n说明七\n说明八\n说明九\n说明十\n";
  write(first, manual);
  write(code, "export const title = '最初';\n");
  const base = checkpoint("原始版本");
  fs.renameSync(path.join(root, first), path.join(root, now));
  const edited = manual.replace("说明二", "已提交");
  write(now, edited);
  write(code, "export const title = '当前';\nexport const n = 1;\n");
  const revision = checkpoint("更名，修改说明和代码");
  const events = [{ sha: revision, anchor: "graph/actor/example", title: "改动", pr: 7 }];
  const inputs = new Map([["now", [1, 3, 4].map((i) => [now, i, "手册"])]]);
  const inspect = () => history({ root, git, revision, inputs, base, events });
  assert.equal(originalLine(git, base + ":" + first + ":3"), "说明二");
  assert.equal(originalLine(git, revision + ":" + now + ":3"), "已提交");
  for (const ref of [base + ":" + code + ":1", base + ":docs/reference/../README.md:1", "HEAD:" + now + ":3", base + ":" + first + ":99"])
    assert.equal(originalLine(git, ref), undefined);
  const committed = await inspect();
  assert.deepEqual(committed.commits.worktree.totals.all, [0, 0]);
  assert.deepEqual(committed.cycle, { site: [1, 1], code: [2, 1], all: [3, 2] });
  assert.equal(committed.rows.now[0].sha, base);
  assert.equal(committed.rows.now[0].old, first);
  assert.equal(committed.rows.now[1].sha, revision);
  assert.equal(committed.commits[revision].pr, 7);
  assert.equal(committed.commits[base].pr, undefined);
  assert.match(committed.hunks[committed.rows.now[1].hunk], /-说明二\n\+已提交/);
  write(now, edited.replace("说明三", "工作树").replace("说明十\n", ""));
  write(extra, "# 新增\n未跟踪");
  write("scripts/aux.mjs", "export const n = 1;");
  write(".env", "not-a-source-file");
  inputs.set("extra", [[extra, 2, "手册"]]);
  const inProgress = await inspect();
  assert.equal(inProgress.rows.now[2].sha, "worktree");
  assert.equal(inProgress.rows.extra[0].sha, "worktree");
  assert.match(inProgress.hunks[inProgress.rows.extra[0].hunk], /\+未跟踪$/);
  assert.deepEqual(inProgress.commits.worktree.totals, { site: [3, 2], code: [1, 0], all: [4, 2] });
  assert.deepEqual(inProgress.cycle, { site: [4, 3], code: [3, 1], all: [7, 4] });
  assert.equal(inProgress.commits[revision].events.length, 1);
  assert.doesNotMatch(JSON.stringify(inProgress), /not-a-source-file|test@invalid/);

  const symbol = {
    rev: base, blob: git("rev-parse", base + ":" + code), file: code, kind: "const",
    module: "actor", symbol: "title", marker: "export const title", line: 1, end: 1,
  };
  const event = {
    id: "sample", path: "actor", clock: "review", at: "2025-01-10T00:00:00Z",
    kind: "复核", title: "标题", note: "说明", symbols: ["ref"], from: [],
  };
  const batch = { id: "example", base, symbols: { ref: symbol }, events: [event] };
  const readBook = () => ledger(root, (file) => fs.readFileSync(path.join(root, file), "utf8"));
  const journal = "docs/trajectory/ledger/00001-test.json";
  write(journal, JSON.stringify(batch));
  const book = readBook(), sources = [];
  snapshots(root, book.symbols, sources, new Map(), false);
  assert.equal(book.events[0].anchor, "graph/actor/sample");
  assert.match(sources[0].lines[0], /最初/);
  write("docs/trajectory/ledger/00002-test.json", JSON.stringify({
    id: "implementation",
    symbols: { changed: { ...symbol, rev: revision, blob: git("rev-parse", revision + ":" + code), end: 2 } },
    events: [{ ...event, id: "done", clock: "git", sha: revision, at: "2025-01-10T01:00:00Z",
      from: [["sample", "回到最初的问题"]], symbols: ["changed"] }],
  }));
  const appended = readBook();
  assert.equal(appended.base, base);
  assert.deepEqual(appended.events[0].next, [["done", "回到最初的问题"]]);
  const report = await history({ root, git, revision, inputs, ...appended });
  assert.deepEqual(report.cycle, { site: [4, 3], code: [3, 1], all: [9, 4] });
  assert.equal(report.recent[0], revision);
  assert.equal(report.commits[revision].events[0].id, "graph/actor/done");
  const cited = report.commits[revision].files.find((file) => file.evidence);
  assert.equal(cited.file, code);
  assert.match(report.hunks[cited.hunks[0]], /\+export const title = '当前'/);
  book.symbols.get("ref").blob = "0".repeat(40);
  assert.throws(() => snapshots(root, book.symbols, [], new Map(), false), /source drift/);
  event.from = [["missing", "引用了不存在的节点"]];
  write(journal, JSON.stringify(batch));
  assert.throws(readBook, /trajectory edge/);
});

test("Line permalinks follow original Git lines, never reuse a changed row, and quote unsaved text", () => {
  const viewer = {};
  runInNewContext(fs.readFileSync(new URL("./review.js", import.meta.url), "utf8"), viewer);
  const row = { sha: "1".repeat(40), file: "docs/reference/甲+乙.md", at: 18 };
  const params = hash => new URLSearchParams(new URL(hash, "http://localhost/docs/reference").hash.split("?")[1]);
  const link = viewer.lineHash("overview", 19, row, false);
  const query = params(link);
  assert.equal(query.get("src"), row.sha + ":" + row.file + ":18");
  assert.ok(!query.has("text"));
  const moved = { ...row, old: row.file, file: "docs/reference/新名.md" };
  const changed = { ...row, sha: "2".repeat(40) };
  const rows = Array(19).fill(changed);
  assert.equal(viewer.lineIndex(19, query, [...rows, moved], []), 19);
  assert.equal(viewer.lineIndex(19, query, rows, []), -1);
  const text = "茶 (半杯) & + #? % <script>";
  const pending = viewer.lineHash("attention", 1, { ...row, sha: "worktree" }, true, text);
  assert.doesNotMatch(pending, /[()]/);
  const quoted = params(pending);
  assert.equal(quoted.get("text"), text);
  assert.equal(quoted.get("diagram"), "1");
  assert.equal(viewer.lineIndex(1, quoted, [row, changed], ["其他", text]), 1);
  assert.equal(viewer.lineIndex(1, quoted, [row, changed, row], ["其他", text, text]), -1);
  const generated = params(viewer.lineHash("http", 1, row, false, "route"));
  assert.equal(viewer.lineIndex(1, generated, [row, row], ["type", "route"]), 1);
  assert.equal(viewer.lineIndex(1, generated, [row], ["type"]), -1);
});

test("Penguin Markdown and link indexes: resolvable targets and true type names only", () => {
  const source = "[`Example.run`](../../packages/demo.ts)";
  const pages = new Map([
    ["overview", { id: "overview", section: "手册", title: "首页", body: "# 首页" }],
    ["interfaces", { id: "interfaces", section: "索引", title: "接口", body: "# 接口" }],
    ["interfaces/Example", { id: "interfaces/Example", section: "接口", title: "Example", body: "# Example" }],
    ["kernel", { id: "kernel", section: "索引", title: "源码", body: "# 源码\n\n| " + source + " | [首页](#overview) |" }],
  ]);
  const { bundle, symbolMap, bindLinks, routes } = penguin(pages, "1".repeat(40), (s) => s.toLowerCase().replace(".", "-"));
  bindLinks(new Map([[source, { file: "packages/demo.ts", at: 3 }], ["[首页](#overview)", { id: "overview" }]]),
    (file, at) => "/docs/reference?source=" + file + "#L" + at);
  assert.equal(routes.get(symbolMap.kernel["Example.run"]), "kernel:example-run");
  const portable = bundle.get("/docs/reference-md/kernel/example-run.md");
  assert.ok(portable.includes("[首页](../index.md)"));
  assert.ok(portable.includes("/docs/reference?source=packages/demo.ts#L3"));
  const route = "/reference/interfaces/Example";
  assert.equal(mdPathToSpaRoute("interfaces/index.md"), "/reference/interfaces");
  assert.equal(mdPathToSpaRoute("interfaces/Example.md#items"), route + "#items");
  assert.equal(symbolMap.symbols.Example, route);
  assert.equal(bundle.get("/docs/reference-md/interfaces/Example.md"), "# Example\n");
  assert.equal(JSON.parse(bundle.get("/docs/reference-md/search-index.json"))[0].to, route);
  const render = (text, self = "") => renderTypeScript(text, self, symbolMap, (s) => s);
  assert.equal(render("type A = Example;"), 'type A = <a href="#interfaces/Example">Example</a>;');
  assert.equal(render("type A = 'Example'; // Example"), "type A = 'Example'; // Example");
  assert.equal(render("type A = Example;", "Example"), "type A = Example;");
});
