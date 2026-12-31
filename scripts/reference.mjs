#!/usr/bin/env node
// Compile tracked descriptions + workspace declarations. Never load the EMA runtime or user data.
import fs from "node:fs";
import path from "node:path";
import { createServer } from "node:http";
import { Script } from "node:vm";
import ts from "typescript";
import { catalog } from "./reference/catalog.mjs";
import { penguin, renderCode, origins } from "./reference/penguin.mjs";
import { gitAt, history, originalLine, privateMaterial } from "./reference/history.mjs";

const root = path.resolve(import.meta.dirname, "..");
const folder = "docs/reference";
const git = gitAt(root);
const [mode, target] = process.argv.slice(2);
const published = mode === "--static";
if (published ? !target : mode && !["--serve", "--check"].includes(mode))
  throw Error("Usage: node scripts/reference.mjs [--check | --serve [port] | --static <empty-directory>]");
const tracked = published && new Set(git("ls-files", "-z").split("\0"));
function read(file) {
  const location = path.join(root, file);
  if (published && (!tracked.has(file) || !fs.lstatSync(location).isFile()))
    throw Error("Published Reference requires a tracked source: " + file);
  return fs.readFileSync(location, "utf8").replaceAll("\r\n", "\n");
}
const template = (name) => read("scripts/reference/" + name);
const repository = "https://github.com/EmaFanClub/EverMemoryArchive";
const esc = (text) =>
  String(text)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const json = (value) => JSON.stringify(value).replaceAll("<", "\\u003c");
const slug = (text) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-|-$/g, "");

// Only roots are authored. A generated detail belongs to the index in its URL.
function navigation(pages) {
  const groups = [
    ["角色与世界", [
      ["overview", "架构总览"], ["world", "世界"], ["perception", "感知"],
      ["attention", "注意力"], ["actor", "角色会话"], ["memory", "记忆"],
    ]],
    ["运行与恢复", [
      ["boot", "宿主与启动"], ["resources", "资源与退出"], ["storage", "存储与恢复"],
    ]],
    ["接口与源码", [
      ["packages", "包"], ["modules", "模块"], ["interfaces", "接口"], ["slots", "贡献槽"],
      ["http", "HTTP"], ["cli", "CLI"], ["kernel", "符号"],
    ]],
    ["维护与变更", [
      ["migration", "迁移边界"], ["maintain", "手册维护"], ["changes", "参考变更"],
    ], "changes"],
  ];
  const remaining = new Map(pages), ordered = [];
  for (const [section, roots, landing = roots[0][0]] of groups) {
    if (!roots.some(([id]) => id === landing)) throw Error("Missing section landing: " + landing);
    for (const [id, label] of roots) {
      const page = remaining.get(id);
      if (!page || id.includes("/")) throw Error("Missing or duplicate Reference root: " + id);
      ordered.push({ ...page, section, label, landing: id === landing });
      remaining.delete(id);
      for (const [key, child] of remaining) {
        if (!key.startsWith(id + "/")) continue;
        if (!/^[^/]+\/[^/]+$/.test(key)) throw Error("Invalid Reference detail: " + key);
        ordered.push({ ...child, section });
        remaining.delete(key);
      }
    }
  }
  if (remaining.size) throw Error("Unlisted or orphan Reference pages: " + [...remaining.keys()].join(", "));
  return ordered;
}

