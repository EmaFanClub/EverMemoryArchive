#!/usr/bin/env node
/**
 * Repository Governance Checker (specs/ARCHITECTURE.md G-5, G-6, G-7, RFC link integrity).
 *
 * Checks:
 *   1. Package Boundary Isolation (G-5):
 *      - The EMA portal and its private packages must never depend on or import plugins.
 *      - No new platform World directories under `packages/<core>/src/worlds/` beyond grandfathered legacy dirs.
 *   2. Single-File Complexity Ratchet (G-6):
 *      - New/non-grandfathered production code files must stay <= `defaultMaxLines` (1000).
 *      - Grandfathered files in `specs/loc-ratchet.json` must not exceed their recorded ceiling.
 *      - Optional `--tighten-ratchet` shrinks ceilings downward when files get smaller (never increases).
 *   3. Zero-PII & Secret Red-Line (G-7):
 *      - Scans tracked text files for real API keys, private keys, platform cookies, and
 *        hardcoded non-placeholder local developer home paths.
 *      - Also checks optional local untracked `.ema-privacy-denylist.local` (or `EMA_PRIVACY_DENYLIST_FILE`).
 *   4. Spec / RFC Citation Link Integrity:
 *      - Verifies every relative markdown link in `specs/ARCHITECTURE.md` resolves to an existing file.
 *
 * Usage:
 *   node scripts/check-governance.mjs [--tighten-ratchet]
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const RATCHET_PATH = path.join(REPO_ROOT, "specs/loc-ratchet.json");
const ARCH_DOC_PATH = path.join(REPO_ROOT, "specs/ARCHITECTURE.md");

const CODE_EXTS = new Set([
  ".ts",
  ".tsx",
  ".mts",
  ".cts",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".css",
  ".html",
]);
const SKIP_SCAN_EXTS = new Set([
  ".wasm",
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".ico",
  ".woff",
  ".woff2",
  ".ttf",
  ".tgz",
  ".lock",
  ".sqlite",
  ".db",
]);

const ALLOWED_HOME_PLACEHOLDERS = new Set([
  "rei",
  "user",
  "username",
  "alice",
  "bob",
  "runner",
  "dev",
  "example",
  "test",
  "sandbox",
  "app",
  "node",
  "penguin",
  "ema",
  "ubuntu",
  "administrator",
  "you",
  "yourname",
  "me",
  "owner",
  "agent",
  "sakana",
  "aoi",
  "...",
]);

const SECRET_PATTERNS = [
  { name: "OpenAI/Anthropic-style sk token", re: /\bsk-(?:proj-|ant-)?[A-Za-z0-9_-]{24,}\b/g },
  { name: "GitHub classic PAT", re: /\bgh[pousr]_[A-Za-z0-9]{30,}\b/g },
  { name: "GitHub fine-grained PAT", re: /\bgithub_pat_[A-Za-z0-9_]{30,}\b/g },
  { name: "Google API key", re: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { name: "AWS Access Key ID", re: /\bAKIA[0-9A-Z]{16}\b/g },
  {
    name: "PEM/PGP private key block",
    re: /-----BEGIN (?:RSA |EC |OPENSSH |DSA |ENCRYPTED |PGP )?PRIVATE KEY(?: BLOCK)?-----/g,
  },
  { name: "Bilibili SESSDATA cookie value", re: /\bSESSDATA=[0-9a-fA-F%,*]{24,}/g },
];

const HOME_PATH_RE = /(?:\/home\/|\/Users\/|[A-Za-z]:[/\\]{1,2}Users[/\\]{1,2})([A-Za-z0-9._-]+)/g;

function listTrackedFiles() {
  const out = execFileSync(
    "git",
    ["ls-files", "--cached", "--others", "--exclude-standard", "-z"],
    {
      cwd: REPO_ROOT,
      encoding: "utf8",
    },
  );
  return Array.from(
    new Set(
      out
        .split("\0")
        .filter(Boolean)
        .filter((rel) => fs.existsSync(path.join(REPO_ROOT, rel))),
    ),
  ).sort();
}

function countLines(absPath) {
  const content = fs.readFileSync(absPath, "utf8");
  if (content.length === 0) return 0;
  let count = 0;
  for (let i = 0; i < content.length; i++) {
    if (content.charCodeAt(i) === 10) count++;
  }
  if (content.charCodeAt(content.length - 1) !== 10) count++;
  return count;
}

function isTestFile(rel) {
  return (
    rel.startsWith("tests/") ||
    rel.startsWith("e2e/") ||
    rel.includes("/tests/") ||
    /\.spec\.[^/]+$/.test(rel) ||
    /\.test\.[^/]+$/.test(rel)
  );
}

const JS_TS_EXTS = new Set([".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"]);

const FORBIDDEN_CORE_MODULES_IN_WORLD_PLUGINS = [
  /^index\.(?:d\.ts|ts|js)$/,
  /^cli(?:\/|\.(?:d\.ts|ts|js)$)/,
  /^training\//,
  /^dreaming\//,
  /^compaction\//,
  /^testing\//,
  /^prompts\//,
  /^penguin\/llm-client\./,
  /^persona\//,
  /^(?:actor\/)?cognition\/(?:llm-client|persona-mutator)\./,
];

function unwrapTsExpression(expr) {
  let cur = expr;
  while (
    ts.isParenthesizedExpression(cur) ||
    ts.isAsExpression(cur) ||
    ts.isTypeAssertionExpression(cur) ||
    ts.isSatisfiesExpression(cur) ||
    ts.isNonNullExpression(cur)
  ) {
    cur = cur.expression;
  }
  return cur;
}

function resolveStaticStringExpr(expr, constStrings) {
  const unwrapped = unwrapTsExpression(expr);
  if (ts.isStringLiteral(unwrapped) || ts.isNoSubstitutionTemplateLiteral(unwrapped)) {
    return unwrapped.text;
  }
  if (ts.isIdentifier(unwrapped) && constStrings.has(unwrapped.text)) {
    return constStrings.get(unwrapped.text);
  }
  return null;
}

/**
 * Extracts all static, type, and dynamic module references from a TS/JS file
 * using the TypeScript Compiler API AST (never regexes on source syntax).
 */
