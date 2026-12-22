import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { lstatSync } from "node:fs";
import { pathToFileURL } from "node:url";

// This is the meter for an existing resident database, not a replacement
// for Penguin's ledger. It retains the original columns and integer units.
export const CNY = 100_000_000;
export const CAP = 30*CNY;
export const day = t => new Date((t+28800)*1000).toISOString().slice(0,10);
export const midnight = t => (Math.floor((t+28800)/86400)+1)*86400-28800;
export function price({cache_write:i,cache_read:c,output:o}) {
  const cost = i*80+c*4+o*400;
  if (![i,c,o,cost].every(x=>Number.isSafeInteger(x) && x>=0) || !cost) throw Error("usage");
  return cost;
}
export const HOLD = price({cache_write:65536,cache_read:0,output:4096});

export class Energy {
  constructor(home,{existing=false}={}) {
    const path=join(home,"energy.sqlite");
    const file=lstatSync(path,{throwIfNoEntry:false});
    if ((existing && !file) || (file && (!file.isFile() || file.nlink!==1))) throw Error("invalid ledger");
    this.cap=CAP;
    this.ceiling=Math.ceil(HOLD/CNY*1000)/1000;
    // Only the resident provisions a ledger. A secondary client must not
    // create a fresh allowance if the file disappears or has no schema.
    this.db=new DatabaseSync(existing ? pathToFileURL(path).href+"?mode=rw" : path);
    try {
      // A synchronous optional exposure must not stall the entire chat host.
      this.db.exec("PRAGMA busy_timeout="+(existing?250:5000)+"; PRAGMA synchronous=FULL;");
      if (!existing) this.db.exec(
        "CREATE TABLE IF NOT EXISTS meals(id INTEGER PRIMARY KEY,d TEXT,at INTEGER,cost INTEGER,confirmed INTEGER DEFAULT 0,uncached INTEGER,cached INTEGER,out INTEGER);" +
        "CREATE INDEX IF NOT EXISTS by_day ON meals(d)");
      this.read=this.db.prepare("SELECT coalesce(sum(cost),0) AS cost,count(*) AS calls," +
        "coalesce(sum(case when confirmed=0 then cost else 0 end),0) AS pending,"+
        "coalesce(sum(uncached),0) AS uncached,coalesce(sum(cached),0) AS cached,coalesce(sum(out),0) AS output FROM meals WHERE d=?");
    } catch (e) { this.close(); throw e; }
  }
  hold(now) {
    if (midnight(now)-now<55) return null;
    const d=day(now);
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const id=this.read.get(d).cost+HOLD>this.cap ? null :
        this.db.prepare("INSERT INTO meals(d,at,cost) VALUES (?,?,?)").run(d,Math.floor(now),HOLD).lastInsertRowid;
      this.db.exec("COMMIT");
      return id;
    } catch (e) { this.db.exec("ROLLBACK"); throw e; }
  }
  settle(id,usage) {
    const cost=price(usage);
    const result=this.db.prepare("UPDATE meals SET confirmed=1,cost=?,uncached=?,cached=?,out=? WHERE id=? AND confirmed=0")
      .run(cost,usage.cache_write,usage.cache_read,usage.output,id);
    if (result.changes!==1) throw Error("already accounted");
    if (cost>HOLD) throw Object.assign(Error("outside reservation"),{blocked:true});
  }
  meter(now) {
    const d=day(now), {cost,pending,...counts}=this.read.get(d);
    return {day:d, cap:this.cap/CNY, left:Math.max(0,this.cap-cost)/CNY, spent:(cost-pending)/CNY,
      held:pending/CNY,hunger:this.cap?Math.min(100,Math.round(1e7*cost/this.cap)/1e5):100,
      ...counts, renew:midnight(now)};
  }
  close() { this.db.close(); }
}
