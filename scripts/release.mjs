#!/usr/bin/env node
/**
 * Automated end-to-end release script for EverMemoryArchive:
 *   1. Validates semver & CHANGELOG.md section for `## [<version>]`
 *   2. Bumps every `packages/<pkg>/package.json` to `<version>`
 *   3. Runs full `pnpm build`, `pnpm typecheck`, `pnpm test`, and UI tarball check
 *   4. Commits `release(v<version>)`, creates annotated tag `v<version>`, pushes branch + tag
 *   5. Waits for GitHub Actions `release.yml` to publish the GitHub Release & `.tgz` assets
 *   6. Clones/updates `Prism-Shadow/penguin-harness-plugins`, runs `pnpm new-entry` on every
 *      `@penguinharness/*` plugin asset, fills metadata (`title`, `title_zh`, `description_zh`,
 *      `categories`, `owners`), runs full index validation (`format:check`, `validate`,
 *      `check-npm`, `build`, `check-harness`), pushes branch `ema/v<version>`, and opens a PR.
 *
 * Usage:
 *   pnpm release 0.1.1
 *   pnpm release 0.1.1 --dry-run  (offline plan only, not a release check)
 *   pnpm release 0.1.1 --index-only
 *   pnpm release 0.1.1 --skip-index
 *   pnpm release 0.1.1 --plugins-repo /path/to/penguin-harness-plugins
 */
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pnpmCommand } from "./pnpm-command.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const SOURCE_REPO = "EmaFanClub/EverMemoryArchive";
const PLUGINS_INDEX_REPO = "Prism-Shadow/penguin-harness-plugins";
const PLUGINS_INDEX_GIT_URL = `https://github.com/${PLUGINS_INDEX_REPO}.git`;

/**
 * Index catalog metadata for each Penguin plugin published by this monorepo.
 * Keyed by npm package name (`@penguinharness/*`).
 */
const PLUGIN_CATALOG_META = {
  "@penguinharness/use-ema": {
    title: "EMA Service",
    title_zh: "EMA 服务",
    description_zh:
      "管理 EverMemoryArchive (EMA) 伙伴、记忆和世界接入，可独立运行。如需桌面工坊，请同时安装同版本的 EMA 伴侣工坊。",
    categories: ["learning-life", "entertainment"],
  },
  "@penguinharness/ema-studio": {
    title: "EMA Studio",
    title_zh: "EMA 伴侣工坊",
    description_zh:
      "创建、训练和管理 EMA 伙伴，聊天并查看记忆和世界。新项目请将同版本的 EMA 服务与本工坊一同应用到默认 Agent。旧工坊仍归 use-ema 的项目暂不支持原地迁移。",
    categories: ["learning-life", "entertainment"],
  },
  "@penguinharness/ema-persona-aoi-rei": {
    title: "EMA Persona: Aoi Rei",
    title_zh: "EMA 角色卡：苍星怜",
    description_zh:
      "EMA 内置角色卡插件：苍星怜（aoi_rei），安装后自动注册到 EMA 工作台的角色卡目录中。",
    categories: ["entertainment", "learning-life"],
  },
  "@penguinharness/ema-persona-sakana": {
    title: "EMA Persona: Sakana",
    title_zh: "EMA 角色卡：大肥鱼",
    description_zh:
      "EMA 内置角色卡插件：大肥鱼（sakana-kawaii），安装后自动注册到 EMA 工作台的角色卡目录中。",
    categories: ["entertainment", "learning-life"],
  },
  "@penguinharness/ema-world-qqbot": {
    title: "EMA World: QQBot",
    title_zh: "EMA 世界插件：QQ 机器人",
    description_zh:
      "EverMemoryArchive (EMA) 官方 QQ 机器人世界插件，支持 WebSocket 网关与 HTTPS Ed25519 Webhook，自动注册到 EMA 工作台。",
    categories: ["utilities", "learning-life"],
  },
  "@penguinharness/ema-world-bilibili": {
    title: "EMA World: Bilibili",
    title_zh: "EMA 世界插件：Bilibili 哔哩哔哩",
    description_zh:
      "EverMemoryArchive (EMA) 官方 B 站世界插件，支持扫码登录与持久浏览器 Profile、刷推荐流、弹幕/评论/私信及受双轨预算管理的看视频与听歌能力。",
    categories: ["entertainment", "learning-life"],
  },
  "@penguinharness/ema-world-web": {
    title: "EMA World: Web Room",
    title_zh: "EMA 世界插件：Web 聊天室",
    description_zh:
      "EverMemoryArchive (EMA) 官方 Web 聊天室世界插件，提供零外部依赖的本地共享网页聊天室与多伴侣房间。",
    categories: ["learning-life", "utilities"],
  },
  "@penguinharness/ema-world-room": {
    title: "EMA Rooms",
    title_zh: "EMA 房间",
    description_zh:
      "在 Penguin 中体验示例房间，或通过配对来访，与已创建的 EMA 伙伴见面和交谈。",
    categories: ["entertainment", "learning-life"],
  },
  "@penguinharness/ema-world-room-hd0": {
    title: "EMA World · HD0",
    title_zh: "EMA 世界 · HD0 住处",
    description_zh:
      "让伙伴在关闭房间页面后也能继续生活。请在伙伴所在的宿主上与同版本 EMA 服务一起安装或升级。插件不含第三方场景或角色素材。",
    categories: ["learning-life", "entertainment"],
  },
  "@penguinharness/ema-real-world": {
    title: "EMA Real World",
    title_zh: "EMA 现实世界",
    description_zh:
      "可选的只读环境桥接插件。经用户授权后，EMA 世界可按需读取时间、天气或室外温湿度。",
    categories: ["utilities", "learning-life"],
  },
};

