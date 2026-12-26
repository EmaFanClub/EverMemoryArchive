// Adapted from Penguin Harness (Apache-2.0), packages/docs/references/src/markdown.ts
// and packages/docs/src/lib/reference-links.ts. Keep its Markdown, route and index
// contract; EMA has a single-file viewer rather than the Penguin React + Shiki shell.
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
  function bindLinks(links, source) {
    for (const [key, body] of bundle) {
      if (!key.endsWith(".md")) continue;
      const dir = path.posix.dirname(key.slice(prefix.length));
      bundle.set(key, body.replace(/\[([^\]]+)\]\([^)]+\)/g, (raw, label) => {
        const dest = links.get(raw);
        if (!dest) return raw;
        const [page, section] = dest.id?.split(":") ?? [];
        const to = dest.file ? source(dest.file, dest.at)
          : docs.has(page) ? path.posix.relative(dir, docs.get(page)) + (section ? "#" + section : "")
          : "/docs/reference#" + dest.id;
        return "[" + label + "](" + to + ")";
      }));
    }
  }
  return { symbolMap, bundle, bindLinks, routes };
}

// Resolve real TypeScript identifiers, never prose, comments, strings or a self-link.
export function renderTypeScript(text, currentSymbol, map, esc) {
  const source = ts.createSourceFile("signature.ts", text, ts.ScriptTarget.Latest, true);
  let html = "", offset = 0;
  function visit(node) {
    if (ts.isIdentifier(node) && ts.isTypeReferenceNode(node.parent)) {
      const to = resolveIdentifierRoute(node.text, map, { currentSymbol });
      if (to) {
        const route = to.replace(/^\/reference\//, "").replace(/^kernel\//, "kernel:");
        html += esc(text.slice(offset, node.getStart())) + `<a href="#${esc(route)}">${esc(node.text)}</a>`;
        offset = node.end;
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return html + esc(text.slice(offset));
}

// Markdown isn't itself tracked for generated pages. Identify the producing add()
// call, literal or linked declaration; never blame the generated text as a Git file.
export function origins({ pages, links, charts, read, ast }) {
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
      const file = p.origin.file, raw = read(file);
      const start = raw.slice(0, raw.indexOf(p.body)).split("\n").length;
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
