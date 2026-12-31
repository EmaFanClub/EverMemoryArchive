import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { createPublisher } from "../server/build.mjs";

test("Node: ESM compatibility entries and TS consumers use the same modules", async () => {
  for (const path of [
    "rig/actor-runtime",
    "client/frame-runtime",
    "scene/pose-frame",
    "rig/attention",
    "rig/locomotion",
    "rig/body-layers",
    "rig/walking",
    "rig/math",
    "rig/entry",
  ]) {
    const facade = await import("../" + path + ".mjs");
    const implementation = await import("../" + path + ".ts");
    assert.deepEqual(Object.keys(facade), Object.keys(implementation), path);
    for (const key of Object.keys(facade))
      assert.equal(facade[key], implementation[key], path + ":" + key);
  }
});

test("publisher tracks TS implementation edits, keeps last build on syntax error, outputs ESM", async (t) => {
  const temp = tmpdir();
  const root = mkdtempSync(join(temp, "ema-ts-"));
  t.after(() => {
    if (dirname(root) === temp) rmSync(root, { recursive: true, force: true });
  });
  for (const sub of ["rig", "scene", "client"]) mkdirSync(join(root, sub));
  const put = (name, value) => writeFileSync(join(root, name), value);
  put("client/index.html", "<!doctype html>");
  put("client/room.css", "canvas{display:block}");
  put("client/tuning.json", "{}");
  for (const entry of ["client/camera", "client/boot", "scene/entry"])
    put(entry + ".mjs", "export {}");
  put("rig/entry.mjs", 'export { slot } from "./actor.ts";');
  put("rig/actor.ts", "export const slot: 0 | 1 = 0;");
  const publisher = createPublisher({ root });
  const first = await publisher.scan();
  const key = "rig.mjs?v=" + first.revs["rig.mjs"];
  const buffer = publisher.get(key);
  assert.match(buffer.toString(), /slot = 0/);
  put("rig/actor.ts", "export const slot: 0 | 1 = ;");
  await assert.rejects(publisher.scan());
  assert.equal(publisher.get("rig.mjs"), buffer);
  put("rig/actor.ts", "export const slot: 0 | 1 = 1; // replacement");
  const next = await publisher.scan();
  assert.notEqual(first.revs["rig.mjs"], next.revs["rig.mjs"]);
  assert.equal(first.revs["behavior.mjs"], next.revs["behavior.mjs"]);
  assert.equal(publisher.get(key), buffer);
  assert.equal(publisher.get("actor.ts"), undefined);
  assert.match(publisher.get("rig.mjs").toString(), /slot = 1/);
});