function childEnv(extra = {}) {
  const env = { ...process.env, ...extra };
  if (
    (env.HTTP_PROXY || env.HTTPS_PROXY || env.http_proxy || env.https_proxy) &&
    !env.NODE_USE_ENV_PROXY
  ) {
    env.NODE_USE_ENV_PROXY = "1";
  }
  return env;
}

function run(cmd, args, opts = {}) {
  const { cwd = REPO_ROOT, env = {}, inherit = true } = opts;
  const [exe, ...prefix] = cmd === "pnpm" ? pnpmCommand() : [cmd];
  const res = spawnSync(exe, [...prefix, ...args], {
    cwd,
    env: childEnv(env),
    stdio: inherit ? "inherit" : ["ignore", "pipe", "pipe"],
    encoding: "utf8",
  });
  if (res.status !== 0) {
    const detail = !inherit && res.stderr ? `\n${res.stderr.trim()}` : "";
    throw new Error(`Command failed (${res.status}): ${cmd} ${args.join(" ")}${detail}`);
  }
  return inherit ? "" : (res.stdout || "").trim();
}

function capture(cmd, args, opts = {}) {
  return execFileSync(cmd, args, {
    cwd: opts.cwd || REPO_ROOT,
    env: childEnv(opts.env || {}),
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trimEnd(); // git status --porcelain uses the first column for the index.
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseArgs(argv) {
  const args = argv.slice(2);
  let version = "";
  let dryRun = false;
  let indexOnly = false;
  let skipIndex = false;
  let pluginsRepo = "";
  let owner = "";

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--dry-run") dryRun = true;
    else if (a === "--index-only") indexOnly = true;
    else if (a === "--skip-index") skipIndex = true;
    else if (a === "--plugins-repo") {
      const next = args[++i];
      if (!next || next.startsWith("-")) {
        throw new Error("--plugins-repo requires a directory path value.");
      }
      pluginsRepo = path.resolve(next);
    } else if (a === "--owner") {
      const next = args[++i];
      if (!next || next.startsWith("-")) {
        throw new Error("--owner requires a GitHub handle value.");
      }
      owner = next;
    }
    else if (a === "-h" || a === "--help") {
      console.log(
        "Usage: pnpm release <version> [--dry-run] [--index-only] [--skip-index] [--plugins-repo <dir>] [--owner <github-login>]",
      );
      process.exit(0);
    } else if (!a.startsWith("-") && !version) {
      version = a.replace(/^v/, "");
    } else {
      throw new Error(`Unknown argument: ${a}`);
    }
  }

  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) {
    throw new Error(`Invalid or missing semver version: "${version}". Example: pnpm release 0.1.1`);
  }
  return { version, dryRun, indexOnly, skipIndex, pluginsRepo, owner };
}

function resolveGithubOwner(explicitOwner) {
  if (explicitOwner) return explicitOwner;
  try {
    const login = capture("gh", ["api", "user", "--jq", ".login"]);
    if (login) return login;
  } catch {
    // Fallback to `gh auth status` output
  }
  const status = spawnSync("gh", ["auth", "status"], {
    encoding: "utf8",
    env: childEnv(),
  });
  const combined = `${status.stdout || ""}\n${status.stderr || ""}`;
  const m = combined.match(/account\s+([A-Za-z0-9-]+)\s/);
  if (m && m[1]) return m[1];
  throw new Error(
    "Unable to determine GitHub login. Pass --owner <github-handle> or run `gh auth login`.",
  );
}

function listWorkspacePackageManifests() {
  const packagesDir = path.join(REPO_ROOT, "packages");
  return fs
    .readdirSync(packagesDir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => path.join(packagesDir, d.name, "package.json"))
    .filter((p) => fs.existsSync(p))
    .sort();
}

function assertChangelogHasVersion(version) {
  const changelogPath = path.join(REPO_ROOT, "CHANGELOG.md");
  const content = fs.readFileSync(changelogPath, "utf8");
  const headingRe = new RegExp(`^## \\[${version.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\]`, "m");
  if (!headingRe.test(content)) {
    throw new Error(
      `CHANGELOG.md is missing a "## [${version}]" section. Add release notes before running release.`,
    );
  }
}

function expectedPluginAssets(version) {
  const manifests = listWorkspacePackageManifests();
  const assets = [];
  for (const manifestPath of manifests) {
    const pkg = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    if (typeof pkg.name === "string" && pkg.name.startsWith("@penguinharness/")) {
      const safeFilename = `${pkg.name.replace(/^@/, "").replace(/\//g, "-")}-${version}.tgz`;
      assets.push({
        name: pkg.name,
        assetName: safeFilename,
        url: `https://github.com/${SOURCE_REPO}/releases/download/v${version}/${safeFilename}`,
      });
    }
  }
  return assets;
}

async function waitForGithubRelease(tagName, expectedAssets, expectedSha = "") {
  console.log(
    `\n==> Waiting for GitHub Release ${tagName} (${expectedAssets.length} plugin tarballs)...`,
  );
  const deadline = Date.now() + 15 * 60_000;
  let lastNotice = "";

  while (Date.now() < deadline) {
    try {
      const raw = capture("gh", [
        "release",
        "view",
        tagName,
        "--repo",
        SOURCE_REPO,
        "--json",
        "tagName,url,assets",
      ]);
      const rel = JSON.parse(raw);
      const assetNames = new Set((rel.assets || []).map((a) => a.name));
      const missing = expectedAssets.filter((e) => !assetNames.has(e.assetName));
      if (missing.length === 0) {
        console.log(`Release ready: ${rel.url}`);
        return rel;
      }
      const notice = `Release exists, waiting for assets: ${missing.map((m) => m.assetName).join(", ")}`;
      if (notice !== lastNotice) {
        console.log(`  ${notice}`);
        lastNotice = notice;
      }
    } catch {
      // Check if release.yml workflow for THIS commit failed so we fail fast
      try {
        const runsRaw = capture("gh", [
          "run",
          "list",
          "--repo",
          SOURCE_REPO,
          "--workflow",
          "release.yml",
          "--limit",
          "5",
          "--json",
          "headBranch,headSha,status,conclusion,url",
        ]);
        const runs = JSON.parse(runsRaw);
        const match = runs.find(
          (r) => r.headBranch === tagName && (!expectedSha || r.headSha === expectedSha),
        );
        if (match) {
          if (match.status === "completed" && match.conclusion !== "success") {
            throw new Error(`release.yml failed (${match.conclusion}): ${match.url}`);
          }
          const notice = `release.yml is ${match.status} (${match.url})`;
          if (notice !== lastNotice) {
            console.log(`  ${notice}`);
            lastNotice = notice;
          }
        }
      } catch (err) {
        if (err instanceof Error && err.message.startsWith("release.yml failed")) throw err;
      }
    }
    await sleep(8000);
  }
  throw new Error(`Timed out waiting for GitHub Release ${tagName} assets.`);
}

function tomlQuote(str) {
  return JSON.stringify(String(str));
}

function tomlStringArray(items) {
  return `[ ${items.map((x) => tomlQuote(x)).join(", ")} ]`;
}

function enrichManifestToml(manifestPath, pkgName, owner) {
  const meta = PLUGIN_CATALOG_META[pkgName];
  if (!meta) {
    throw new Error(`Missing PLUGIN_CATALOG_META entry for ${pkgName} in scripts/release.mjs`);
  }
  let text = fs.readFileSync(manifestPath, "utf8");

  // Ensure keywords stays within the index limit (<= 5)
  const kwMatch = text.match(/^keywords\s*=\s*\[([^\]]*)\]/m);
  if (kwMatch) {
    const items = kwMatch[1]
      .split(",")
      .map((s) => s.trim().replace(/^"|"$/g, ""))
      .filter(Boolean)
      .slice(0, 5);
    const replacement = `keywords = ${tomlStringArray(items)}`;
    text = text.replace(/^keywords\s*=\s*\[[^\]]*\]/m, () => replacement);
  }

  // Insert any missing title / title_zh / description_zh independently before keywords/categories
  const missingExtraLines = [];
  if (!/^title\s*=/m.test(text)) {
    missingExtraLines.push(`title = ${tomlQuote(meta.title)}`);
  }
  if (!/^title_zh\s*=/m.test(text)) {
    missingExtraLines.push(`title_zh = ${tomlQuote(meta.title_zh)}`);
  }
  if (!/^description_zh\s*=/m.test(text)) {
    missingExtraLines.push(`description_zh = ${tomlQuote(meta.description_zh)}`);
  }
  if (missingExtraLines.length > 0) {
    const extraBlock = missingExtraLines.join("\n");
    if (/^keywords\s*=/m.test(text)) {
      text = text.replace(/^keywords\s*=/m, () => `${extraBlock}\nkeywords =`);
    } else if (/^categories\s*=/m.test(text)) {
      text = text.replace(/^categories\s*=/m, () => `${extraBlock}\ncategories =`);
    } else {
      text = `${text.trimEnd()}\n${extraBlock}\n`;
    }
  }

  const categoriesLine = `categories = ${tomlStringArray(meta.categories)}`;
  text = text.replace(/^categories\s*=\s*\[[^\]]*\]/m, () => categoriesLine);
  const ownersLine = `owners = ${tomlStringArray([owner])}`;
  text = text.replace(/^owners\s*=\s*\[[^\]]*\]/m, () => ownersLine);
  fs.writeFileSync(manifestPath, text, "utf8");
}

