import { createHash } from "node:crypto";
import { lstat, readFile, readdir } from "node:fs/promises";
import path from "node:path";

const root = process.cwd();
const failures = [];
const allowedRootMarkdown = new Set([
  "AGENTS.md",
  "EMA_PRODUCT_DEVELOPMENT_PLAN.md",
  "README.md",
  "CHANGELOG.md",
]);
const registryPath = "docs/project/document-registry.json";
const requiredPaths = [
  "EMA_PRODUCT_DEVELOPMENT_PLAN.md",
  "docs/project/STATUS.md",
  "docs/project/INDEX.md",
  "docs/project/GOVERNANCE.md",
  registryPath,
  "docs/archive/completed",
  "docs/archive/superseded",
  "docs/operations",
  "docs/contracts",
];

const abs = (value) => path.join(root, value);
const fail = (message) => failures.push(message);

async function exists(value) {
  try {
    await lstat(abs(value));
    return true;
  } catch {
    return false;
  }
}

async function walk(dir) {
  const result = [];
  for (const item of await readdir(abs(dir), { withFileTypes: true })) {
    const relative = path.posix.join(dir, item.name);
    if (item.isDirectory()) result.push(...(await walk(relative)));
    else result.push(relative);
  }
  return result;
}

for (const required of requiredPaths) {
  if (!(await exists(required))) fail(`missing required path: ${required}`);
}

for (const item of await readdir(root, { withFileTypes: true })) {
  if (!item.isFile() || !/\.mdx?$/i.test(item.name)) continue;
  if (!allowedRootMarkdown.has(item.name)) {
    fail(`unexpected root Markdown document: ${item.name}`);
  }
  const stat = await lstat(abs(item.name));
  if (stat.isSymbolicLink()) fail(`root document must not be a symlink: ${item.name}`);
}
for (const expected of allowedRootMarkdown) {
  if (!(await exists(expected))) fail(`missing allowed root document: ${expected}`);
}

if (await exists("docs/archive/superseded-development-plans")) {
  fail("obsolete archive directory still exists: docs/archive/superseded-development-plans");
}

let registry;
try {
  registry = JSON.parse(await readFile(abs(registryPath), "utf8"));
} catch (error) {
  fail(`cannot parse ${registryPath}: ${error.message}`);
  registry = { entries: [] };
}

const validStatuses = new Set([
  "canonical",
  "active",
  "living",
  "reference",
  "completed",
  "superseded",
]);
const seen = new Set();
let canonicalCount = 0;
for (const entry of registry.entries ?? []) {
  if (!entry.path || seen.has(entry.path)) {
    fail(`missing or duplicate registry path: ${entry.path ?? "<empty>"}`);
    continue;
  }
  seen.add(entry.path);
  if (!validStatuses.has(entry.status)) fail(`invalid status for ${entry.path}: ${entry.status}`);
  if (!(await exists(entry.path))) fail(`registry path does not exist: ${entry.path}`);
  if (entry.status === "canonical") canonicalCount += 1;
  const expectedPrefix = {
    canonical: "EMA_PRODUCT_DEVELOPMENT_PLAN.md",
    completed: "docs/archive/completed/",
    superseded: "docs/archive/superseded/",
    living: "docs/operations/",
  }[entry.status];
  if (expectedPrefix) {
    const valid = entry.status === "canonical"
      ? entry.path === expectedPrefix
      : entry.path.startsWith(expectedPrefix);
    if (!valid) fail(`status/path mismatch for ${entry.path}: ${entry.status}`);
  }
  if (entry.status === "active") {
    const activeArchiveReadmes = new Set([
      "docs/archive/completed/README.md",
      "docs/archive/superseded/README.md",
    ]);
    const valid = entry.path.startsWith("docs/project/")
      || entry.path.startsWith("docs/contracts/")
      || activeArchiveReadmes.has(entry.path);
    if (!valid) fail(`status/path mismatch for ${entry.path}: active`);
  }
  if (entry.status === "superseded") {
    if (!entry.supersededBy || !(await exists(entry.supersededBy))) {
      fail(`superseded entry lacks a valid replacement: ${entry.path}`);
    }
  }
  if (["completed", "superseded"].includes(entry.status)) {
    if (!entry.sha256) {
      fail(`frozen archive entry lacks sha256: ${entry.path}`);
    } else if (await exists(entry.path)) {
      const digest = createHash("sha256")
        .update(await readFile(abs(entry.path)))
        .digest("hex");
      if (digest !== entry.sha256) fail(`archive hash mismatch: ${entry.path}`);
    }
  }
}
if (canonicalCount !== 1) fail(`expected exactly one canonical plan, found ${canonicalCount}`);
if (registry.canonicalPlan !== "EMA_PRODUCT_DEVELOPMENT_PLAN.md") {
  fail(`unexpected canonicalPlan: ${registry.canonicalPlan}`);
}

for (const dir of [
  "docs/project",
  "docs/contracts",
  "docs/operations",
  "docs/archive/completed",
  "docs/archive/superseded",
]) {
  if (!(await exists(dir))) continue;
  for (const file of await walk(dir)) {
    if (!/\.md$/i.test(file)) continue;
    if (!seen.has(file)) fail(`governed Markdown missing from registry: ${file}`);
  }
}

const stalePaths = [
  "docs/archive/superseded-development-plans/",
];
for (const file of [
  "EMA_PRODUCT_DEVELOPMENT_PLAN.md",
  "docs/project/STATUS.md",
  "docs/project/INDEX.md",
  "docs/project/GOVERNANCE.md",
  "docs/index.md",
]) {
  if (!(await exists(file))) continue;
  const text = await readFile(abs(file), "utf8");
  for (const stale of stalePaths) {
    if (text.includes(stale)) fail(`stale path reference '${stale}' in ${file}`);
  }
}

if (failures.length) {
  console.error("Document governance check failed:");
  for (const failure of failures) console.error(`- ${failure}`);
  process.exit(1);
}
console.log(`Document governance check passed (${seen.size} registered documents).`);
