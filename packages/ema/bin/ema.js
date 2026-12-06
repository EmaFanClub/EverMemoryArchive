#!/usr/bin/env node
/**
 * Thin launcher for the EMA CLI (`@prism-shadow/EverMemoryArchive`).
 * All command dispatch lives in TypeScript at `src/cli.ts` (`runEmaCli`).
 */

import { runEmaCli } from "../dist/cli.js";

runEmaCli(process.argv.slice(2)).catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
