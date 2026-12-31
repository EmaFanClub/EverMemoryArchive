#!/usr/bin/env node
/**
 * Package & Distribution Contract Checker (specs/ARCHITECTURE.md G-3).
 *
 * Verifies:
 *   1. Every `@penguinharness/*` plugin package satisfies PenguinHarness Desktop
 *      zero-`npm` direct-install eligibility:
 *        - zero `dependencies`, `optionalDependencies`, `bundleDependencies`
 *        - every `peerDependencies` entry marked `optional: true` in `peerDependenciesMeta`
 *        - zero `preinstall` / `install` / `postinstall` scripts
 *        - `engines.node` declared
 *   2. Every public `.tgz` tarball produced by `pnpm pack`:
 *        - ships its declared `main` entry (e.g. `dist/index.js`)
 *        - contains zero unresolved `"workspace:"` protocol specifiers in packed `package.json`
 *        - for `@penguinharness/use-ema`, ships the World worker and self-contained codecs
 *        - for `@penguinharness/ema-studio`, ships the workbench, views, iframe bundle and stylesheet
 *
 * Usage:
 *   node scripts/check-packages.mjs [--manifests-only | --smoke-use-ema | --pack-use-ema | --pack-studio | --release-dir <dir>]
 */
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { isBuiltin } from "node:module";
import { isDeepStrictEqual } from "node:util";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { extractModuleReferencesFromSource } from "./check-governance.mjs";
import { pnpmCommand } from "./pnpm-command.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(__dirname, "..");

const REQUIRED_STUDIO_ASSETS = [
  "workbenches/ema/index.ts",
  "workbenches/ema/package.json",
  "workbenches/ema/ui/index.html",
  "workbenches/ema/ui/icon.svg",
  "workbenches/ema/ui/studio.tsx",
  "workbenches/ema/ui/menus.tsx",
  "workbenches/ema/ui/thread.tsx",
  "workbenches/ema/ui/approvals.tsx",
  "workbenches/ema/ui/view.ts",
  "workbenches/ema/ui/dist/app.js",
  "workbenches/ema/ui/dist/style.css",
];
const REQUIRED_USE_EMA_ASSETS = [
  "icon.png",
  // fork() resolves this entry at runtime; static import checks cannot see it.
  "dist/world-main.js",
  "dist/silk.wasm",
  "dist/media-preview-worker.js",
  "dist/magick.wasm",
  "dist/magick.LICENSE",
  "dist/magick.NOTICE",
];

const ALLOWED_OPTIONAL_DYNAMIC_BARE_IMPORTS = new Set(["playwright", "qrcode-terminal"]);

function collectExportTargets(value, out) {
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed) out.add(trimmed.replace(/^\.\//, ""));
    return;
  }
  if (value && typeof value === "object") {
    for (const v of Object.values(value)) {
      collectExportTargets(v, out);
    }
  }
}

