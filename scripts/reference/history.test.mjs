import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { gitAt, history, originalLine } from "./history.mjs";
import { decodeHTML } from "entities";
import { mdPathToSpaRoute, origins, penguin, renderCode } from "./penguin.mjs";

test("Authored line numbers use the guide that was rendered, not a later save", () => {
  const file = "docs/reference/boot.md";
  const ast = f => ts.createSourceFile(f, "", ts.ScriptTarget.Latest, true);
  for (const [raw, start] of [["  # 启动\n\n    一行", 1], ["\r\n \t\r\n  # 启动\r\n\r\n    一行\r\n\r\n", 3]]) {
    const text = raw.replaceAll("\r\n", "\n");
    const pages = new Map([["boot", { id: "boot", origin: { file }, body: text.trim() }]]);
    const fileLines = new Map([[file, text.split("\n")]]);
    const inputs = origins({ pages, links: new Map(), charts: new Map(), ast, fileLines,
      read: () => assert.fail("guide reopened after render") });
    assert.deepEqual(inputs.get("boot"), [0, 1, 2].map(i => [file, start + i, "手册"]));
  }
});

test("Generated descriptions use unique whole cells or prose, not a linked declaration", () => {
  const catalog = "scripts/reference/catalog.mjs", endpoints = "scripts/reference/endpoints.mjs";
  const sources = {
    [catalog]: ['add("packages")', 'add("packages/" + dir)', '"载入房间的聊天记录"', '"登录后订阅频道消息。"', '"重复的说明文字。"', '"WebPlugin"'],
    [endpoints]: ['add("http")', '"查询当前会话的状态"', '"重复的说明文字。"', '"Real World"'],
  };
  const ast = (file) => ts.createSourceFile(file, sources[file].join("\n"), ts.ScriptTarget.Latest, true);
  const pkg = "[web](#packages/web)", route = "[处理器](./routes.ts)";
  const pages = new Map([
    ["packages", { id: "packages", body: [
      "| " + pkg + " | 载入房间的聊天记录 |",
      "| " + pkg + " | 重复的说明文字。 |",
      "| " + pkg + " | 载入房间的聊天记录 | 登录后订阅频道消息。 |",
      "| " + pkg + " | 只载入房间的聊天记录 |",
      "| " + pkg + " | WebPlugin |",
    ].join("\n") }],
    ["packages/web", { id: "packages/web", origin: { file: "package.json", line: 2 },
      body: "# web\n登录后订阅频道消息。 [查看运行路径](#world)" }],
    ["http", { id: "http", body: "查询当前会话的状态 " + route + " · " + pkg + "\n| Real World | /status | " + route + " |" }],
  ]);
  const links = new Map([[route, { file: "routes.ts", at: 7 }]]);
  const inputs = origins({ pages, links, charts: new Map(), ast, read: () => "" });
  const ref = ["package.json", 2, "引用声明"];
  assert.deepEqual(inputs.get("packages"), [[catalog, 3, "生成规则"], ref, ref, ref, ref]);
  assert.deepEqual(inputs.get("packages/web"), [["package.json", 2, "声明"], [catalog, 4, "生成规则"]]);
  assert.deepEqual(inputs.get("http"), [[endpoints, 2, "生成规则"], ["routes.ts", 7, "引用位置"]]);
});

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
  assert.equal(path.relative(fs.realpathSync(git("rev-parse", "--show-toplevel")), fs.realpathSync(root)), "");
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
  const manual = "# 手册\n说明一\n说明二\n说明三\n说明四\n说明五\n说明六\n说明七\n说明八\n说明九\n旧路径 /home/user/local\n";
  write(first, manual);
  write(code, "export const title = '最初';\n");
  const base = checkpoint("原始版本，参见 #11");
  fs.renameSync(path.join(root, first), path.join(root, now));
  const edited = manual.replace("说明二", "已提交");
  write(now, edited);
  write(code, "export const title = '当前';\nexport const n = 1;\n");
  const revision = checkpoint("Merge pull request #7 from fixture/rename");
  const inputs = new Map([["now", [1, 3, 4].map((i) => [now, i, "手册"])]]);
  const inspect = () => history({ root, git, revision, inputs, base });
  assert.equal(originalLine(git, base + ":" + first + ":3"), "说明二");
  assert.equal(originalLine(git, revision + ":" + now + ":3"), "已提交");
  assert.equal(originalLine(git, revision.slice(0, 10) + ":" + now + ":3"), "已提交");
  assert.equal(originalLine(git, revision.slice(0, 9) + ":" + now + ":3"), undefined);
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
  write(extra, "# 新增\n未跟踪");
  const site = await history({ root, git, revision, inputs, base, published: true });
  assert.deepEqual(site.commits.worktree.totals.all, [0, 0]);
  assert.equal(site.rows.now[0].sha, base);
  assert.equal(site.rows.now[0].hunk, undefined);
  assert.match(site.hunks[site.rows.now[1].hunk], /-说明二\n\+已提交/);
  assert.doesNotMatch(JSON.stringify(site), /user\/local|new\.md/);
  write(now, edited.replace("说明三", "工作树").replace("旧路径 /home/user/local\n", ""));
  write("scripts/aux.mjs", "export const n = 1;");
  write(".env", "not-a-source-file");
  inputs.set("extra", [[extra, 2, "手册"]]);
  const inProgress = await inspect();
  assert.equal(inProgress.rows.now[2].sha, "worktree");
  assert.equal(inProgress.rows.extra[0].sha, "worktree");
  assert.match(inProgress.hunks[inProgress.rows.extra[0].hunk], /\+未跟踪$/);
  assert.deepEqual(inProgress.commits.worktree.totals, { site: [3, 2], code: [1, 0], all: [4, 2] });
  assert.deepEqual(inProgress.cycle, { site: [4, 3], code: [3, 1], all: [7, 4] });
  assert.doesNotMatch(JSON.stringify(inProgress), /not-a-source-file|test@invalid/);

  assert.equal(inProgress.recent[0], revision);
  inputs.set("invalid", [[now, 99, "手册"]]);
  await assert.rejects(inspect, /Missing Reference blame: docs\/reference\/新名\.md:99/);
});