async function reference(previous) {
  const revision = git("rev-parse", "HEAD");
  const dirty = Boolean(published ? git("status", "--porcelain", "-uno")
    : git("status", "--porcelain", "--", "packages", "plugins", "scripts", "docs", "specs", "package.json"));
  if (published && (dirty || git("rev-parse", "--is-shallow-repository") !== "false"))
    throw Error("Static Reference needs a clean checkout with full Git history.");
  const repo = repository + "/blob/" + revision + "/";
  const drafts = new Map(),
    sources = [],
    links = new Map(),
    parsed = new Map(),
    fileLines = new Map();
  function ast(file) {
    if (!parsed.has(file)) {
      parsed.set(file, ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true));
    }
    return parsed.get(file);
  }
  function declaration(file, symbol) {
    const [owner, field] = symbol.split(".");
    const entity = ast(file)
      .statements.flatMap((n) =>
        ts.isVariableStatement(n) ? [...n.declarationList.declarations] : [n],
      )
      .find((n) => n.name?.text === owner);
    const node = field ? entity?.members?.find((n) => n.name?.text === field) : entity;
    if (!node) throw Error(`${file}: missing declaration ${symbol}`);
    return node;
  }
  function source(file, symbol, point) {
    if (!fileLines.has(file)) fileLines.set(file, read(file).split("\n"));
    const lines = fileLines.get(file);
    let at = point || 1;
    if (symbol) {
      const node = declaration(file, symbol);
      at = ast(file).getLineAndCharacterOfPosition(node.name.getStart()).line + 1;
    }
    if (at < 1 || at > lines.length) throw Error("Invalid source line: " + file + ":" + at);
    const id = sources.findIndex((s) => s.file === file && s.at === at);
    if (id !== -1) return id;
    const first = Math.max(1, at - 2);
    return sources.push({ file, at, first, lines: lines.slice(first - 1, at + 12) }) - 1;
  }
  function add(id, section, label, markdown, origin) {
    const body = markdown.trim();
    if (drafts.has(id) || !/^# .+\n/.test(body)) throw Error("Invalid reference page " + id);
    drafts.set(id, { id, section, label, body, title: body.split("\n")[0].slice(2), origin });
  }
  for (const name of fs.readdirSync(path.join(root, folder))) {
    if (!name.endsWith(".md") || (published && !tracked.has(folder + "/" + name))) continue;
    const file = folder + "/" + name, text = read(file);
    fileLines.set(file, text.split("\n"));
    add(name === "README.md" ? "overview" : name.slice(0, -3), "", "", text, { file });
  }
  const guidesBySymbol = new Map();
  for (const guide of drafts.values()) {
    let section = guide.id;
    for (const line of guide.body.split("\n")) {
      if (line.startsWith("## ")) section = guide.id + ":" + slug(line.slice(3));
      for (const [target, name, file] of line.matchAll(/\[`([^`]+)`\]\(\.\.\/\.\.\/([^)]+)\)/g)) {
        if (!guidesBySymbol.has(target))
          guidesBySymbol.set(target, { name, file, topics: new Map() });
        guidesBySymbol.get(target).topics.set(guide.title, section);
      }
    }
  }
  const packages = catalog({ root, read, ast, declaration, add, guidesBySymbol });
  const { symbolMap, bundle, bindLinks, routes } = penguin(drafts, revision, slug);
  // On refresh reuse only the preceding snapshot's fragments. A symbol added
  // elsewhere can turn a formerly plain identifier into a link.
  const symbols = JSON.stringify([symbolMap.symbols, symbolMap.kernel, symbolMap.slots]);
  const snippets = new Map();
  function codeLines(text, lang, currentSymbol = "") {
    const key = lang + "\n" + currentSymbol + "\n" + text;
    const prior = previous?.symbols === symbols && previous.snippets.get(key);
    if (!snippets.has(key))
      snippets.set(key, prior || renderCode(text, lang, symbolMap, { currentSymbol }));
    return snippets.get(key);
  }
  if (drafts.has("changes")) throw Error("Duplicate Reference page: changes");
  drafts.set("changes", { id: "changes", title: "Reference changes", body: "" });
  const pages = new Map(navigation(drafts).map((p) => [p.id, p]));
  const url = (file, at) => repo + file + (at ? "#L" + at : "");
  function link(raw, target) {
    const code = raw.startsWith("`") && raw.endsWith("`");
    const label = code ? "<code>" + esc(raw.slice(1, -1)) + "</code>" : esc(raw);
    let id = target.startsWith("#") ? target.slice(1) : "";
    const guide = /^([\w-]+)\.md(?:#(.+))?$/.exec(target);
    if (guide)
      id = (guide[1] === "README" ? "overview" : guide[1]) + (guide[2] ? ":" + guide[2] : "");
    if (id) {
      if (!pages.has(id.split(":")[0]))
        throw Error("Missing reference page " + target);
      links.set(`[${raw}](${target})`, { id });
      return `<a href="#${esc(id)}">${label}</a>`;
    }
    const [rawPath, location] = target.split("#L");
    const file = path.posix.normalize(path.posix.join(folder, rawPath));
    if (
      !/^(?:packages|plugins|docs|scripts|specs|e2e|rfcs)\/[\w./-]+\.(?:ts|mts|mjs|md|json)$/.test(file) ||
      !fs.existsSync(path.join(root, file))
    )
      throw Error("Broken reference: " + target);
    if (file.endsWith(".md") && location === undefined) {
      if (!fileLines.has(file)) fileLines.set(file, read(file).split("\n"));
      links.set(`[${raw}](${target})`, { file });
      return `<a href="${esc(url(file))}" target="_blank" rel="noopener" data-file="${esc(file)}">${label} ↗</a>`;
    }
    if (location !== undefined && !/^[1-9]\d*$/.test(location))
      throw Error("Invalid source location: " + target);
    const idx = source(file, code && !location ? raw.slice(1, -1) : "", Number(location));
    const { at } = sources[idx];
    links.set(`[${raw}](${target})`, { file, at });
    return `<a class="source" data-source="${idx}" href="${esc(url(file, at))}" title="${esc(file)}:${at}">${label}</a>`;
  }

  // Deliberately small, escaped Markdown vocabulary shared by the handbooks and generated tables.
  function inline(line) {
    let out = "",
      start = 0;
    for (const m of line.matchAll(/\[([^[\]]+)\]\(([^)]+)\)|`([^`]+)`|\*\*([^*]+)\*\*/g)) {
      out += esc(line.slice(start, m.index));
      out += m[1]
        ? link(m[1], m[2])
        : m[3]
          ? "<code>" + esc(m[3]) + "</code>"
          : "<strong>" + inline(m[4]) + "</strong>";
      start = m.index + m[0].length;
    }
    return out + esc(line.slice(start));
  }
  const charts = new Map([
    ["overview:角色如何感知和行动", "map.html"],
    ["boot:进程关系图", "process.html"],
    ["attention:从感知到行动", "attention.html"],
  ]);
  const renderedCharts = new Set();
  function diagram(key, label) {
    const file = charts.get(key);
    if (!file) return "";
    renderedCharts.add(key);
    // Resolve diagram symbols through the same guide's checked Markdown links.
    return template(file).replace(/\{\{([\w.]+)\}\}/g, (_, name) => {
      const refs = [...guidesBySymbol].filter(([, s]) => s.name === name && s.topics.has(label));
      if (refs.length !== 1) throw Error(`${key}: expected one source link for ${name}`);
      return inline(refs[0][0]);
    });
  }
  async function render({ id, body, title, section }) {
    const blocks = body
      .slice(title.length + 2)
      .trim()
      .split(/\n{2,}/);
    const keys = new Set();
    let offset = title.length + 2;
    const html = await Promise.all(
      blocks.map(async (block) => {
        const start = body.indexOf(block, offset);
        offset = start + block.length;
        const n = body.slice(0, start).split("\n").length;
        const lines = block.split("\n");
        if (block.startsWith("## ")) {
          const name = block.slice(3);
          const key = id + ":" + slug(name);
          if (keys.has(key) || lines.length !== 1) throw Error("Invalid section " + key);
          keys.add(key);
          const chart = diagram(key, title);
          return `<h2 data-ref-line="${n}" id="${key}">${esc(name)}<a href="#${key}" aria-label="链接到此节">#</a></h2>${chart}`;
        }
        if (block.startsWith("```")) {
          if (lines.at(-1) !== "```") throw Error("Unclosed fence in " + id);
          const text = lines.slice(1, -1).join("\n");
          const code = lines[0] === "```ts"
            ? await codeLines(text, "ts", title)
            : lines.slice(1, -1).map(esc);
          const annotated = code.map((s, i) => `<span data-ref-line="${n+i+1}">${s}</span>`);
          return "<pre><code>" + annotated.join("\n") + "</code></pre>";
        }
        if (/^(- |\d+\. )/.test(block)) {
          const tag = block.startsWith("-") ? "ul" : "ol";
          return (
            `<${tag}>` +
            lines.map((l, i) => `<li data-ref-line="${n+i}">` + inline(l.replace(/^(?:-|\d+\.) /, "")) + "</li>").join("") +
            `</${tag}>`
          );
        }
        if (!block.startsWith("|")) {
          if (lines.length === 1) return `<p data-ref-line="${n}">${inline(block)}</p>`;
          return "<p>" + lines.map((s, i) => `<span data-ref-line="${n+i}">${inline(s)}</span>`).join("\n") + "</p>";
        }
        const cells = (l) =>
          l
            .split("|")
            .slice(1, -1)
            .map((x) => x.trim());
        const headers = cells(lines[0]);
        const count = headers.length;
        if (lines.length < 3 || !cells(lines[1]).every((c) => /^:?-+:?$/.test(c)))
          throw Error("Invalid table in " + id);
        const row = (l, line, tag = "td") => {
          const cols = cells(l);
          if (cols.length !== count) throw Error("Table column mismatch: " + l);
          const cellsHTML = cols
            .map((x, i) =>
              tag === "td"
                ? `<td data-label="${esc(headers[i])}"><div>${inline(x)}</div></td>`
                : `<th>${inline(x)}</th>`,
            )
            .join("");
          if (tag === "th" || !["http", "cli", "kernel"].includes(id))
            return `<tr data-ref-line="${line}">${cellsHTML}</tr>`;
          const key =
            id +
            ":" +
            slug(
              cols
                .slice(0, id === "http" && !cols[1].startsWith("[") ? 2 : 1)
                .map((c) => c.split("]")[0])
                .join("-")
                .replaceAll("*", "wildcard"),
            );
          if (keys.has(key)) throw Error("Duplicate reference row " + key);
          keys.add(key);
          return `<tr data-ref-line="${line}" id="${key}">${cellsHTML}</tr>`;
        };
        return (
          '<div class="gridtable" tabindex="0"><table><thead>' +
          row(lines[0], n, "th") +
          "</thead><tbody>" +
          lines
            .slice(2)
            .map((l, i) => row(l, n+i+2))
            .join("") +
          "</tbody></table></div>"
        );
      }),
    );
    return `<article data-page="${esc(id)}" data-section="${esc(section)}" hidden><h1 data-ref-line="1">${esc(title)}</h1>${html.join("\n")}</article>`;
  }
  const articles = await Promise.all([...pages.values()].filter((p) => p.body).map(render));
  for (const key of charts.keys())
    if (!renderedCharts.has(key)) throw Error("Missing Reference diagram section: #" + key);
  bindLinks(links, dirty
    ? (file, at) => "/docs/reference?source=" + encodeURIComponent(file) + (at ? "#L" + at : "")
    : url, published);
  const inputs = origins({ pages, links, charts, read, ast, fileLines });
  for (const rows of inputs.values())
    for (const [file] of rows)
      if (!fileLines.has(file)) fileLines.set(file, read(file).split("\n"));
  const trace = await history({ root, revision, git, inputs, published });
  // Only linked excerpts travel in the offline reader. The preview renders a
  // whole source file on demand, from this same checked snapshot.
  const palette = new Map();
  for (const s of sources) {
    const lines = await codeLines(s.lines.join("\n"), path.extname(s.file).slice(1));
    // Thousands of tokens use the same few colour pairs. Share the CSS once.
    s.html = lines.map((line) => line.replace(/<span style="(color:#[\da-f]+;--shiki-dark:#[\da-f]+)">/gi, (_, style) => {
      if (!palette.has(style)) palette.set(style, "t" + palette.size);
      return "<span class=" + palette.get(style) + ">";
    }));
  }
  const colors = [...palette].map(([style, cls]) =>
    `#source .${cls}{${style}} :root[data-theme="dark"] #source .${cls}{color:var(--shiki-dark)}`,
  ).join("\n");
  articles.push(template("changes.html"));
  const data = { packages, sources, pages: [...pages.values()], repo, revision, dirty, trace, published };
  const parts = {
    CSS: template("viewer.css") + "\n" + colors,
    SCRIPT: template("viewer.js") + "\n" + template("review.js"),
    BODY: articles.join("\n"),
    DATA: json(data),
  };
  new Script(parts.SCRIPT, { filename: "viewer.js" });
  const html = template("viewer.html").replace(/\{\{(\w+)\}\}/g, (_, k) => {
    if (!parts[k]) throw Error("Unknown reference template placeholder: " + k);
    return parts[k];
  });
  const anchors = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
  for (const [, key] of html.matchAll(/href="#([^"]+)"/g)) {
    if (!pages.has(key) && !anchors.has(key)) throw Error("Broken reference anchor: #" + key);
  }
  if (published && (revision !== git("rev-parse", "HEAD") || git("status", "--porcelain", "-uno")))
    throw Error("Checkout changed during static Reference build.");
  return {
    html,
    fileLines,
    symbolMap,
    cache: { symbols, snippets },
    bundle,
    routes,
    info: `${pages.size} pages · ${packages.length} packages · ${sources.length} source locations · ${[...inputs.values()].flat().length} traced lines · ${revision.slice(0, 8)}${dirty ? " + worktree" : ""}`,
  };
}

let result = await reference();
console.log("EMA Reference · " + result.info);
if (published) {
  // The entire site can be mounted under any prefix. Do not publish the rest of dist/.
  const dest = path.resolve(target);
  if (fs.existsSync(dest) && (!fs.lstatSync(dest).isDirectory() || fs.readdirSync(dest).length))
    throw Error("Static Reference output must be a new or empty directory.");
  const files = new Map([["index.html", result.html]]);
  for (const [route, body] of result.bundle) {
    if (!route.startsWith("/docs/reference-md/") || route !== path.posix.normalize(route) ||
        route.includes("\\") || !/\.(?:md|json)$/.test(route))
      throw Error("Invalid Reference asset path");
    files.set(route.slice("/docs/".length), body);
  }
  for (const [file, body] of files)
    if (privateMaterial(body)) throw Error("Restricted material in static Reference: " + file);
  for (const [file, body] of files) {
    const out = path.join(dest, file);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, body, { flag: "wx" });
  }
  console.log("Static Reference · " + files.size + " files · " + dest);
} else if (mode === "--serve") {
  const port = target ?? "7368";
  // Only files already linked in the current reference. Never use a request value as a filesystem path.
  let building;
  createServer(async (req, res) => {
    const [route, query] = req.url.split("?");
    const params = new URLSearchParams(query), source = params.get("source");
    const host = req.headers.host?.split(":")[0];
    const alias = result.routes.get(route.replace(/^\/docs\//, "/"));
    if (
      !["127.0.0.1", "localhost"].includes(host) ||
      !["GET", "HEAD"].includes(req.method) ||
      (!["/", "/docs/reference", "/docs/reference/"].includes(route) && !result.bundle.has(route) && !alias) ||
      (source && !result.fileLines.has(source))
    ) {
      res.writeHead(404).end();
      return;
    }
    try {
      if (params.has("original")) {
        const text = originalLine(git, params.get("original"));
        if (text === undefined) return res.writeHead(404).end();
        res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff", "Cross-Origin-Resource-Policy": "same-origin" }).end(text);
        return;
      }
      if (alias && route !== "/docs/reference" && !source) {
        res.writeHead(302, { Location: "/docs/reference#" + encodeURI(alias), "Cache-Control": "no-store" }).end();
        return;
      }
      const asset = result.bundle.get(route);
      let preview;
      if (!source && !asset) {
        building ??= reference(result.cache).finally(() => { building = undefined; });
        // Only the live preview may serve the last coherent snapshot.
        // CLI checks and offline exports must still fail on a broken link.
        try {
          result = await building;
          preview = result.html;
        } catch (error) {
          console.error(error);
          res.setHeader("X-Reference-Status", "stale");
          const alert = '<div class="stale" role="alert">最新修改未通过校验，正在显示上一次通过的版本。修正后刷新。</div>';
          preview = result.html.replace("</header>", alert + "</header>");
        }
      }
      const html = asset ? asset : !source
        ? preview
        : await sourcePage(source, result);
      res
        .writeHead(200, {
          "Content-Type": (asset ? (route.endsWith(".json") ? "application/json" : "text/markdown") : "text/html") + "; charset=utf-8",
          "X-Content-Type-Options": "nosniff",
          "Cache-Control": "no-store",
          "Cross-Origin-Resource-Policy": "same-origin",
        })
        .end(html);
    } catch (error) {
      console.error(error);
      res
        .writeHead(500, { "Content-Type": "text/plain; charset=utf-8" })
        .end("Reference check failed. See terminal.");
    }
  }).listen(Number(port), "127.0.0.1", () =>
    console.log(`http://127.0.0.1:${port}/docs/reference`),
  );
} else if (!mode) {
  const dest = path.join(root, "dist", folder, "index.html");
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, result.html);
  console.log(dest);
}

async function sourcePage(file, { fileLines, symbolMap }) {
  const lines = await renderCode(fileLines.get(file).join("\n"), path.extname(file).slice(1), symbolMap,
    { baseUrl: "/docs/reference" });
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(file)}</title>
    <style>body{--paper:#fff;background:var(--paper);color:#24292e}
    pre{font:14px/1.65 monospace;display:grid;grid-template-columns:minmax(max-content,1fr);overflow-x:auto}
    pre>span{display:block;min-height:1lh;scroll-margin-top:25vh}pre>span:target{background:#478fff35}
    pre>span>a:first-child{position:sticky;left:0;display:inline-block;background:var(--paper);color:GrayText;user-select:none;text-decoration:none}
    .ref-code-link{text-decoration:underline dotted;text-underline-offset:3px}
    @media(prefers-color-scheme:dark){body{--paper:#24292e;color:#e1e4e8}[style*="--shiki-dark:"]{color:var(--shiki-dark)!important}}</style>
    <pre>${lines.map((line, i) =>
      `<span id="L${i + 1}"><a href="#L${i + 1}">${String(i + 1).padStart(5)}   </a>${line}</span>`).join("")}</pre>`;
}
