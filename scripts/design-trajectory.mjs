#!/usr/bin/env node
// Build the single public EMA design page. The ledger contains editorial
// records, never automatically collected conversations or live actor data.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { Script } from "node:vm";
import { ledger, publicRecords, verifySymbols } from "./design-trajectory/ledger.mjs";

const root = path.resolve(import.meta.dirname, "..");
const read = file => fs.readFileSync(path.join(root, file), "utf8").replaceAll("\r\n", "\n");
const topics = { world: "World", perception: "感知", attention: "注意力", actor: "Actor Session", memory: "记忆", maintain: "Reference" };
const book = ledger(root, read);
verifySymbols(root, book.symbols);
const times = new Map();
for (const event of book.events) {
  if (!Object.hasOwn(topics, event.path)) throw Error("Unlisted topic: " + event.path);
  if (event.clock !== "git") continue;
  if (!times.has(event.sha)) times.set(event.sha, Date.parse(execFileSync("git",
    ["show", "-s", "--format=%cI", event.sha], { cwd: root, encoding: "utf8" }).trim()));
  if (times.get(event.sha) !== Date.parse(event.at)) throw Error("Wrong commit time: " + event.id);
}

const { events, symbols } = publicRecords(book);
const data = JSON.stringify({ topics, events, symbols }).replaceAll("<", "\\u003c");
const template = read("scripts/design-trajectory/reader.html");
if (template.split("{{DATA}}").length !== 2) throw Error("Expected exactly one data slot");
const html = template.replace("{{DATA}}", () => data);
new Script(html.split("<script>")[1].split("</script>")[0], { filename: "design-reader.js" });
const file = path.join(root, "dist/ema/design-trajactory/index.html");
const [mode] = process.argv.slice(2);
if (mode === "--check") {
  if (!fs.readFileSync(file).equals(Buffer.from(html))) throw Error("Stale design page");
} else if (!mode) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, html);
} else throw Error("Usage: node scripts/design-trajectory.mjs [--check]");
console.log("EMA design · %d events · %d Git revisions · %d references · sha256 %s",
  events.length, times.size, Object.keys(symbols).length, createHash("sha256").update(html).digest("hex"));
