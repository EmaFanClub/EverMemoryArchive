// Adapted from Penguin Harness (Apache-2.0), packages/docs/references/src/markdown.ts
// and packages/docs/src/lib/reference-links.ts. Keep its Markdown, route and index
// contract. Penguin's highlightSiteCode delegates to this public, React-free engine.
import { highlight } from "@prismshadow/penguin-ui/highlighter";
import { escapeAttribute } from "entities";
import ts from "typescript";
import path from "node:path";

export function mdPathToSpaRoute(mdPath) {
  const hashIdx = mdPath.indexOf("#");
  const filePart = hashIdx >= 0 ? mdPath.slice(0, hashIdx) : mdPath;
  const hashPart = hashIdx >= 0 ? mdPath.slice(hashIdx) : "";
  let clean = filePart;
  if (clean === "index.md") clean = "";
  else if (clean.endsWith("/index.md")) clean = clean.slice(0, -"/index.md".length);
  else if (clean.endsWith(".md")) clean = clean.slice(0, -".md".length);
  return `/reference${clean ? `/${clean}` : ""}${hashPart}`;
}

export function resolveIdentifierRoute(word, map, opts) {
  if (word === opts.currentSymbol) return null;
  if (!opts.isDecorator && word === "type" && !opts.preferKernel) return null;
  if ((opts.isDecorator || opts.preferKernel) && Object.hasOwn(map.kernel, word))
    return map.kernel[word];
  return Object.hasOwn(map.symbols, word) ? map.symbols[word] : null;
}

export function penguin(pages, gitSha, slug) {
  const kinds = { packages: "Package", modules: "Module", interfaces: "Interface", slots: "Slot" };
  const symbolMap = { gitSha, symbols: {}, slots: {}, kernel: {} };
  const search = [], bundle = new Map(), docs = new Map(), routes = new Map();
  const prefix = "/docs/reference-md/";
  for (const { id, title, section, body } of pages.values()) {
    const [group, key] = id.split("/");
    const md = id === "overview" ? "index.md"
      : !key && (kinds[group] || group === "kernel") ? id + "/index.md" : id + ".md";
    bundle.set(prefix + md, body + "\n");
    const to = mdPathToSpaRoute(md);
    docs.set(id, md);
    routes.set(to, id);
    if (key && kinds[group]) {
      const dest = group === "slots" ? symbolMap.slots : symbolMap.symbols;
      dest[title] = to;
      search.push({ t: title, sub: section, kind: kinds[group], to });
    } else if (id === "kernel") {
      for (const [row, name] of body.matchAll(/^\| \[`([^`]+)`\]\(.*$/gm)) {
        // Penguin addresses kernel entries as Markdown files, EMA as table rows.
        const key = slug(name), entry = "kernel/" + key + ".md";
        const route = mdPathToSpaRoute(entry);
        routes.set(route, "kernel:" + key);
        bundle.set(prefix + entry, "# " + name + "\n\n" + row.slice(2, -2).replaceAll(" | ", " · ") + "\n");
        symbolMap.kernel[name] = route;
        symbolMap.symbols[name] ??= route;
        search.push({ t: name, sub: title, kind: "Kernel", to: route });
      }
    } else if (id === "http" || id === "cli") {
      for (const [, name] of body.matchAll(/^\| [^`\n]*`([^`\n]+)`/gm))
        search.push({ t: name, sub: title, kind: id.toUpperCase(), to });
    }
  }
  bundle.set(prefix + "symbol-map.json", JSON.stringify(symbolMap));
  bundle.set(prefix + "search-index.json", JSON.stringify(search));
  // Portable Markdown has file-relative links. Do not leave EMA-only hashes or
  // source paths that the Penguin router would treat as Reference page names.
  function bindLinks(links, source, published = false) {
    for (const [key, body] of bundle) {
      if (!key.endsWith(".md")) continue;
      const dir = path.posix.dirname(key.slice(prefix.length));
      const viewer = published ? path.posix.relative(path.posix.dirname(key), "/docs") + "/" : "/docs/reference";
      bundle.set(key, body.replace(/\[([^[\]\n]+)\]\([^)\n]+\)/g, (raw, label) => {
        const dest = links.get(raw);
        if (!dest) return raw;
        const [page, section] = dest.id?.split(":") ?? [];
        const to = dest.file ? source(dest.file, dest.at)
          : docs.has(page) ? path.posix.relative(dir, docs.get(page)) + (section ? "#" + section : "")
          : viewer + "#" + dest.id;
        return "[" + label + "](" + to + ")";
      }));
    }
  }
  return { symbolMap, bundle, bindLinks, routes };
}

// Penguin Reference decorates Shiki tokens with ref-code-link / data-ref-to.
// In Node, mark AST ranges before highlighting instead of walking a browser DOM.
export async function renderCode(text, language, map, { currentSymbol, baseUrl = "" } = {}) {
  const marks = [], routes = [];
  const source = ts.createSourceFile("code." + language, text, ts.ScriptTarget.Latest, true);
  function visit(node) {
    const parent = node.parent;
    let to;
    if (ts.isIdentifier(node) && (
      ts.isTypeReferenceNode(parent) || ts.isExpressionWithTypeArguments(parent) ||
      ts.isImportSpecifier(parent) || ts.isInterfaceDeclaration(parent) || ts.isTypeAliasDeclaration(parent) ||
      ts.isClassDeclaration(parent) || ts.isFunctionDeclaration(parent) || ts.isDecorator(parent) ||
      (parent.expression === node && (ts.isCallExpression(parent) || ts.isNewExpression(parent)))
    )) {
      to = resolveIdentifierRoute(node.text, map, { currentSymbol, isDecorator: ts.isDecorator(parent) });
    } else if (ts.isStringLiteral(node) && node.text !== currentSymbol) {
      const route = resolveIdentifierRoute(node.text, map, { currentSymbol });
      if (Object.hasOwn(map.slots, node.text)) to = map.slots[node.text];
      else if (language === "json" || route?.startsWith("/reference/packages/")) to = route;
    }
    if (to) {
      const quote = Number(ts.isStringLiteral(node));
      const start = node.getStart() + quote, end = node.end - quote;
      if (text.slice(start, end) !== node.text) return;
      const { line, character } = source.getLineAndCharacterOfPosition(start);
      marks.push({ line, start: character, end: character + node.text.length, className: "ref" + routes.length });
      routes.push(to);
    }
    ts.forEachChild(node, visit);
  }
  if (language !== "md") visit(source);
  const html = await highlight(text, language, { marks });
  const body = html?.match(/<code>(.*)<\/code>/s)?.[1];
  if (!body) throw Error("Missing Penguin highlighter for " + language);
  // Keep EMA's line anchors and blame wrappers. The engine escapes the source
  // text and isolates each mark, including identifiers split across tokens.
  let linked = 0;
  const lines = body.split("\n").map((line) => {
    const inner = line.match(/^<span class="line">(.*)<\/span>$/s)?.[1];
    if (inner === undefined) throw Error("Invalid Penguin code line");
    return inner.replace(/<span class="ref(\d+)">((?:<span [^>]+>[^<]*<\/span>)+)<\/span>/g, (_, n, tokens) => {
      linked++;
      const to = routes[n];
      const key = to.replace(/^\/reference\//, "").replace(/^kernel\//, "kernel:");
      return `<a class="ref-code-link" data-ref-to="${escapeAttribute(to)}" href="${escapeAttribute(baseUrl + "#" + key)}">${tokens}</a>`;
    });
  });
  if (linked !== marks.length || lines.length !== text.split("\n").length)
    throw Error("Penguin highlighting changed code lines or dropped symbol links");
  return lines;
}

