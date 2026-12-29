import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

const hour = 3_600_000;
type Read<T> = (db: DatabaseSync) => T;

function regularFile(file: string) {
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (stat && !stat.isFile()) throw Error("Invalid shelf file");
  return stat;
}

function readExisting<T>(file: string, read: Read<T>) {
  if (!regularFile(file)) return;
  const db = new DatabaseSync(file, { readOnly: true, timeout: 120 });
  try {
    db.exec("BEGIN");
    return read(db);
  } finally {
    db.close();
  }
}

export function readPlaces<T>(dir: string, read: Read<T>) {
  return readExisting(join(dir, "places.sqlite"), read);
}

/** One synchronous transaction; fetching or opening external content never runs under this lock. */
export function writePlaces<T>(dir: string, change: Read<T>, timeout = 1500): T {
  const file = join(dir, "places.sqlite");
  const existing = regularFile(file);
  const db = new DatabaseSync(file, { timeout });
  try {
    // An aborted legacy page import must not strand a new shelf without its directions
    // table. Never recreate missing directions in an established database (lost pauses).
    if (!existing) db.exec(`CREATE TABLE IF NOT EXISTS directions(scope TEXT, k TEXT, name TEXT NOT NULL,
      state TEXT NOT NULL, topic TEXT NOT NULL, updated INTEGER NOT NULL, PRIMARY KEY(scope,k))`);
    db.exec(`BEGIN IMMEDIATE;
      SELECT scope,k,name,state,topic,updated FROM directions LIMIT 0;
      CREATE TABLE IF NOT EXISTS shelf(source TEXT PRIMARY KEY, checked INTEGER NOT NULL, items TEXT NOT NULL)`);
    const result = change(db);
    db.exec("COMMIT");
    return result;
  } finally {
    db.close(); // Also rolls back an interrupted change, including any first-time import.
  }
}

function hasTable(db: DatabaseSync, name: string) {
  return !!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(name);
}

type Shelf = { checked: number; items: unknown[] };

export function readShelfSources(dir: string, keys: readonly string[]) {
  const sources = new Map<string, Shelf>();
  if (!keys.length) return sources;
  readPlaces(dir, db => {
    if (!hasTable(db, "shelf")) return;
    const source = db.prepare("SELECT checked,items FROM shelf WHERE source=?");
    for (const key of keys) {
      const row = source.get(key);
      if (row) sources.set(key, { checked: Number(row.checked), items: JSON.parse(String(row.items)) });
    }
  });
  // Even an empty SQL row takes precedence over that source's obsolete file.
  for (const key of keys) {
    if (sources.has(key) || !/^(bili|[0-9a-f]{18})$/.test(key)) continue;
    try {
      const file = join(dir, "public-shelf-" + key + ".json");
      const stat = regularFile(file);
      if (stat && stat.size <= 128 * 1024) sources.set(key, JSON.parse(readFileSync(file, "utf8")));
    } catch { /* Broken legacy cache is replaceable, unlike the directions database. */ }
  }
  return sources;
}

export function saveShelfSource(dir: string, key: string, data: Shelf) {
  writePlaces(dir, db => {
    const saved = db.prepare(`INSERT INTO shelf VALUES(?,?,?) ON CONFLICT(source) DO UPDATE SET
      checked=excluded.checked,items=excluded.items WHERE excluded.checked>=shelf.checked`)
      .run(key, data.checked, JSON.stringify(data.items.slice(0, 24)));
    if (!saved.changes) throw Error("A newer shelf refresh has already committed");
    db.prepare("UPDATE shelf SET items='[]' WHERE checked<? AND items<>'[]'").run(data.checked - 72 * hour);
  }, 120);
}

type Prior = { at: number; link: "byline" | "section" | "revisit" };
type Page = { item: string; at: number; offered: number; via: Prior["link"] | null; prior: number | null };

// The table itself marks takeover. An empty table still owns the history after
// expiry; never merge old rows back in, or set an already consumed lead free.
function changePages(dir: string, change: Read<void>) {
  writePlaces(dir, db => {
    if (!hasTable(db, "pages")) {
      db.exec(`CREATE TABLE pages(
        route TEXT NOT NULL CHECK(length(route)=64 AND route NOT GLOB '*[^0-9a-f]*'),
        item TEXT NOT NULL CHECK(length(item)=64 AND item NOT GLOB '*[^0-9a-f]*'),
        at INTEGER NOT NULL, offered INTEGER NOT NULL CHECK(offered IN (0,1)),
        via TEXT CHECK(via IN ('byline','section','revisit')), prior INTEGER,
        PRIMARY KEY(route,item,at)) STRICT;
        CREATE INDEX pages_time ON pages(at)`);
      readExisting(join(dir, "reading.sqlite"), old => {
        const copy = db.prepare("INSERT INTO pages(rowid,route,item,at,offered,via,prior) VALUES(?,?,?,?,?,?,?)");
        for (const row of old.prepare("SELECT rowid,route,item,at,offered,via,prior FROM pages").iterate())
          copy.run(row.rowid, row.route, row.item, row.at, row.offered, row.via, row.prior);
      });
    }
    change(db);
  }, 120);
}

/** Without a lower bound, return only the last opening per item (up to eight). */
export function readPageReceipts(dir: string, route: string, now: number, since?: number): Page[] {
  const read = (db: DatabaseSync) => {
    const query = since !== undefined
      ? "SELECT item,at,offered,via,prior FROM pages WHERE route=? AND at BETWEEN ? AND ? ORDER BY at,rowid"
      : `SELECT item,at,offered,via,prior FROM (
           SELECT rowid,*,row_number() OVER (PARTITION BY item ORDER BY at DESC,rowid DESC) AS n
           FROM pages WHERE route=? AND at BETWEEN ? AND ?
         ) WHERE n=1 ORDER BY at DESC,rowid DESC LIMIT 8`;
    return db.prepare(query).all(route, since ?? now - 48 * hour, now) as Page[];
  };
  return readPlaces(dir, db => hasTable(db, "pages") ? read(db) : undefined)
    ?? readExisting(join(dir, "reading.sqlite"), read) ?? [];
}

export function recordPageReceipt(dir: string, route: string, item: string, at: number, prior?: Prior) {
  changePages(dir, db => {
    const via = prior?.link ?? null, previous = prior?.at ?? null;
    const saved = db.prepare(`INSERT INTO pages VALUES(?,?,?,
      ? OR EXISTS(SELECT 1 FROM pages WHERE route=? AND item=? AND at BETWEEN ? AND ?),?,?)
      ON CONFLICT(route,item,at) DO NOTHING`).run(
      route, item, at, Number(!!prior), route, item, at - 72 * hour, at, via, previous,
    );
    if (!saved.changes && !db.prepare(
      "SELECT 1 FROM pages WHERE route=? AND item=? AND at=? AND via IS ? AND prior IS ?",
    ).get(route, item, at, via, previous)) throw Error("Conflicting page receipt");
    db.prepare(`DELETE FROM pages WHERE at < ? OR rowid IN (
      SELECT rowid FROM pages ORDER BY at DESC,rowid DESC LIMIT -1 OFFSET 6000)`).run(at - 90 * 24 * hour);
  });
}

export function consumePageLead(dir: string, route: string, item: string) {
  changePages(dir, db => {
    db.prepare("UPDATE pages SET offered=1 WHERE route=? AND item=? AND offered=0").run(route, item);
  });
}