export function extractModuleReferencesFromSource(fileName, sourceText, errors) {
  const sf = ts.createSourceFile(fileName, sourceText, ts.ScriptTarget.Latest, true);
  if (errors && fileName.startsWith("packages/ema/src/")) {
    for (const s of sf.statements) {
      if ((ts.isImportDeclaration(s) && s.importClause) || ts.isExportDeclaration(s) ||
          ts.isTypeAliasDeclaration(s) || ts.isInterfaceDeclaration(s)) continue;
      if (ts.isVariableStatement(s) && (s.declarationList.flags & ts.NodeFlags.Const) &&
          s.declarationList.declarations.every(d => ts.isIdentifier(d.name) && d.initializer && ts.isIdentifier(d.initializer))) continue;
      errors.push(`[G-5] ${fileName}:${sf.getLineAndCharacterOfPosition(s.getStart(sf)).line + 1} implements behavior in the EMA portal; move it to a private package.`);
    }
  }
  const constStrings = new Map();

  // First pass: collect top-level & block-local `const name = "literal"` bindings
  const collectConsts = (node) => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.initializer &&
      node.parent &&
      ts.isVariableDeclarationList(node.parent) &&
      (node.parent.flags & ts.NodeFlags.Const) !== 0
    ) {
      const unwrapped = unwrapTsExpression(node.initializer);
      if (ts.isStringLiteral(unwrapped) || ts.isNoSubstitutionTemplateLiteral(unwrapped)) {
        // Only record unambiguous bindings (if shadowed later, delete to stay conservative)
        if (constStrings.has(node.name.text)) {
          constStrings.set(node.name.text, null);
        } else {
          constStrings.set(node.name.text, unwrapped.text);
        }
      }
    }
    ts.forEachChild(node, collectConsts);
  };
  collectConsts(sf);
  for (const [k, v] of constStrings.entries()) {
    if (v === null) constStrings.delete(k);
  }

  const createRequireFns = new Set(["createRequire"]);
  const collectCreateRequireAliases = (node) => {
    if (
      ts.isImportDeclaration(node) &&
      ts.isStringLiteral(node.moduleSpecifier) &&
      (node.moduleSpecifier.text === "node:module" || node.moduleSpecifier.text === "module") &&
      node.importClause?.namedBindings &&
      ts.isNamedImports(node.importClause.namedBindings)
    ) {
      for (const spec of node.importClause.namedBindings.elements) {
        const importedName = spec.propertyName ? spec.propertyName.text : spec.name.text;
        if (importedName === "createRequire") {
          createRequireFns.add(spec.name.text);
        }
      }
    } else if (ts.isVariableDeclaration(node) && node.initializer) {
      const init = unwrapTsExpression(node.initializer);
      if (ts.isIdentifier(node.name)) {
        if (
          (ts.isIdentifier(init) && createRequireFns.has(init.text)) ||
          (ts.isPropertyAccessExpression(init) && init.name.text === "createRequire") ||
          (ts.isElementAccessExpression(init) &&
            resolveStaticStringExpr(init.argumentExpression, constStrings) === "createRequire")
        ) {
          createRequireFns.add(node.name.text);
        }
      } else if (ts.isObjectBindingPattern(node.name)) {
        for (const el of node.name.elements) {
          const propName =
            el.propertyName && ts.isIdentifier(el.propertyName)
              ? el.propertyName.text
              : ts.isIdentifier(el.name)
                ? el.name.text
                : null;
          if (propName === "createRequire" && ts.isIdentifier(el.name)) {
            createRequireFns.add(el.name.text);
          }
        }
      }
    }
    ts.forEachChild(node, collectCreateRequireAliases);
  };
  collectCreateRequireAliases(sf);

  const isCreateRequireCallee = (expr) => {
    const callee = unwrapTsExpression(expr);
    if (ts.isIdentifier(callee) && createRequireFns.has(callee.text)) return true;
    if (ts.isPropertyAccessExpression(callee) && callee.name.text === "createRequire") return true;
    if (
      ts.isElementAccessExpression(callee) &&
      resolveStaticStringExpr(callee.argumentExpression, constStrings) === "createRequire"
    ) {
      return true;
    }
    return false;
  };

  const isCreateRequireCall = (expr) => {
    const unwrapped = unwrapTsExpression(expr);
    return ts.isCallExpression(unwrapped) && isCreateRequireCallee(unwrapped.expression);
  };

  const requireAliases = new Set(["require"]);
  const collectAliases = (node) => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.initializer &&
      isCreateRequireCall(node.initializer)
    ) {
      requireAliases.add(node.name.text);
    }
    ts.forEachChild(node, collectAliases);
  };
  collectAliases(sf);

  const refs = [];
  const visit = (node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      refs.push({ kind: "static", specifier: node.moduleSpecifier.text });
    } else if (
      ts.isExportDeclaration(node) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      refs.push({ kind: "static", specifier: node.moduleSpecifier.text });
    } else if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference) &&
      ts.isStringLiteral(node.moduleReference.expression)
    ) {
      refs.push({ kind: "static", specifier: node.moduleReference.expression.text });
    } else if (
      ts.isImportTypeNode(node) &&
      ts.isLiteralTypeNode(node.argument) &&
      ts.isStringLiteral(node.argument.literal)
    ) {
      refs.push({ kind: "type", specifier: node.argument.literal.text });
    } else if (ts.isCallExpression(node)) {
      const callee = unwrapTsExpression(node.expression);
      const isDynamicImport = callee.kind === ts.SyntaxKind.ImportKeyword;
      const isImportMetaResolve =
        ts.isPropertyAccessExpression(callee) &&
        callee.name.text === "resolve" &&
        ts.isMetaProperty(unwrapTsExpression(callee.expression)) &&
        unwrapTsExpression(callee.expression).keywordToken === ts.SyntaxKind.ImportKeyword;
      const isRequire =
        (ts.isIdentifier(callee) && requireAliases.has(callee.text)) ||
        isCreateRequireCall(callee) ||
        (ts.isPropertyAccessExpression(callee) &&
          callee.name.text === "resolve" &&
          ((ts.isIdentifier(unwrapTsExpression(callee.expression)) &&
            requireAliases.has(unwrapTsExpression(callee.expression).text)) ||
            isCreateRequireCall(callee.expression)));
      if ((isDynamicImport || isImportMetaResolve || isRequire) && node.arguments.length > 0) {
        const arg = node.arguments[0];
        const resolved = resolveStaticStringExpr(arg, constStrings);
        refs.push({
          kind: "dynamic",
          specifier: resolved,
          expressionText: arg.getText(sf),
        });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return refs;
}

function loadTsProgramSourceFiles(pkgDir) {
  const tsconfigPath = path.join(pkgDir, "tsconfig.json");
  if (!fs.existsSync(tsconfigPath)) return [];
  const readRes = ts.readConfigFile(tsconfigPath, ts.sys.readFile);
  if (readRes.error) return [];
  const parsed = ts.parseJsonConfigFileContent(readRes.config, ts.sys, pkgDir);
  const program = ts.createProgram(parsed.fileNames, parsed.options);
  return program.getSourceFiles().map((sf) => path.resolve(sf.fileName));
}

export function checkPackageBoundaries(trackedFiles, ratchet, errors, repoRoot = REPO_ROOT) {
  const packagesDir = path.join(repoRoot, "packages");
  const pluginsDir = path.join(repoRoot, "plugins");
  const coreDirs = fs.readdirSync(packagesDir, { withFileTypes: true })
    .filter((item) => item.isDirectory() && fs.existsSync(path.join(packagesDir, item.name, "package.json")));
  // CLI-only extensions need not use the Penguin package scope.
  const pluginNames = trackedFiles
    .filter((rel) => /^plugins\/[^/]+\/package\.json$/.test(rel))
    .map((rel) => JSON.parse(fs.readFileSync(path.join(repoRoot, rel), "utf8")).name);
  const isPluginSpecifier = (spec) =>
    typeof spec === "string" &&
    (spec.startsWith("@penguinharness/") || /(?:^|\/)plugins\//.test(spec) ||
      pluginNames.some((name) => spec === name || spec.startsWith(name + "/")));

  // 1a. No plugin dependencies in the portal or in its implementation packages.
  for (const { name } of coreDirs) {
    const manifest = `packages/${name}/package.json`;
    const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, manifest), "utf8"));
    if (isPluginSpecifier(pkg.name)) errors.push(`[G-5] ${pkg.name} belongs in plugins/, not packages/.`);
    for (const field of ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"]) {
      for (const dep of Object.keys(pkg[field] || {})) {
        if (isPluginSpecifier(dep)) {
          errors.push(`[G-5] ${manifest} ${field} must not reference ${dep}`);
        }
      }
    }
  }

  // 1b. Core sources: zero static/type plugin imports; dynamic loading allowlisted.
  for (const rel of trackedFiles) {
    if (
      !/^packages\/[^/]+\/(?:src|bin)\//.test(rel) ||
      !JS_TS_EXTS.has(path.extname(rel).toLowerCase())
    ) {
      continue;
    }
    const text = fs.readFileSync(path.join(repoRoot, rel), "utf8");
    const refs = extractModuleReferencesFromSource(rel, text, errors);
    for (const ref of refs) {
      if (ref.kind !== "dynamic" && isPluginSpecifier(ref.specifier)) {
        errors.push(
          `[G-5] ${rel} statically imports plugin module "${ref.specifier}" (core -> plugin dependency forbidden)`,
        );
      } else if (ref.kind === "dynamic" && rel !== "packages/ema-cli/src/plugins.ts") {
        if (ref.specifier === null) {
          errors.push(
            `[G-5] ${rel} uses non-literal dynamic import/require (${ref.expressionText}) outside ema-cli/src/plugins.ts`,
          );
        } else if (isPluginSpecifier(ref.specifier)) {
          errors.push(
            `[G-5] ${rel} dynamically loads plugin module "${ref.specifier}" outside ema-cli/src/plugins.ts`,
          );
        }
      }
    }
  }

  // 1c. Moving World primitives into a private package must not open a new home for plugins.
  const allowedLegacy = new Set(ratchet.allowedLegacyCoreWorlds || []);
  for (const { name } of coreDirs) {
    const worldsDir = path.join(packagesDir, name, "src/worlds");
    if (!fs.existsSync(worldsDir)) continue;
    for (const entry of fs.readdirSync(worldsDir, { withFileTypes: true })) {
      if (entry.isDirectory() && !allowedLegacy.has(entry.name)) {
        errors.push(
          `[G-5] New platform world directory "packages/${name}/src/worlds/${entry.name}" is forbidden; ` +
            `create a standalone plugin under plugins/ema-world-${entry.name}/ instead.`,
        );
      }
    }
  }

  // 1d. Plugins consume public EMA entries, never implementation package paths.
  const worldEntries = new Set(["world-sdk", "action", "action-motion", "actor", "scene", "expression"]
    .map((entry) => "@prism-shadow/EverMemoryArchive/" + entry));
  for (const rel of trackedFiles) {
    if (
      !rel.startsWith("plugins/") || isTestFile(rel) ||
      !JS_TS_EXTS.has(path.extname(rel).toLowerCase())
    ) {
      continue;
    }
    const worldSource = /^plugins\/ema-world-[^/]+\/src\//.test(rel);
    const absFile = path.join(repoRoot, rel);
    const text = fs.readFileSync(absFile, "utf8");
    const refs = extractModuleReferencesFromSource(rel, text);
    for (const ref of refs) {
      if (worldSource && ref.kind === "dynamic" && ref.specifier === null) {
        errors.push(
          `[G-5] ${rel} uses non-literal dynamic import/require (${ref.expressionText}); world plugins must use static or literal module specifiers.`,
        );
        continue;
      }
      if (typeof ref.specifier !== "string") continue;
      if (
        worldSource && (ref.specifier === "@prism-shadow/EverMemoryArchive" ||
          ref.specifier.startsWith("@prism-shadow/EverMemoryArchive/")) &&
        !worldEntries.has(ref.specifier)
      ) {
        errors.push(
          `[G-5] ${rel} imports non-SDK core entrypoint "${ref.specifier}" (${ref.kind}); ` +
            `use a public EMA World, Action, Motion, Scene or Actor entry.`,
        );
      } else if (ref.specifier.startsWith(".")) {
        const resolvedTarget = path.resolve(path.dirname(absFile), ref.specifier);
        if (resolvedTarget.startsWith(packagesDir + path.sep)) {
          const dest = path.relative(repoRoot, resolvedTarget).replace(/\\/g, "/");
          errors.push(`[G-5] ${rel} escapes into ${dest} via relative path "${ref.specifier}"; use public EMA exports.`);
        }
      } else if (/(?:^|\/)packages\/ema(?:-|\/)|^@prism-shadow\/ema-/.test(ref.specifier)) {
        errors.push(`[G-5] ${rel} bypasses package exports via "${ref.specifier}"; use public EMA exports.`);
      }
    }
  }

  // 1e. Compiler transitive module graph check (ts.createProgram) — catches indirect/transitive leaks
  const emaPkgDir = path.join(packagesDir, "ema");
  const emaDistPrefix = `${path.join(emaPkgDir, "dist")}${path.sep}`;
  const emaSrcPrefix = `${path.join(emaPkgDir, "src")}${path.sep}`;
  const worldSdkDts = path.join(emaPkgDir, "dist", "world-sdk.d.ts");
  if (!fs.existsSync(worldSdkDts)) {
    errors.push(
      `[G-5] Missing packages/ema/dist/world-sdk.d.ts — run "pnpm build" before "pnpm check:governance" so transitive module graph checks run against built types.`,
    );
  }

  for (const { name } of coreDirs) {
    const coreFiles = loadTsProgramSourceFiles(path.join(packagesDir, name));
    for (const absFile of coreFiles) {
      if (absFile.startsWith(pluginsDir + path.sep)) {
        errors.push(
          `[G-5] Core packages/${name} TypeScript module graph transitively includes plugin file "${path.relative(repoRoot, absFile)}".`,
        );
      }
    }
  }

  if (fs.existsSync(pluginsDir)) {
    for (const entry of fs.readdirSync(pluginsDir, { withFileTypes: true })) {
      if (!entry.isDirectory() || !entry.name.startsWith("ema-world-")) continue;
      const worldPkgDir = path.join(pluginsDir, entry.name);
      const sourceFiles = loadTsProgramSourceFiles(worldPkgDir);
      for (const absFile of sourceFiles) {
        let innerRel = null;
        if (absFile.startsWith(emaDistPrefix)) {
          innerRel = absFile.slice(emaDistPrefix.length).replace(/\\/g, "/");
        } else if (absFile.startsWith(emaSrcPrefix)) {
          innerRel = absFile.slice(emaSrcPrefix.length).replace(/\\/g, "/");
        }
        if (innerRel && FORBIDDEN_CORE_MODULES_IN_WORLD_PLUGINS.some((re) => re.test(innerRel))) {
          errors.push(
            `[G-5] plugins/${entry.name} TypeScript module graph transitively pulls non-SDK core module "packages/ema/${innerRel}".`,
          );
        }
      }
    }
  }
}

