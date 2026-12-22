import "./resolve.mjs";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after } from "node:test";

export async function fixture({home, now = 1797696200, clock = () => now, book,
    brain = () => { throw Error("unexpected decision"); }, ...options} = {}) {
  const { Life } = await import("../life/service.mjs");
  const { fixtureBook } = await import("../life/reading.mjs");
  if (!home) {
    const dir = mkdtempSync(join(tmpdir(),"ema-native-life-"));
    after(() => rmSync(dir, {force:true, recursive:true}));
    home = dir;
  }
  return Life.open(home, now, { book: book ?? fixtureBook(), clock, brain, ...options });
}
