import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after } from "node:test";

// Subscribe only for tests with an open Room; a viewer affects the heartbeat.
export function watch(resident,monitor=true) {
  let latest;
  resident.watch(frame => { latest=frame; },monitor);
  return () => latest;
}

export function save(path, data) {
  writeFileSync(path, JSON.stringify(data), { mode: 0o600 });
}

export function fixtureHome() {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(),"ema-actor-")));
  after(() => rmSync(dir, {force:true, recursive:true}));
  return dir;
}

export async function fixture({home, now = 1797696200, clock = () => now, book,
    observe = () => { throw Error("unexpected observation"); }, ...options} = {}) {
  const { openResident } = await import("./offline.mjs");
  const { fixtureBook } = await import("../runtime/reading.mjs");
  return openResident(home ?? fixtureHome(), now, { book: book ?? fixtureBook(), clock, observe, ...options });
}