function collectDeclaredPackageFiles(pkg) {
  const required = new Set();
  if (typeof pkg.main === "string" && pkg.main.trim()) {
    required.add(pkg.main.trim().replace(/^\.\//, ""));
  }
  if (typeof pkg.types === "string" && pkg.types.trim()) {
    required.add(pkg.types.trim().replace(/^\.\//, ""));
  }
  if (pkg.exports) {
    collectExportTargets(pkg.exports, required);
  }
  if (typeof pkg.bin === "string" && pkg.bin.trim()) {
    required.add(pkg.bin.trim().replace(/^\.\//, ""));
  } else if (pkg.bin && typeof pkg.bin === "object") {
    for (const v of Object.values(pkg.bin)) {
      if (typeof v === "string" && v.trim()) {
        required.add(v.trim().replace(/^\.\//, ""));
      }
    }
  }
  if (Array.isArray(pkg.files) && pkg.files.includes("ifaces.json")) {
    required.add("ifaces.json");
  }
  return Array.from(required);
}

function isBareNonNodeSpecifier(spec) {
  if (typeof spec !== "string" || spec.length === 0) return false;
  if (spec.startsWith("node:") || isBuiltin(spec)) return false;
  if (spec.startsWith(".") || spec.startsWith("/") || spec.startsWith("file:")) return false;
  return true;
}

const CLI = "@prism-shadow/EverMemoryArchive";

function verifyCli(dir, pkg, workspace) {
  const bin = path.join(dir, "dist/cli/bin.js");
  if (pkg.bin?.ema?.replace(/^\.\//, "") !== "dist/cli/bin.js" || pkg.main || pkg.types || Object.keys(pkg.exports ?? {}).length ||
      !fs.readFileSync(bin, "utf8").startsWith("#!/usr/bin/env node")) {
    throw new Error("EMA must ship the runnable CLI, not a library.");
  }
  if (process.platform !== "win32") fs.accessSync(bin, fs.constants.X_OK);
  const commands = JSON.parse(fs.readFileSync(path.join(dir, "dist/cli/plugins.json"), "utf8"));
  const contributions = workspace.filter(({ pkg }) => pkg.emaCli);
  if (commands.length !== contributions.length) throw new Error("Stale EMA CLI command list.");
  for (const { file, pkg } of contributions) {
    const checkout = `../../plugins/${path.basename(path.dirname(file))}/${pkg.exports["./cli"].default.slice(2)}`;
    if (!commands.some(command => isDeepStrictEqual(command, { ...pkg.emaCli, name: pkg.name, checkout }))) {
      throw new Error(`Missing or stale CLI contribution from ${pkg.name}.`);
    }
  }
  for (const name of ["bwrap-whitelist", "sandbox-profile"]) {
    const file = path.join(dir, "dist/penguin/bin", name);
    if (!fs.readFileSync(file).equals(fs.readFileSync(path.join(REPO_ROOT, "packages/ema-penguin/bin", name)))) {
      throw new Error(`Wrong CLI sandbox asset: ${name}`);
    }
    if (process.platform !== "win32" && name === "bwrap-whitelist") fs.accessSync(file, fs.constants.X_OK);
  }
}

// Inspect the same JS and declarations locally and after extraction. Private
// workspace links are build inputs only; public CLI extensions are not private.
export function verifyDistributionOutput(dir) {
  const pkg = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
  const workspace = listWorkspacePackageManifests().map(file => ({
    file, pkg: JSON.parse(fs.readFileSync(file, "utf8")),
  }));
  const publicNames = new Set(workspace.map(({ pkg }) => pkg.name));
  const internal = name => name === CLI || (name.startsWith("@prism-shadow/ema-") && !publicNames.has(name));
  for (const field of ["dependencies", "optionalDependencies", "peerDependencies"]) {
    for (const dep of Object.keys(pkg[field] ?? {})) {
      if (internal(dep)) throw new Error(`${pkg.name} cannot ship a private or CLI dependency: ${dep}`);
    }
  }
  for (const file of collectDeclaredPackageFiles(pkg)) {
    if (!fs.existsSync(path.join(dir, file))) throw new Error(`Missing ${pkg.name} entry: ${file}`);
  }
  if (pkg.name === CLI) verifyCli(dir, pkg, workspace);
  const outputs = new Set(["dist"]);
  for (const file of pkg.files ?? []) {
    const ui = file.match(/^workbenches\/[^/]+\/ui\/dist(?:\/|$)/);
    if (ui) outputs.add(ui[0].replace(/\/$/, ""));
  }
  for (const output of outputs) verifyBundledImports(pkg, path.resolve(dir, output), internal);
}

function verifyBundledImports(pkg, dist, internal) {
  for (const file of fs.readdirSync(dist, { recursive: true })) {
    if (!/\.(?:[cm]?js|d\.[cm]?ts)$/.test(file)) continue;
    const abs = path.join(dist, file);
    const text = fs.readFileSync(abs, "utf8");
    const declaration = /\.d\.[cm]?ts$/.test(file);
    if (!declaration && /\b(?:spawn|execFile|exec)(?:Sync)?\s*\(\s*["'`](?:python(?:[23](?:\.\d+)?)?|py)(?:\.exe)?(?:["'`]|\s)/i.test(text)) {
      throw new Error(`${pkg.name} directly invokes an external interpreter in ${file}`);
    }
    for (const { kind, specifier: spec } of extractModuleReferencesFromSource(file, text)) {
      if (!spec || isBuiltin(spec)) continue;
      const name = spec.startsWith("@") ? spec.split("/").slice(0, 2).join("/") : spec.split("/")[0];
      if (internal(name) || spec.startsWith("#") || spec.startsWith("file:") || path.isAbsolute(spec) ||
          /(?:^|\/)packages\/ema(?:-|\/)/.test(spec)) {
        throw new Error(`${pkg.name} ${file} references an unpublished module: ${spec}`);
      }
      if (spec.startsWith(".")) {
        const target = path.resolve(path.dirname(abs), spec);
        // The service resolves its own installed version with createRequire.
        if (target === path.resolve(dist, "../package.json")) continue;
        const types = target.replace(/\.([cm]?)js$/, ".d.$1ts");
        if (!target.startsWith(dist + path.sep) || !(fs.existsSync(target) || (declaration && fs.existsSync(types)))) {
          throw new Error(`${pkg.name} ${file} has an unresolved local import: ${spec}`);
        }
      } else if (!declaration && isBareNonNodeSpecifier(spec)) {
        if (pkg.name === CLI && Object.hasOwn(pkg.dependencies, name)) continue;
        if (pkg.name === "@penguinharness/ema-world-bilibili" &&
            kind === "dynamic" && ALLOWED_OPTIONAL_DYNAMIC_BARE_IMPORTS.has(spec)) continue;
        throw new Error(`${pkg.name} ${file} has unbundled bare ${kind} import "${spec}" (G-3).`);
      }
    }
  }
}

export function listWorkspacePackageManifests(repoRoot = REPO_ROOT) {
  // Only public manifests describe release artifacts; private packages are build inputs.
  return ["packages", "plugins"].flatMap((root) => {
    const dir = path.join(repoRoot, root);
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => path.join(dir, d.name, "package.json"))
      .filter((file) => fs.existsSync(file) && JSON.parse(fs.readFileSync(file, "utf8")).private !== true);
  }).sort();
}

export function verifyZeroNpmPlugins(repoRoot = REPO_ROOT) {
  const manifests = listWorkspacePackageManifests(repoRoot);
  const checked = [];
  const violations = [];

  for (const manifestPath of manifests) {
    const pkg = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    if (typeof pkg.name !== "string" || !pkg.name.startsWith("@penguinharness/")) continue;
    checked.push(pkg.name);

    const deps = Object.keys(pkg.dependencies || {});
    const optDeps = Object.keys(pkg.optionalDependencies || {});
    const bundleDeps = Array.isArray(pkg.bundleDependencies)
      ? pkg.bundleDependencies
      : Array.isArray(pkg.bundledDependencies)
        ? pkg.bundledDependencies
        : [];
    const optionalPeers = new Set(
      Object.entries(pkg.peerDependenciesMeta || {})
        .filter(([, meta]) => meta?.optional === true)
        .map(([k]) => k),
    );
    const requiredPeers = Object.keys(pkg.peerDependencies || {}).filter(
      (k) => !optionalPeers.has(k),
    );
    const installScripts = ["preinstall", "install", "postinstall"].filter(
      (s) => typeof pkg.scripts?.[s] === "string" && pkg.scripts[s].trim() !== "",
    );
    const missingEngines =
      !pkg.engines || typeof pkg.engines.node !== "string" || !pkg.engines.node.trim();

    if (
      deps.length ||
      optDeps.length ||
      bundleDeps.length ||
      requiredPeers.length ||
      installScripts.length ||
      missingEngines
    ) {
      violations.push({
        name: pkg.name,
        manifest: path.relative(repoRoot, manifestPath),
        deps,
        optDeps,
        bundleDeps,
        requiredPeers,
        installScripts,
        missingEngines,
      });
    }
  }

  if (checked.length === 0) {
    throw new Error("No @penguinharness/* plugin packages found under plugins/.");
  }
  if (violations.length > 0) {
    const lines = violations.map((v) => `  - ${v.name} (${v.manifest}): ${JSON.stringify(v)}`);
    throw new Error(
      `PenguinHarness zero-npm direct-install contract (G-3) violated:\n${lines.join("\n")}`,
    );
  }
  return checked;
}

// Preserve the exact pnpm tarball checked here. Penguin's index pins the
// published release bytes, not a second archive built from the extracted tree.
export function studioReleaseAsset(tgzPath, version, bytes) {
  const asset = path.basename(tgzPath);
  if (asset !== `penguinharness-use-ema-${version}.tgz` && asset !== `penguinharness-ema-studio-${version}.tgz`) {
    throw new Error(`Unexpected Studio release asset: ${asset}`);
  }
  const out = path.join(REPO_ROOT, "dist", asset);
  const integrity = "sha512-" + createHash("sha512").update(bytes).digest("base64");
  return { out, bytes, integrity };
}

function verifySingleTarball(manifestPath, env, keepStudio = false, releaseDir) {
  const pkg = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const pkgDir = path.dirname(manifestPath);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ema-pack-check-"));
  try {
    const [command, ...prefix] = pnpmCommand(env);
    const packRes = spawnSync(command, [...prefix, "pack", "--pack-destination", tmpDir], {
      cwd: pkgDir,
      encoding: "utf8",
      env,
    });
    if (packRes.error) throw packRes.error;
    const combinedPack = `${packRes.stdout || ""}\n${packRes.stderr || ""}`;
    if (packRes.status !== 0) {
      throw new Error(`pnpm pack failed for ${pkg.name}:\n${combinedPack}`);
    }
    const tarballs = fs.readdirSync(tmpDir).filter((f) => f.endsWith(".tgz"));
    if (tarballs.length !== 1) {
      throw new Error(`Expected 1 tarball from ${pkg.name} pack, found ${tarballs.length}.`);
    }
    const tgzPath = path.join(tmpDir, tarballs[0]);
    const listRes = spawnSync("tar", ["-tzf", tgzPath], { encoding: "utf8" });
    if (listRes.status !== 0) {
      throw new Error(`tar -tzf failed on ${tgzPath}:\n${listRes.stderr || ""}`);
    }
    const entries = new Set(
      (listRes.stdout || "")
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean),
    );

    for (const entry of entries) {
      if (!entry.startsWith("package/") || /[\\:]|(?:^|\/)\.{1,2}(?:\/|$)/.test(entry)) {
        throw new Error("Unexpected package entry: " + entry);
      }
      if (/\.(?:py[wc]?|pyo|pyd)$/i.test(entry))
        throw Error(pkg.name + " contains a Python runtime artifact: " + entry);
    }
    const declaredFiles = collectDeclaredPackageFiles(pkg);
    const missingDeclared = declaredFiles.filter((rel) => !entries.has(`package/${rel}`));
    if (missingDeclared.length > 0) {
      throw new Error(
        `${pkg.name} tarball is missing declared package entry/asset(s): ${missingDeclared.join(", ")} (run pnpm build first).`,
      );
    }

    const service = pkg.name === "@penguinharness/use-ema";
    const studio = pkg.name === "@penguinharness/ema-studio";
    if (service || studio) {
      const required = studio ? REQUIRED_STUDIO_ASSETS : REQUIRED_USE_EMA_ASSETS;
      const missing = required.filter((asset) => !entries.has(`package/${asset}`));
      if (missing.length > 0) {
        throw new Error(
          `${pkg.name} tarball is missing required asset(s): ${missing.join(", ")} (run pnpm build first).`,
        );
      }
      if (service && Array.from(entries).some((entry) => entry.startsWith("package/workbenches/ema/"))) {
        throw new Error("The ema workbench belongs exclusively to @penguinharness/ema-studio.");
      }
    }

    if (typeof pkg.name === "string" && pkg.name.startsWith("@penguinharness/ema-persona-")) {
      const hasPersonaToml = Array.from(entries).some((e) =>
        /^package\/persona\/.*persona\.toml$/.test(e),
      );
      if (!hasPersonaToml) {
        throw new Error(`${pkg.name} tarball is missing persona/**/persona.toml.`);
      }
    }

    const pkgRes = spawnSync("tar", ["-xOf", tgzPath, "package/package.json"], {
      encoding: "utf8",
    });
    if (pkgRes.status !== 0) {
      throw new Error(`${pkg.name} tarball is missing package/package.json.`);
    }
    const packed = JSON.parse(pkgRes.stdout);
    if (packed.name !== pkg.name || packed.version !== pkg.version) {
      throw new Error(`Expected ${pkg.name}@${pkg.version}, got ${packed.name}@${packed.version}.`);
    }
    if (/"workspace:/.test(pkgRes.stdout || "")) {
      throw new Error(
        `${pkg.name} tarball leaked unresolved "workspace:" protocol in package.json!`,
      );
    }

    execFileSync("tar", ["-xzf", tgzPath], { cwd: tmpDir });
    verifyDistributionOutput(path.join(tmpDir, "package"));
    if (service || studio) {
      execFileSync(process.execPath, [path.join(REPO_ROOT, "e2e/use-ema.install.mjs")], {
        cwd: tmpDir,
        env: { HOME: tmpDir, USERPROFILE: tmpDir, PENGUIN_API_URL: "https://penguin.invalid" },
        stdio: "inherit",
        timeout: 30_000,
      });
      if (keepStudio) {
        return studioReleaseAsset(tgzPath, pkg.version, fs.readFileSync(tgzPath));
      }
    }
    if (releaseDir) fs.copyFileSync(tgzPath, path.join(releaseDir, tarballs[0]), fs.constants.COPYFILE_EXCL);
    return pkg.name;
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

export function verifyAllWorkspaceTarballs(repoRoot = REPO_ROOT, env = process.env, releaseDir) {
  // Never upload a second, unchecked pack or mix it with stale archives.
  if (releaseDir) fs.mkdirSync(releaseDir);
  return listWorkspacePackageManifests(repoRoot).map(file => verifySingleTarball(file, env, false, releaseDir));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [, , mode, releaseDir] = process.argv;
  if (mode === "--release-dir" ? process.argv.length !== 4 || !path.isAbsolute(releaseDir) :
      process.argv.length > 3 || (mode && !["--manifests-only", "--smoke-use-ema", "--pack-use-ema", "--pack-studio"].includes(mode))) {
    console.error("Usage: node scripts/check-packages.mjs [--manifests-only | --smoke-use-ema | --pack-use-ema | --pack-studio | --release-dir <dir>]");
    process.exit(2);
  }
  const checked = verifyZeroNpmPlugins(REPO_ROOT);
  console.log(
    `[check:packages] Verified ${checked.length} @penguinharness/* plugin manifests (G-3 zero-npm).`,
  );
  const service = path.join(REPO_ROOT, "plugins/use-ema/package.json");
  if (mode === "--smoke-use-ema") {
    verifySingleTarball(service, process.env);
  } else if (mode === "--pack-use-ema" || mode === "--pack-studio") {
    const manifests = [service];
    if (mode === "--pack-studio") manifests.push(path.join(REPO_ROOT, "plugins/ema-studio/package.json"));
    if (new Set(manifests.map((file) => JSON.parse(fs.readFileSync(file, "utf8")).version)).size !== 1) {
      throw new Error("The EMA service and Studio must have the same release version.");
    }
    // Complete both independent checks before exposing either release asset.
    const assets = manifests.map((file) => verifySingleTarball(file, process.env, true));
    for (const { out, bytes, integrity } of assets) {
      fs.mkdirSync(path.dirname(out), { recursive: true });
      fs.writeFileSync(out, bytes);
      console.log("[pack:studio]", out, integrity);
    }
    console.log("[pack:studio] Release assets only. Penguin cannot import a local .tgz as a ZIP or CLI file path.");
  } else if (!mode || mode === "--release-dir") {
    const packed = verifyAllWorkspaceTarballs(REPO_ROOT, process.env, releaseDir);
    console.log(
      `[check:packages] Verified ${packed.length} workspace tarballs (zero workspace: leaks, all exports/types/bin/assets & G-3 AST zero-bare-import verified).`,
    );
  }
}