function checkLocRatchet(trackedFiles, ratchet, tighten, errors, notes) {
  const defaultMax = Number(ratchet.defaultMaxLines || 1000);
  const ceilings = { ...(ratchet.ceilings || {}) };
  const trackedSet = new Set(trackedFiles);
  let tightened = false;

  // Detect stale entries in loc-ratchet.json
  for (const rel of Object.keys(ceilings)) {
    if (!trackedSet.has(rel)) {
      if (tighten) {
        delete ceilings[rel];
        tightened = true;
      } else {
        errors.push(`[G-6] Stale entry in specs/loc-ratchet.json (file no longer exists): ${rel}`);
      }
    }
  }

  for (const rel of trackedFiles) {
    if (!/^(?:packages|plugins|scripts)\//.test(rel)) continue;
    if (!CODE_EXTS.has(path.extname(rel).toLowerCase())) continue;
    if (isTestFile(rel)) continue;

    const lines = countLines(path.join(REPO_ROOT, rel));
    const ceiling = ceilings[rel];

    if (ceiling !== undefined) {
      if (lines > ceiling) {
        errors.push(
          `[G-6] Grandfathered file ${rel} grew to ${lines} lines (ratchet ceiling: ${ceiling}). ` +
            `Extract logic into smaller modules instead of growing this file.`,
        );
      } else if (lines <= defaultMax) {
        if (tighten) {
          delete ceilings[rel];
          tightened = true;
        } else {
          notes.push(
            `[G-6] ${rel} shrank to ${lines} lines (<= ${defaultMax}); run with --tighten-ratchet to graduate it.`,
          );
        }
      } else if (ceiling - lines >= 50) {
        if (tighten) {
          ceilings[rel] = lines;
          tightened = true;
        } else {
          notes.push(
            `[G-6] ${rel} shrank from ${ceiling} -> ${lines} lines; run with --tighten-ratchet to lock in progress.`,
          );
        }
      }
    } else if (lines > defaultMax) {
      errors.push(
        `[G-6] ${rel} has ${lines} lines (exceeds hard cap of ${defaultMax} lines for non-grandfathered production files).`,
      );
    }
  }

  if (tighten && tightened) {
    const sortedCeilings = Object.fromEntries(
      Object.entries(ceilings).sort(([a], [b]) => a.localeCompare(b)),
    );
    const nextRatchet = { ...ratchet, ceilings: sortedCeilings };
    fs.writeFileSync(RATCHET_PATH, `${JSON.stringify(nextRatchet, null, 2)}\n`, "utf8");
    notes.push(`[G-6] Updated specs/loc-ratchet.json with tightened ceilings.`);
  }
}

function loadLocalDenylist() {
  const candidate =
    process.env.EMA_PRIVACY_DENYLIST_FILE || path.join(REPO_ROOT, ".ema-privacy-denylist.local");
  if (!fs.existsSync(candidate)) return [];
  return fs
    .readFileSync(candidate, "utf8")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"));
}

function isSyntheticTestSecret(hit, isTest) {
  if (!isTest) return false;
  return /(?:1234567890|abcdef1234|super-secret|test-only|sk-(?:proj-|ant-)?(?:test|fake|mock|dummy|example|placeholder|xxxx|0000|1234))/i.test(
    hit,
  );
}

function checkPrivacyAndSecrets(trackedFiles, errors, notes = []) {
  const localDeny = loadLocalDenylist();

  for (const rel of trackedFiles) {
    if (rel === "pnpm-lock.yaml") continue;
    const ext = path.extname(rel).toLowerCase();
    if (SKIP_SCAN_EXTS.has(ext)) continue;

    const abs = path.join(REPO_ROOT, rel);
    const stat = fs.statSync(abs);
    if (stat.size > 2 * 1024 * 1024) {
      notes.push(`[G-7] Skipped large file (>2 MiB): ${rel} (${stat.size} bytes)`);
      continue;
    }

    const text = fs.readFileSync(abs, "utf8");
    const inTest = isTestFile(rel);

    // Secret regexes (skip this checker script itself for pattern definitions)
    if (rel !== "scripts/check-governance.mjs") {
      for (const { name, re } of SECRET_PATTERNS) {
        re.lastIndex = 0;
        for (const m of text.matchAll(re)) {
          if (isSyntheticTestSecret(m[0], inTest)) continue;
          errors.push(`[G-7] Potential secret (${name}) detected in ${rel}`);
          break;
        }
      }

      // Hardcoded developer home paths
      HOME_PATH_RE.lastIndex = 0;
      for (const m of text.matchAll(HOME_PATH_RE)) {
        const userSegment = m[1];
        if (!ALLOWED_HOME_PLACEHOLDERS.has(userSegment.toLowerCase())) {
          errors.push(
            `[G-7] Non-placeholder local home path ("${m[0]}") detected in ${rel}. ` +
              `Use a generic placeholder (e.g. /home/rei or /home/user) or dynamic path resolution.`,
          );
          break;
        }
      }
    }

    // Optional local-only denylist
    for (const term of localDeny) {
      if (text.includes(term)) {
        errors.push(`[G-7] Local privacy denylist match in ${rel} (entry redacted)`);
      }
    }
  }
}

function checkArchitectureLinks(errors) {
  if (!fs.existsSync(ARCH_DOC_PATH)) {
    errors.push(`[Spec] Missing specs/ARCHITECTURE.md`);
    return;
  }
  const text = fs.readFileSync(ARCH_DOC_PATH, "utf8");
  const linkRe = /\[[^\]]+\]\(([^)]+)\)/g;
  const baseDir = path.dirname(ARCH_DOC_PATH);

  for (const m of text.matchAll(linkRe)) {
    const rawTarget = m[1].trim();
    if (/^(https?:|mailto:|#)/.test(rawTarget)) continue;
    const filePart = rawTarget.split("#")[0];
    if (!filePart) continue;
    const resolved = path.resolve(baseDir, filePart);
    if (!fs.existsSync(resolved)) {
      errors.push(`[Spec] Broken relative link in specs/ARCHITECTURE.md: "${rawTarget}"`);
    }
  }
}

function main() {
  const tighten = process.argv.includes("--tighten-ratchet");
  const ratchet = JSON.parse(fs.readFileSync(RATCHET_PATH, "utf8"));
  const trackedFiles = listTrackedFiles();
  const errors = [];
  const notes = [];

  checkPackageBoundaries(trackedFiles, ratchet, errors);
  checkLocRatchet(trackedFiles, ratchet, tighten, errors, notes);
  checkPrivacyAndSecrets(trackedFiles, errors, notes);
  checkArchitectureLinks(errors);

  for (const n of notes) console.log(n);

  if (errors.length > 0) {
    console.error(`\n[check:governance] FAILED with ${errors.length} issue(s):`);
    for (const err of errors) console.error(`  - ${err}`);
    process.exit(1);
  }

  console.log(
    `[check:governance] OK (${trackedFiles.length} tracked files checked: boundaries, LOC ratchet, privacy/secrets, RFC links).`,
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