function submitPluginsIndexPr({ version, owner, pluginsRepoDir, expectedAssets }) {
  const ownedTempDir = !pluginsRepoDir;
  const repoDir =
    pluginsRepoDir || fs.mkdtempSync(path.join(os.tmpdir(), "penguin-harness-plugins-release-"));
  const branchName = `ema/v${version}`;

  try {
    console.log(`\n==> Preparing ${PLUGINS_INDEX_REPO} PR on branch ${branchName}...`);
    if (!fs.existsSync(path.join(repoDir, ".git"))) {
      run("git", ["clone", PLUGINS_INDEX_GIT_URL, repoDir], { cwd: os.tmpdir() });
    } else {
      run("git", ["fetch", "origin"], { cwd: repoDir });
    }

    run("git", ["checkout", "-B", branchName, "origin/main"], { cwd: repoDir });
    run("pnpm", ["install", "--frozen-lockfile"], { cwd: repoDir });

    const writtenDirs = [];
    for (const asset of expectedAssets) {
      console.log(`  Generating index entry for ${asset.name}@${version}...`);
      const out = run("pnpm", ["new-entry", asset.url], { cwd: repoDir, inherit: false });
      console.log(out);
      const dirMatch = out.match(/Wrote\s+(\S+?)\/\s+\(/);
      if (!dirMatch) {
        throw new Error(`Failed to parse new-entry output directory for ${asset.name}:\n${out}`);
      }
      const relDir = dirMatch[1];
      const manifestPath = path.join(repoDir, relDir, "manifest.toml");
      enrichManifestToml(manifestPath, asset.name, owner);
      writtenDirs.push(relDir);
    }

    const pkgNames = expectedAssets.map((a) => a.name).join(", ");
    run("git", ["add", ...writtenDirs], { cwd: repoDir });
    run("git", ["commit", "-m", `Add EMA v${version} plugins (${pkgNames})`], { cwd: repoDir });

    console.log("==> Running full penguin-harness-plugins CI verification...");
    run("pnpm", ["format:check"], { cwd: repoDir });
    run("pnpm", ["validate"], {
      cwd: repoDir,
      env: { BASE_REF: "origin/main", PR_AUTHOR: owner },
    });
    run("pnpm", ["check-npm"], {
      cwd: repoDir,
      env: { BASE_REF: "origin/main" },
    });
    run("pnpm", ["build"], { cwd: repoDir });
    run("pnpm", ["check-harness"], { cwd: repoDir });

    run("git", ["push", "-u", "origin", branchName, "--force-with-lease"], { cwd: repoDir });

    // Check if a PR for this branch already exists
    const existingPr = capture("gh", [
      "pr",
      "list",
      "--repo",
      PLUGINS_INDEX_REPO,
      "--head",
      branchName,
      "--state",
      "open",
      "--json",
      "url",
      "--jq",
      ".[0].url // empty",
    ]);
    if (existingPr) {
      console.log(`Updated existing PR: ${existingPr}`);
      return;
    }

    const prTitle = `Add EMA v${version} plugins (${expectedAssets.map((a) => a.name.replace("@penguinharness/", "")).join(", ")})`;
    const prBody = [
      `Registers the v${version} GitHub Release plugin tarballs from [${SOURCE_REPO} v${version}](https://github.com/${SOURCE_REPO}/releases/tag/v${version}):`,
      "",
      ...expectedAssets.map((a) => `- \`${a.name}@${version}\``),
      "",
      "Verified locally with `pnpm format:check`, `pnpm validate`, `pnpm check-npm`, `pnpm build`, and `pnpm check-harness`.",
    ].join("\n");

    run(
      "gh",
      [
        "pr",
        "create",
        "--repo",
        PLUGINS_INDEX_REPO,
        "--base",
        "main",
        "--head",
        branchName,
        "--title",
        prTitle,
        "--body",
        prBody,
      ],
      { cwd: repoDir },
    );
  } finally {
    if (ownedTempDir) {
      fs.rmSync(repoDir, { recursive: true, force: true });
    }
  }
}

async function main() {
  const {
    version,
    dryRun,
    indexOnly,
    skipIndex,
    pluginsRepo,
    owner: explicitOwner,
  } = parseArgs(process.argv);
  const tagName = `v${version}`;
  if (indexOnly && skipIndex) throw new Error("Choose either --index-only or --skip-index.");
  const expectedAssets = expectedPluginAssets(version);

  if (expectedAssets.length === 0) {
    throw new Error("No @penguinharness/* plugin packages found under packages/.");
  }
  const missingCatalog = expectedAssets.filter((a) => !PLUGIN_CATALOG_META[a.name]);
  if (missingCatalog.length > 0) {
    throw new Error(
      `Missing PLUGIN_CATALOG_META entry in scripts/release.mjs for: ${missingCatalog.map((a) => a.name).join(", ")}`,
    );
  }

  if (!indexOnly) assertChangelogHasVersion(version);
  // Return before owner lookup, Git, builds and packing, including in --index-only mode.
  if (dryRun) {
    console.log(`[dry-run] Read-only plan for ${SOURCE_REPO} ${tagName}`);
    if (!indexOnly) console.log(`  Release: ${listWorkspacePackageManifests().length} workspace packages`);
    console.log(`  Plugin index PR: ${skipIndex ? "skipped" : PLUGINS_INDEX_REPO}`);
    for (const asset of expectedAssets) console.log(`  Expected: ${asset.assetName}`);
    console.log("No build, tests, packing, remote checks, Git changes or publishing performed.");
    return;
  }

  const owner = skipIndex ? "" : resolveGithubOwner(explicitOwner);
  if (!indexOnly) {
    const { verifyAllPluginTarballs, verifyZeroNpmPlugins } = await import("./check-packages.mjs");
    console.log(`==> Releasing ${SOURCE_REPO} ${tagName}...`);
    const branch = capture("git", ["branch", "--show-current"]);
    if (!branch) {
      throw new Error("Cannot release from detached HEAD. Checkout a branch first.");
    }

    const dirtyLines = capture("git", ["status", "--porcelain"])
      .split(/\r?\n/)
      .filter(Boolean)
      .filter((line) => line.slice(3).trim() !== "CHANGELOG.md");
    if (dirtyLines.length > 0) {
      throw new Error(
        `Git working tree has uncommitted changes outside CHANGELOG.md:\n${dirtyLines.join("\n")}\nCommit or stash them before running release.`,
      );
    }

    const existingTag = capture("git", ["tag", "-l", tagName]);
    if (existingTag === tagName) {
      throw new Error(
        `Git tag ${tagName} already exists locally. Use --index-only to register its plugins PR.`,
      );
    }
    const remoteTag = capture("git", ["ls-remote", "--tags", "origin", `refs/tags/${tagName}`]);
    if (remoteTag) {
      throw new Error(
        `Git tag ${tagName} already exists on origin. Use --index-only to register its plugins PR.`,
      );
    }

    // 1. Snapshot and bump workspace package versions (restored on failure).
    const manifests = listWorkspacePackageManifests();
    const originalManifests = new Map(
      manifests.map((p) => [p, fs.readFileSync(p, "utf8")]),
    );
    let committed = false;
    try {
      for (const manifestPath of manifests) {
        const pkg = JSON.parse(originalManifests.get(manifestPath));
        if (pkg.version === version) continue;
        pkg.version = version;
        fs.writeFileSync(manifestPath, `${JSON.stringify(pkg, null, 2)}\n`, "utf8");
        console.log(`  Bumped ${path.relative(REPO_ROOT, manifestPath)} -> ${version}`);
      }

      // 2. Full build, typecheck, test (under TZ=UTC to match GitHub Actions), and governance checks
      console.log("\n==> Running build, typecheck, test (TZ=UTC), and governance checks...");
      run("pnpm", ["build"]);
      run("pnpm", ["typecheck"]);
      run("pnpm", ["test"], { env: { TZ: "UTC" } });
      run("pnpm", ["check:governance"]);

      // 2b. Verify zero-npm direct-install eligibility for every @penguinharness/* plugin
      verifyZeroNpmPlugins(REPO_ROOT);
      console.log("  Verified all @penguinharness/* plugins satisfy zero-npm direct-install rules.");

      // 2c. Check all entries and verify the service codecs and Studio UI in their own packages.
      const packedPlugins = verifyAllPluginTarballs(REPO_ROOT, childEnv());
      console.log(
        `  Verified ${packedPlugins.length} plugin tarballs (zero workspace: leaks, all entries, use-ema codecs and ema-studio UI present).`,
      );

      // 3. Commit, tag, and atomically push branch + tag
      run("git", ["add", "CHANGELOG.md", ...manifests.map((p) => path.relative(REPO_ROOT, p))]);
      const diffStatus = capture("git", ["diff", "--cached", "--name-only"]);
      if (diffStatus) {
        run("git", ["commit", "-m", `release(${tagName}): bump workspace packages and changelog`]);
      }
      committed = true;
      run("git", ["tag", "-a", tagName, "-m", `EverMemoryArchive ${tagName}`]);
      run("git", ["push", "--atomic", "origin", branch, tagName]);
      console.log(`\nAtomically pushed branch ${branch} and tag ${tagName}.`);
    } finally {
      if (!committed) {
        for (const [manifestPath, content] of originalManifests.entries()) {
          fs.writeFileSync(manifestPath, content, "utf8");
        }
      }
    }
  }

  if (skipIndex) {
    console.log("Skipped penguin-harness-plugins PR (--skip-index).");
    return;
  }

  let expectedSha = "";
  try {
    expectedSha = capture("git", ["rev-list", "-n", "1", tagName]);
  } catch {
    expectedSha = "";
  }
  await waitForGithubRelease(tagName, expectedAssets, expectedSha);
  submitPluginsIndexPr({
    version,
    owner,
    pluginsRepoDir: pluginsRepo,
    expectedAssets,
  });
  console.log(`\nDone! ${tagName} released and plugin index PR submitted.`);
}

main().catch((err) => {
  console.error(`\nRelease failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
