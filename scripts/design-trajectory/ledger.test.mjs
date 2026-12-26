import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { ledger, publicRecords, verifySymbols } from "./ledger.mjs";

const root = path.resolve(import.meta.dirname, "../..");
// Read the append-only ledger. All mutations are to the in-memory test input.
function load(edit) {
  return ledger(root, file => {
    const batch = JSON.parse(fs.readFileSync(path.join(root, file), "utf8"));
    if (batch.base) edit?.(batch.events[0]);
    return JSON.stringify(batch);
  });
}

test("the public graph retains cross-version coordinates, not source or unrelated metadata", () => {
  const book = load();
  verifySymbols(root, book.symbols);
  const ref = book.symbols.get("actor-view");
  const preview = book.events.find(e => e.id === "coherent-preview");
  preview.internal = ref.internal = "unpublished";
  preview.from[0].push("unpublished");
  book.symbols.set("unused", { ...ref, symbol:"unpublished" });
  const publicCopy = publicRecords(book);
  const event = publicCopy.events.find(e => e.id === preview.id);
  assert.deepEqual(event.from[0], ["broken-preview", "把实时阅读和提交校验分开"]);
  assert.notEqual(event.sha, ref.rev);
  assert.equal(publicCopy.symbols["actor-view"].rev, ref.rev);
  assert.doesNotMatch(JSON.stringify(publicCopy), /unpublished|"(?:blob|marker|lines)":/);
  ref.blob = "0".repeat(40);
  assert.throws(() => verifySymbols(root, new Map([["actor-view", ref]])), /source drift/);
});

test("missing parents, unpinned references and ambiguous times stop the build", () => {
  assert.throws(() => load(e => e.from = [["missing", "不存在的前因"]]), /trajectory edge/);
  assert.throws(() => load(e => e.symbols = ["missing"]), /trajectory symbol/);
  assert.throws(() => load(e => e.at = "2026-12-26T11:19:23"), /trajectory event/);
});
