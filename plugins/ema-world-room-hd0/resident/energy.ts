import { DatabaseSync, type StatementSync } from "node:sqlite";
import { join } from "node:path";
import { lstatSync } from "node:fs";
import { pathToFileURL } from "node:url";

// The paired camera uses the resident's existing allowance, not Penguin's ledger.
export const CNY = 100_000_000;
export const CAP = 30 * CNY;
export const day = (t: number) => new Date((t + 28800) * 1000).toISOString().slice(0, 10);
export const midnight = (t: number) => (Math.floor((t + 28800) / 86400) + 1) * 86400 - 28800;
type Usage = { cache_write: number; cache_read: number; output: number };
export function price({ cache_write: i, cache_read: c, output: o }: Usage) {
  const cost = i * 80 + c * 4 + o * 400;
  if (![i,c,o,cost].every(x => Number.isSafeInteger(x) && x >= 0) || !cost) throw Error("usage");
  return cost;
}
export const HOLD = price({ cache_write: 65536, cache_read: 0, output: 4096 });

export class Energy {
  readonly cap = CAP;
  readonly db: DatabaseSync;
  private readonly total: StatementSync;
  private readonly charge: StatementSync;

  constructor(home: string) {
    const path = join(home, "energy.sqlite");
    const file = lstatSync(path, { throwIfNoEntry: false });
    if (!file?.isFile() || file.nlink !== 1) throw Error("invalid ledger");
    // An optional exposure cannot create a missing database or provision a new allowance.
    this.db = new DatabaseSync(pathToFileURL(path).href + "?mode=rw");
    try {
      this.db.exec("PRAGMA busy_timeout=250; PRAGMA synchronous=FULL;");
      this.total = this.db.prepare("SELECT coalesce(sum(cost),0) AS cost FROM meals WHERE d=?");
      this.charge = this.db.prepare("UPDATE meals SET confirmed=1,cost=?,uncached=?,cached=?,out=? WHERE id=? AND confirmed=0");
    } catch (e) { this.close(); throw e; }
  }

  hold(now: number) {
    if (midnight(now) - now < 55) return null;
    const d = day(now);
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const cost = this.total.get(d)?.cost;
      if (typeof cost !== "number") throw Error("invalid ledger");
      const id = cost + HOLD > this.cap ? null :
        this.db.prepare("INSERT INTO meals(d,at,cost) VALUES (?,?,?)").run(d, Math.floor(now), HOLD).lastInsertRowid;
      this.db.exec("COMMIT");
      return id;
    } catch (e) { this.db.exec("ROLLBACK"); throw e; }
  }

  settle(id: number | bigint, usage: Usage) {
    const result = this.charge.run(price(usage), usage.cache_write, usage.cache_read, usage.output, id);
    if (result.changes !== 1) throw Error("already accounted");
  }

  close() { this.db.close(); }
}