// Markdown isn't itself tracked for generated pages. Identify the producing add()
// call, literal or linked declaration; never blame the generated text as a Git file.
export function origins({ pages, links, charts, read, ast, fileLines }) {
  const calls = new Map(), literals = new Map();
  for (const file of ["scripts/reference/catalog.mjs", "scripts/reference/endpoints.mjs"]) {
    const src = ast(file);
    const at = (node) => [file, src.getLineAndCharacterOfPosition(node.getStart()).line + 1, "生成规则"];
    function walk(n) {
      if (ts.isCallExpression(n) && n.expression.text === "add") {
        const key = n.arguments[0];
        calls.set(key.text ?? key.left.text, at(n));
      }
      if (ts.isStringLiteral(n) && n.text.length > 5)
        literals.set(n.text, literals.has(n.text) ? null : at(n));
      ts.forEachChild(n, walk);
    }
    walk(src);
  }
  const inputs = new Map();
  for (const p of pages.values()) {
    if (!p.body) continue;
    const rows = p.body.split("\n");
    if (p.origin && !p.origin.line) {
      // add() trimmed this exact snapshot. A later save cannot move its first line.
      const file = p.origin.file;
      const start = fileLines.get(file).findIndex(line => line.trim()) + 1;
      inputs.set(p.id, rows.map((_, i) => [file, start + i, "手册"]));
      continue;
    }
    const rule = calls.get(p.id.includes("/") ? p.id.split("/")[0] + "/" : p.id);
    if (!rule) throw Error("Missing Reference generator for " + p.id);
    const lines = p.origin && read(p.origin.file).split("\n");
    let at = p.origin?.line, signature = false;
    inputs.set(p.id, rows.map((row) => {
      if (row.startsWith("# ") && p.origin?.line) return [p.origin.file, p.origin.line, "声明"];
      if (row.startsWith("```")) signature = row === "```ts";
      else if (signature) {
        while (at <= lines.length && !lines[at - 1].trim()) ++at;
        if (lines[at - 1]?.trim() !== row.trim()) throw Error("Signature line drift: " + p.id);
        return [p.origin.file, at++, "声明"];
      }
      // An authored description may share a row with links to its subject.
      // Only a unique whole cell or paragraph before trailing links wins.
      if (row.includes("](")) {
        const cells = row.startsWith("| ")
          ? row.slice(2, -2).split(" | ")
          : [row.replace(/(?: (?:· )?\[[^\]]+\]\([^)]+\))+$/, "")];
        const prose = cells.filter((cell) =>
          literals.has(cell) && !cell.includes("](") && !/^[\w$./ -]+$/.test(cell));
        const source = prose.length === 1 && literals.get(prose[0]);
        if (source) return source;
      }
      for (const [md] of row.matchAll(/\[[^\]]+\]\([^)]+\)/g)) {
        const target = links.get(md);
        if (target?.file) return [target.file, target.at ?? 1, "引用位置"];
      }
      for (const [, page] of row.matchAll(/\]\(#([^)]+)\)/g)) {
        const origin = pages.get(page)?.origin;
        if (origin?.line) return [origin.file, origin.line, "引用声明"];
      }
      return literals.get(row) ?? rule;
    }));
  }
  for (const [key, name] of charts) {
    const file = "scripts/reference/" + name;
    const page = pages.get(key.split(":")[0]);
    page.diagram = { file, body: read(file).replace(/\n$/, "") };
    inputs.set(file, page.diagram.body.split("\n").map((_, i) => [file, i + 1, "图示"]));
  }
  return inputs;
}
