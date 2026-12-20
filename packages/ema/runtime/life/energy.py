"""A small SQLite journal. Amounts are integer 10^-8 CNY, not dollars.
A reservation survives a crash; no refund without authoritative token counts."""
import sqlite3,datetime as dt
from pathlib import Path
CNY=100_000_000
CAP=30*CNY
CST=dt.timezone(dt.timedelta(hours=8))
def day(ts):return dt.datetime.fromtimestamp(ts,CST).date().isoformat()
def midnight(ts):
    return int((dt.datetime.fromtimestamp(ts,CST).replace(hour=0,minute=0,second=0,microsecond=0)+dt.timedelta(days=1)).timestamp())
def price(raw):
    # MMSP presents uncached prompt, cache reads and output (incl. reasoning) separately.
    counts=[raw[k] for k in ('cache_write','cache_read','output')]
    if not all(type(x)==int and x>=0 for x in counts) or sum(counts)<=0:raise ValueError('usage')
    return counts[0]*80+counts[1]*4+counts[2]*400
# Hard request bounds: 16 KiB *total* prompt accepted, no tools; model output limited to 768.
# Reserve generously for envelopes, hidden thinking and an interrupted transport.
HOLD=price(dict(cache_write=65536,cache_read=0,output=4096))
class Energy:
    def __init__(self,home):
        self.db=sqlite3.connect(Path(home)/'energy.sqlite',isolation_level=None,timeout=5)
        self.db.execute('PRAGMA synchronous=FULL')
        self.db.execute('CREATE TABLE IF NOT EXISTS meals(id INTEGER PRIMARY KEY,d TEXT,at INTEGER,cost INTEGER,confirmed INTEGER DEFAULT 0,uncached INTEGER,cached INTEGER,out INTEGER)')
        self.db.execute('CREATE INDEX IF NOT EXISTS by_day ON meals(d)')
    def total(self,d):
        return self.db.execute('SELECT coalesce(sum(cost),0),count(*),coalesce(sum(case when confirmed=0 then cost else 0 end),0),coalesce(sum(uncached),0),coalesce(sum(cached),0),coalesce(sum(out),0) FROM meals WHERE d=?',(d,)).fetchone()
    def hold(self,now):
        self.db.execute('BEGIN IMMEDIATE')
        try:
            d=day(now)
            if self.total(d)[0]+HOLD>CAP or midnight(now)-now<55:return None
            return self.db.execute('INSERT INTO meals(d,at,cost) VALUES (?,?,?)',(d,int(now),HOLD)).lastrowid
        finally:self.db.commit()
    def settle(self,key,counts):
        cost=price(counts)
        ok=self.db.execute('UPDATE meals SET confirmed=1,cost=?,uncached=?,cached=?,out=? WHERE id=? AND confirmed=0',(cost,counts['cache_write'],counts['cache_read'],counts['output'],key)).rowcount
        if ok!=1:raise ValueError('already accounted')
        if cost>HOLD:raise RuntimeError('usage outside configured envelope')
    def meter(self,now):
        cost,calls,pending,i,c,o=self.total(day(now))
        return dict(day=day(now),cap=30,left=max(0,CAP-cost)/CNY,spent=(cost-pending)/CNY,held=pending/CNY,
            hunger=min(100,round(100*cost/CAP,5)),calls=calls,uncached=i,cached=c,output=o,renew=midnight(now))
    def close(self):self.db.close()
