import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { CNY, day, Energy } from "../resident/energy.ts";

// Provision only the temporary test home. Reservations use the real camera ledger.
export class FixtureEnergy extends Energy {
  constructor(home: string) {
    const db = new DatabaseSync(join(home, "energy.sqlite"));
    try {
      db.exec("CREATE TABLE IF NOT EXISTS meals(id INTEGER PRIMARY KEY,d TEXT,at INTEGER,cost INTEGER,confirmed INTEGER DEFAULT 0,uncached INTEGER,cached INTEGER,out INTEGER)");
    } finally { db.close(); }
    super(home);
  }

  meter(now: number) {
    const row = this.db.prepare("SELECT coalesce(sum(cost),0) AS cost,count(*) AS calls," +
      "coalesce(sum(case when confirmed=0 then cost else 0 end),0) AS pending FROM meals WHERE d=?").get(day(now))!;
    const cost = Number(row.cost), pending = Number(row.pending);
    return {calls: row.calls, left: Math.max(0,this.cap-cost)/CNY, spent: (cost-pending)/CNY, held: pending/CNY};
  }
}