const viewer = {};
runInNewContext(fs.readFileSync(new URL("./review.js", import.meta.url), "utf8"), viewer);
const row = { sha: "1".repeat(40), file: "docs/reference/甲+乙.md", at: 18 };
const changed = { ...row, sha: "2".repeat(40) };
function target(hash, rows, lines = []) {
  const [key, query] = hash.slice(1).split("?");
  return viewer.lineTarget(key, new URLSearchParams(query), rows, lines)?.index;
}

test("Handbook links follow Git's original row after insertions and renames", () => {
  const link = viewer.lineHash("overview", 19, row, false);
  assert.equal(link, "#overview:L19@1111111111.18");
  assert.equal(viewer.lineHash("overview", 18, row, false), "#overview:L18@1111111111");
  const moved = { ...row, old: row.file, file: "docs/reference/新名.md" };
  const rows = Array(19).fill(changed);
  assert.equal(target(link, [...rows, moved]), 19);
  assert.equal(target(link, rows), -1);
  assert.equal(target(link, [{ ...row, at: 19 }]), -1);
  assert.equal(target("#overview:L2", rows), 1);
  assert.equal(target("#overview:L20", rows), -1);
  assert.equal(target("#overview:chapter:L1", rows), undefined);
  assert.equal(target("#overview:L0", rows), undefined);
  const src = row.sha + ":" + row.file + ":18";
  const old = "#overview:L19?" + new URLSearchParams({src});
  assert.equal(target(old, [...rows, moved]), 19);
  assert.equal(target(old, rows), -1);
});

test("Draft, diagram and generated links use a short tag, not a copy of the text", () => {
  const text = "茶 (半杯) & + #? % <script>".repeat(40);
  const link = viewer.lineHash("attention", 1, {...row, sha:"worktree"}, true, text);
  assert.match(link, /^#attention:D1~[a-z0-9]{1,7}$/);
  const old = "#attention:L1?" + new URLSearchParams({src:"worktree:" + row.file + ":1", diagram:"1", text});
  for (const hash of [link, old]) {
    assert.equal(target(hash, [row, changed], ["其他", text]), 1);
    assert.equal(target(hash, [row, changed, row], ["其他", text, text]), -1);
    assert.equal(target(hash, [row, changed], [text, text]), 0);
    assert.equal(target(hash, [row], ["已移除"]), -1);
  }
  const generated = viewer.lineHash("interfaces/Example", 1, row, false, "type");
  assert.match(generated, /^#interfaces\/Example:L1~[a-z0-9]{1,7}$/);
  assert.equal(target(generated, [row, row], ["route", "type"]), 1);
  assert.equal(target(generated, [row], ["route"]), -1);
});

test("Penguin Markdown and link indexes: resolvable targets and true type names only", async () => {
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
  const text = "type A = Example;\n\nconst label = 'Example'; // Example </script> & 亮\n";
  const lines = await renderCode(text, "ts", symbolMap);
  assert.deepEqual(lines.map((line) => decodeHTML(line.replace(/<[^>]+>/g, ""))), text.split("\n"));
  assert.match(lines[0], /style="color:#[\da-f]+;--shiki-dark:#[\da-f]+"/i);
  assert.match(lines[0], /class="ref-code-link" data-ref-to="\/reference\/interfaces\/Example" href="#interfaces\/Example"/);
  assert.doesNotMatch(lines[2], /<a |<\/script>/);
  const self = await renderCode(text, "ts", symbolMap, { currentSymbol: "Example" });
  assert.doesNotMatch(self.join(""), /<a /);
  const [full] = await renderCode("type A = Example;", "mts", symbolMap, { baseUrl: "/docs/reference" });
  assert.match(full, /href="\/docs\/reference#interfaces\/Example"/);
});

test("Published Markdown links stay within the mounted Reference directory", () => {
  const prefix = "`late = [8, 9)` ";
  const pages = new Map(["overview", "interfaces/Example"].map(id =>
    [id, { id, title: "Example", body: prefix + "**[变更](#changes)**" }]));
  const { bundle, bindLinks } = penguin(pages, "1".repeat(40), String);
  bindLinks(new Map([["[变更](#changes)", { id: "changes" }]]), null, true);
  assert.equal(bundle.get("/docs/reference-md/index.md"), prefix + "**[变更](../#changes)**\n");
  assert.equal(bundle.get("/docs/reference-md/interfaces/Example.md"), prefix + "**[变更](../../#changes)**\n");
});
