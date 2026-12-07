#!/usr/bin/env node
/**
 * Standalone headless CLI for `@penguinharness/ema-world-qqbot`.
 */

import { runQQBotCli } from "../dist/index.js";

const [subcommand, ...rest] = process.argv.slice(2);
runQQBotCli(subcommand, rest).catch((err) => {
  console.error("Fatal error:", err instanceof Error ? err.message : String(err));
  process.exit(1);
});
