#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const run = (cmd, args) => {
  execFileSync(cmd, args, { cwd: root, stdio: "inherit" });
};

run("pnpm", ["build"]);
run("pnpm", ["typecheck"]);
run("pnpm", ["--filter", "@prism-shadow/EverMemoryArchive", "test", "--", "--run"]);
run("pnpm", ["--filter", "@local/ema-beta", "test", "--", "--run"]);
run("penguin", ["plugin", "install", "./packages/use-ema", "--overwrite", "--project-id", "default_project"]);
run("penguin", ["plugin", "install", "./packages/ema-persona-atori", "--overwrite", "--project-id", "default_project"]);
run("penguin", ["agent", "plugin", "add", "ema-beta", "--agent-id", "ema_beta_agent", "--project-id", "default_project"]);
