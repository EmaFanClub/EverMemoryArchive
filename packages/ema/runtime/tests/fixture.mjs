import "./resolve.mjs";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after } from "node:test";

export async function fixture({home, now = 1797696200, clock = () => now, book,
    observe = () => { throw Error("unexpected observation"); }, ...options} = {}) {
  const { openActor } = await import("./offline.mjs");
  const { fixtureBook } = await import("../hd0/reading.mjs");
  if (!home) {
    const dir = mkdtempSync(join(tmpdir(),"ema-actor-"));
    after(() => rmSync(dir, {force:true, recursive:true}));
    home = dir;
  }
  return openActor(home, now, { book: book ?? fixtureBook(), clock, observe, ...options });
}
