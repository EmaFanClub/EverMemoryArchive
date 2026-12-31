#!/usr/bin/env node
import { runEmaCli } from "./index.js";

runEmaCli(process.argv.slice(2)).catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
