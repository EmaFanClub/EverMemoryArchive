#!/usr/bin/env node
// Local blind review. The manifest contains only synthetic cases; do not embed private profiles.
import { readFileSync } from "node:fs";
import { randomInt } from "node:crypto";

const file = process.argv[2];
if (!file) throw new Error("Usage: node scripts/dialogue-review.mjs <lab.json> > comparison.html");
const data = JSON.parse(readFileSync(file, "utf8"));
if (data.mode !== "synthetic-live" || !data.cases?.length)
  throw new Error("Run the synthetic lab with --live first.");
const reverse = data.cases.map((_, i) => i % 2);
for (let i = reverse.length - 1; i > 0; i--) {
  const j = randomInt(i + 1);
  [reverse[i], reverse[j]] = [reverse[j], reverse[i]];
}
for (const [i, trial] of data.cases.entries()) {
  if (
    trial.variants.length !== 2 ||
    new Set(trial.variants.map((v) => v.dialogue)).size !== 2 ||
    trial.variants.some((v) => !Array.isArray(v.messages) || !Array.isArray(v.actions))
  )
    throw new Error("Incomplete pair: " + trial.key);
  if (reverse[i]) trial.variants.reverse();
}
const template = readFileSync(new URL("./dialogue-review.html", import.meta.url), "utf8");
const json = JSON.stringify(data)
  .replaceAll("<", "\\u003c")
  .replaceAll(">", "\\u003e")
  .replaceAll("&", "\\u0026");
process.stdout.write(template.replace("<!--EMA_PAIRS-->", () => json));
