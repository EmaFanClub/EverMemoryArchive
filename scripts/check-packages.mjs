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
 *   2. Every `@penguinharness/*` `.tgz` tarball produced by `pnpm pack`:
 *        - ships its declared `main` entry (e.g. `dist/index.js`)
 *        - contains zero unresolved `"workspace:"` protocol specifiers in packed `package.json`
 *        - for `@penguinharness/use-ema`, ships `workbenches/ema/ui/dist/app.js`,
 *          `workbenches/ema/ui/dist/style.css`, and `dist/silk.wasm`
 *
 * Usage:
 *   node scripts/check-packages.mjs [--manifests-only]
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(__dirname, "..");

const REQUIRED_USE_EMA_ASSETS = [
  "workbenches/ema/ui/dist/app.js",
  "workbenches/ema/ui/dist/style.css",
  "dist/silk.wasm",
];

export function listWorkspacePackageManifests(repoRoot = REPO_ROOT) {
  const packagesDir = path.join(repoRoot, "packages");
  return fs
    .readdirSync(packagesDir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => path.join(packagesDir, d.name, "package.json"))
    .filter((p) => fs.existsSync(p))
    .sort();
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
    throw new Error("No @penguinharness/* plugin packages found under packages/.");
  }
  if (violations.length > 0) {
    const lines = violations.map((v) => `  - ${v.name} (${v.manifest}): ${JSON.stringify(v)}`);
    throw new Error(
      `PenguinHarness zero-npm direct-install contract (G-3) violated:\n${lines.join("\n")}`,
    );
  }
  return checked;
}

export function verifyAllPluginTarballs(repoRoot = REPO_ROOT, env = process.env) {
  const manifests = listWorkspacePackageManifests(repoRoot);
  const verified = [];

  for (const manifestPath of manifests) {
    const pkg = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    if (typeof pkg.name !== "string" || !pkg.name.startsWith("@penguinharness/")) continue;

    const pkgDir = path.dirname(manifestPath);
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ema-pack-check-"));
    try {
      const packRes = spawnSync("pnpm", ["pack", "--pack-destination", tmpDir], {
        cwd: pkgDir,
        encoding: "utf8",
        env,
      });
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

      if (typeof pkg.main === "string" && pkg.main.trim()) {
        const normalizedMain = pkg.main.replace(/^\.\//, "");
        if (!entries.has(`package/${normalizedMain}`)) {
          throw new Error(
            `${pkg.name} tarball is missing declared main entry "${normalizedMain}" (run pnpm build first).`,
          );
        }
      }

      if (pkg.name === "@penguinharness/use-ema") {
        const missing = REQUIRED_USE_EMA_ASSETS.filter((asset) => !entries.has(`package/${asset}`));
        if (missing.length > 0) {
          throw new Error(
            `packages/use-ema tarball is missing required asset(s): ${missing.join(", ")} (run pnpm build first).`,
          );
        }
      }

      const pkgRes = spawnSync("tar", ["-xOf", tgzPath, "package/package.json"], {
        encoding: "utf8",
      });
      if (pkgRes.status !== 0) {
        throw new Error(`${pkg.name} tarball is missing package/package.json.`);
      }
      if (/"workspace:/.test(pkgRes.stdout || "")) {
        throw new Error(
          `${pkg.name} tarball leaked unresolved "workspace:" protocol in package.json!`,
        );
      }
      verified.push(pkg.name);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }

  return verified;
}

export const verifyUseEmaTarball = verifyAllPluginTarballs;

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const manifestsOnly = process.argv.includes("--manifests-only");
  const checked = verifyZeroNpmPlugins(REPO_ROOT);
  console.log(
    `[check:packages] Verified ${checked.length} @penguinharness/* plugin manifests (G-3 zero-npm).`,
  );
  if (!manifestsOnly) {
    const packed = verifyAllPluginTarballs(REPO_ROOT);
    console.log(
      `[check:packages] Verified ${packed.length} plugin tarballs (zero workspace: leaks, all entry & use-ema UI/WASM assets present).`,
    );
  }
}
