import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, it, onTestFinished } from "vitest";
import { placePlan } from "../src/activities/places.js";
import {
  consumePageLead, readPageReceipts, readPlaces, readShelfSources, recordPageReceipt,
  saveShelfSource, writePlaces,
} from "../src/activities/shelf-store.js";

const route = "a".repeat(64), first = "b".repeat(64), second = "c".repeat(64);
const now = 1_770_000_000_000, hour = 3_600_000;
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "ema-shelf-"));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  return { dir, old: join(dir, "reading.sqlite"), db: join(dir, "places.sqlite") };
}

it("uses old source files only until each source has a row, including a vacant one", () => {
  const { dir, db } = fixture();
  const legacy = join(dir, "public-shelf-bili.json");
  const cache = { checked: now, items: [{ title: "old" }] };
  writeFileSync(legacy, JSON.stringify(cache));
  const read = () => readShelfSources(dir, ["bili", "abcdef123456abcdef"]);
  expect(read().get("bili")).toEqual(cache);
  expect(readPageReceipts(dir, route, now)).toEqual([]);
  expect(existsSync(db)).toBe(false);
  saveShelfSource(dir, "bili", { checked: now + 1, items: [{ title: "new" }] });
  expect(() => saveShelfSource(dir, "bili", cache)).toThrow();
  expect(read().get("bili")?.items).toEqual([{ title: "new" }]);
  saveShelfSource(dir, "abcdef123456abcdef", { ...cache, checked: now + 73 * hour });
  expect(read().get("bili")?.items).toEqual([]);
  expect(JSON.parse(readFileSync(legacy, "utf8"))).toEqual(cache);
});

it("takes over all old page receipts once, preserving ties, scope, expiry and directions", () => {
  const { dir, old, db } = fixture();
  const previous = new DatabaseSync(old);
  try {
    previous.exec(`CREATE TABLE pages(route TEXT,item TEXT,at INTEGER,offered INTEGER,via TEXT,prior INTEGER,
      PRIMARY KEY(route,item,at))`);
    const insert = previous.prepare("INSERT INTO pages VALUES(?,?,?,0,NULL,NULL)");
    insert.run(route, first, now);
    insert.run(route, second, now);
    insert.run(second, first, now);
  } finally { previous.close(); }
  const bytes = readFileSync(old);
  expect(readPageReceipts(dir, route, now).map(p => p.item)).toEqual([second, first]);
  expect(existsSync(db)).toBe(false);
  writePlaces(dir, sql => sql.prepare("INSERT INTO directions VALUES(?, 'k','site','pause','',?)").run(route, now));
  expect(readPageReceipts(dir, route, now)).toHaveLength(2);
  consumePageLead(dir, route, second);
  expect(readPageReceipts(dir, route, now)[0].offered).toBe(1);
  expect(readPageReceipts(dir, second, now)).toHaveLength(1);
  for (let i = 0; i < 2; i++) recordPageReceipt(dir, route, first, now + 1, { at: now, link: "revisit" });
  expect(() => recordPageReceipt(dir, route, first, now + 1, { at: now, link: "section" })).toThrow();
  expect(readPageReceipts(dir, route, now + 1, 0)).toHaveLength(3);
  expect(readPageReceipts(dir, route, now + 1)[0]).toMatchObject({ offered: 1, via: "revisit", prior: now });
  recordPageReceipt(dir, second, first, now + 91 * 24 * hour);
  expect(readPageReceipts(dir, route, now, 0)).toEqual([]);
  expect(readPlaces(dir, sql => sql.prepare("SELECT state FROM directions").get())).toEqual({ state: "pause" });
  expect(readFileSync(old)).toEqual(bytes);
});

it("does not publish a partial page import or silently discard conflicting receipts", () => {
  const { dir, old } = fixture();
  saveShelfSource(dir, "bili", { checked: now, items: [] });
  const previous = new DatabaseSync(old);
  try {
    previous.exec("CREATE TABLE pages(route,item,at,offered,via,prior)");
    const insert = previous.prepare("INSERT INTO pages VALUES(?,?,?,?,NULL,NULL)");
    for (const offered of [0, 1]) insert.run(route, first, now, offered);
  } finally { previous.close(); }
  expect(() => recordPageReceipt(dir, route, second, now + 1)).toThrow(/UNIQUE/);
  expect(readPlaces(dir, sql => sql.prepare("SELECT 1 FROM sqlite_schema WHERE name='pages'").get())).toBeUndefined();
  expect(readShelfSources(dir, ["bili"]).get("bili")?.checked).toBe(now);
  expect(readPageReceipts(dir, route, now, 0)).toHaveLength(2);
});

it("keeps configured sources usable after a broken first page import, without repairing a damaged grant", () => {
  const { dir, old, db } = fixture();
  const pin = { world: "test", channelId: "room", scope: "room", publicShelf: true, interests: {
    topics: [], bilibiliEnabled: true,
  } };
  writeFileSync(old, "bad");
  expect(() => recordPageReceipt(dir, route, first, now)).toThrow();
  expect(placePlan(dir, pin).providers.map(p => p.key)).toEqual(["bili"]);
  expect(() => readPageReceipts(dir, route, now)).toThrow();
  const broken = new DatabaseSync(db);
  try { broken.exec("DROP TABLE directions"); } finally { broken.close(); }
  expect(() => saveShelfSource(dir, "bili", { checked: now, items: [] })).toThrow();
  expect(() => placePlan(dir, pin)).toThrow();
});
