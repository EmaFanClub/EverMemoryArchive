#!/usr/bin/env node
/**
 * Repository Governance Checker (specs/ARCHITECTURE.md G-5, G-6, G-7, RFC link integrity).
 *
 * Checks:
 *   1. Package Boundary Isolation (G-5):
 *      - `packages/ema` must never depend on or import `@penguinharness/*`.
 *      - No new platform World directories under `packages/ema/src/worlds/` beyond grandfathered legacy dirs.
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

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const RATCHET_PATH = path.join(REPO_ROOT, "specs/loc-ratchet.json");
const ARCH_DOC_PATH = path.join(REPO_ROOT, "specs/ARCHITECTURE.md");

const CODE_EXTS = new Set([".ts", ".tsx", ".js", ".mjs", ".cjs", ".css", ".html"]);
const SKIP_SCAN_EXTS = new Set([
  ".wasm",
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".ico",
  ".svg",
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
  { name: "PEM private key block", re: /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/g },
  { name: "Bilibili SESSDATA cookie value", re: /\bSESSDATA=[0-9a-fA-F%]{24,}\b/g },
];

const HOME_PATH_RE = /(?:\/home\/|\/Users\/|C:\\\\Users\\\\|C:\\Users\\)([A-Za-z0-9._-]+)/g;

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

function checkPackageBoundaries(trackedFiles, ratchet, errors) {
  // 1a. packages/ema/package.json must never depend on @penguinharness/*
  const emaPkgPath = path.join(REPO_ROOT, "packages/ema/package.json");
  const emaPkg = JSON.parse(fs.readFileSync(emaPkgPath, "utf8"));
  for (const field of [
    "dependencies",
    "devDependencies",
    "peerDependencies",
    "optionalDependencies",
  ]) {
    for (const dep of Object.keys(emaPkg[field] || {})) {
      if (dep.startsWith("@penguinharness/")) {
        errors.push(`[G-5] packages/ema/package.json ${field} must not reference ${dep}`);
      }
    }
  }

  // 1b. packages/ema/src/** must never reference @penguinharness/* (except explicit CLI / standalone hub loaders)
  const ALLOWED_RUNTIME_PLUGIN_LOADERS = new Set([
    "packages/ema/src/cli.ts",
    "packages/ema/src/world-server.ts",
  ]);
  const staticImportRe =
    /(?:from\s+|import\s*\(\s*|require\s*\(\s*)["'](@penguinharness\/[^"']+)["']/g;
  const anyPluginPkgRe = /["'](@penguinharness\/[^"']+)["']/g;
  for (const rel of trackedFiles) {
    if (!rel.startsWith("packages/ema/src/") || !CODE_EXTS.has(path.extname(rel))) continue;
    const text = fs.readFileSync(path.join(REPO_ROOT, rel), "utf8");
    for (const m of text.matchAll(staticImportRe)) {
      errors.push(
        `[G-5] ${rel} statically imports plugin package "${m[1]}" (core -> plugin dependency forbidden)`,
      );
    }
    if (!ALLOWED_RUNTIME_PLUGIN_LOADERS.has(rel)) {
      for (const m of text.matchAll(anyPluginPkgRe)) {
        // Allow HTTP route prefix constant "/api/plugins/@penguinharness/use-ema" only when prefixed by /api/plugins/
        if (text.includes(`/api/plugins/${m[1]}`)) continue;
        errors.push(
          `[G-5] ${rel} references plugin package "${m[1]}" outside allowed runtime discovery entrypoints (cli.ts, world-server.ts)`,
        );
      }
    }
  }

  // 1c. No new concrete world directories under packages/ema/src/worlds/
  const allowedLegacy = new Set(ratchet.allowedLegacyCoreWorlds || []);
  const worldsDir = path.join(REPO_ROOT, "packages/ema/src/worlds");
  if (fs.existsSync(worldsDir)) {
    for (const entry of fs.readdirSync(worldsDir, { withFileTypes: true })) {
      if (entry.isDirectory() && !allowedLegacy.has(entry.name)) {
        errors.push(
          `[G-5] New platform world directory "packages/ema/src/worlds/${entry.name}" is forbidden; ` +
            `create a standalone package under packages/ema-world-${entry.name}/ instead.`,
        );
      }
    }
  }
  // 1d. Standalone world plugin sources must import from @prism-shadow/EverMemoryArchive/world-sdk (never the root barrel)
  const rootBarrelRe = /from\s+["']@prism-shadow\/EverMemoryArchive["']/g;
  for (const rel of trackedFiles) {
    if (!/^packages\/ema-world-[^/]+\/src\//.test(rel) || !CODE_EXTS.has(path.extname(rel))) {
      continue;
    }
    const text = fs.readFileSync(path.join(REPO_ROOT, rel), "utf8");
    if (rootBarrelRe.test(text)) {
      errors.push(
        `[G-5] ${rel} imports the root "@prism-shadow/EverMemoryArchive" barrel; ` +
          `import from "@prism-shadow/EverMemoryArchive/world-sdk" instead to prevent bundling core runtime into world plugins.`,
      );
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
    if (!(rel.startsWith("packages/") || rel.startsWith("scripts/"))) continue;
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

function checkPrivacyAndSecrets(trackedFiles, errors) {
  const localDeny = loadLocalDenylist();

  for (const rel of trackedFiles) {
    if (rel === "pnpm-lock.yaml") continue;
    const ext = path.extname(rel).toLowerCase();
    if (SKIP_SCAN_EXTS.has(ext)) continue;

    const abs = path.join(REPO_ROOT, rel);
    const stat = fs.statSync(abs);
    if (stat.size > 2 * 1024 * 1024) continue;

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
  checkPrivacyAndSecrets(trackedFiles, errors);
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

main();
