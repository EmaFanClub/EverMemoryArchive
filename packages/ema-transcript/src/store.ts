import { closeSync, openSync, linkSync, unlinkSync, readdirSync } from "node:fs";
import { join, basename } from "node:path";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { ActorReader, ActorStoreError, type ActorStoreMeta, type ActorStoreMessage, type ActorStoreChat, type State } from "./reader.js";

export type ActorWrite = "write" | "commit" | "unchanged" | "conflict";

type Receipt = { fp:string; phase:"claimed"|"failed"|"done"; at:number };

const hex = /^[0-9a-f]{64}$/;
function entry(key: string, value: unknown): Receipt {
  const row = value as Receipt;
  if (!hex.test(key) || !row || typeof row.fp !== "string" || !hex.test(row.fp) ||
      !["claimed","done","failed"].includes(row.phase) || !Number.isSafeInteger(row.at))
    throw new ActorStoreError("damaged");
  return {fp:row.fp,phase:row.phase,at:row.at};
}

function insertRows(db:DatabaseSync) {
  const stmt = db.prepare("INSERT INTO messages(seq,body) VALUES(?,?)");
  return (m:ActorStoreMessage,seq:number) => {
    stmt.run(seq,JSON.stringify(m));
    return seq;
  };
}
function saveMeta(db:DatabaseSync, {messages:_,...meta}:ActorStoreMeta & {messages?:ActorStoreMessage[]}, count:number) {
  db.prepare("UPDATE metadata SET meta=?,n=? WHERE id=1").run(JSON.stringify(meta),count);
}

function confirmed(db:DatabaseSync, id:string, legacyId:string|undefined, world:string|undefined) {
  for (const row of db.prepare("SELECT body FROM messages WHERE id IN (?,?)").iterate(id,legacyId ?? null)) {
    const m:ActorStoreMessage=JSON.parse(String(row.body));
    if (m.role==="companion" && (m.id===id || m.id===legacyId && m.world===world)) return true;
  }
  return false;
}

/** One actor directory; every operation closes its handle before returning.
 * Only the existing foreground queue spans inference or delivery. */
export class ActorStore<M extends ActorStoreMessage = ActorStoreMessage> extends ActorReader<M> {
  // Read a single old proof for a status probe, or import all proofs on first write.
  // A prior per-key receipt takes precedence over the same fingerprint in SQLite.
  private oldReceipts(visit: (key: string, row: Receipt) => void, key?: string) {
    const dir = join(this.directory,".turns"), path = join(dir,"receipts.sqlite");
    if (!this.io.present(dir,true)) return;
    if (key && !hex.test(key)) throw new ActorStoreError("damaged");
    if (this.io.database(path)) this.io.readOnly(path,db=>{
      const sql = "SELECT key,fp,phase,at FROM receipts" + (key ? " WHERE key=?" : "");
      for (const row of db.prepare(sql).iterate(...(key ? [key] : []))) {
        const id = String(row.key);
        visit(id,entry(id,row));
      }
    });
    for (const id of key ? [key] : readdirSync(dir)) {
      if (!hex.test(id)) continue;
      const file = join(dir,id);
      if (this.io.present(file)) visit(id,entry(id,this.io.readJSON(file)));
    }
  }

  // Build the first complete snapshot off-path. Publishing by exclusive link,
  // never rename-over, lets simultaneous openers converge on one committed DB.
  private install() {
    const {directory,file,instance}=this;
    const tmp = join(directory,".actor-"+randomUUID()+".sqlite");
    closeSync(openSync(tmp,"wx",0o600));
    try {
      const db = new DatabaseSync(tmp);
      try {
        db.exec(`BEGIN IMMEDIATE;
          PRAGMA user_version=1;
          CREATE TABLE metadata(id INTEGER PRIMARY KEY CHECK(id=1),persona TEXT NOT NULL,
            instance TEXT NOT NULL,meta TEXT,n INTEGER NOT NULL);
          CREATE TABLE messages(seq INTEGER PRIMARY KEY,body TEXT NOT NULL CHECK(json_type(body)='object'),
            id TEXT AS (json_extract(body,'$.id')) VIRTUAL);
          CREATE INDEX by_message_id ON messages(id);
          CREATE TABLE receipts(key TEXT PRIMARY KEY,fp TEXT NOT NULL,phase TEXT NOT NULL,at INTEGER NOT NULL) WITHOUT ROWID;`);
        const {meta,count} = this.io.legacy(directory,insertRows(db));
        db.prepare("INSERT INTO metadata VALUES(1,?,?,?,?)")
          .run(basename(directory),instance,meta ? JSON.stringify(meta) : null,count);
        const put = db.prepare(`INSERT INTO receipts VALUES(?,?,?,?) ON CONFLICT(key) DO UPDATE SET
          phase=excluded.phase,at=excluded.at WHERE receipts.fp=excluded.fp`);
        this.oldReceipts((key,{fp,phase,at})=>{
          if (!put.run(key,fp,phase,at).changes) throw new ActorStoreError("damaged");
        });
        db.exec("COMMIT");
      } finally { db.close(); }
      if (this.io.owner(directory)!==instance) throw new ActorStoreError("changed");
      try { linkSync(tmp,file); }
      catch (e) { if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e; }
    } finally { unlinkSync(tmp); }
  }

  private verify() {
    if (this.io.owner(this.directory) !== this.instance) throw new ActorStoreError("changed");
  }

  /** Only a writer may ask SQLite to replay its rollback journal before a
   * preflight read. Never create the store or remove a sidecar on a probe. */
  recover():this {
    return this.io.check(()=>{
      if (this.io.present(this.file+"-journal") && this.io.database(this.file)) {
        this.verify();
        const db=new DatabaseSync(this.file,{timeout:1000});
        try {
          db.exec("PRAGMA trusted_schema=OFF; PRAGMA query_only=ON");
          this.io.state(db,this.directory,this.instance);
        } finally { db.close(); }
      }
      return this;
    });
  }

  private transact<T>(write:(db:DatabaseSync,state:State)=>T, beforeInstall?:()=>T|undefined):T {
    return this.io.check(()=>{
      this.verify();
      if (!this.io.database(this.file)) {
        const prior=beforeInstall?.();
        if (prior!==undefined) return prior;
        this.install();
        if (!this.io.database(this.file)) throw new ActorStoreError("changed");
      }
      const db = new DatabaseSync(this.file,{timeout:1000});
      try {
        db.exec("PRAGMA trusted_schema=OFF; BEGIN IMMEDIATE");
        const result = write(db,this.io.state(db,this.directory,this.instance));
        this.verify();
        db.exec("COMMIT");
        return result;
      } finally { db.close(); } // SQLite rolls back any uncommitted transaction.
    });
  }

  /** Only sends may claim. Check for an existing answer under the same
   * transaction that takes the key, before handing the turn to the actor. */
  turn(key:string, view:"receipt"|"pair"|"chat", claim?:{fp:string}) {
    const input="msg_u_"+key, reply="msg_c_"+key;
    const next=claim && entry(key,{fp:claim.fp,phase:"claimed",at:Date.now()});
    let row:Receipt|undefined, pair:[M,M]|undefined, chat:ActorStoreChat<M>|undefined;
    const wanted=()=>next ? !row || row.fp===next.fp : view!=="receipt";
    const read=(db:DatabaseSync,{meta,count}:State)=>{
      const proof=db.prepare("SELECT fp,phase,at FROM receipts WHERE key=?").get(key);
      if (proof) row=entry(key,proof);
      if (!wanted()) return false;
      const columns=view==="chat" ? "a.seq" : "a.body AS a,b.body AS b";
      const hit=meta && db.prepare(`SELECT ${columns} FROM messages a JOIN messages b ON b.seq=a.seq+1
        WHERE a.id=? AND b.id=? ORDER BY a.seq LIMIT 1`).get(input,reply);
      if (!hit) {
        if (row || !next) return false;
        return db.prepare("INSERT INTO receipts VALUES(?,?,?,?)").run(key,next.fp,next.phase,next.at).changes===1;
      }
      if (view==="chat") {
        const seq=Number(hit.seq);
        chat=this.bind({...meta,messages:this.packedMessages(db,count)});
        pair=[chat.messages[seq],chat.messages[seq+1]];
      } else pair=[JSON.parse(String(hit.a)),JSON.parse(String(hit.b))];
      return false;
    };
    const legacy=()=>{
      this.oldReceipts((_,proof)=>{
        if (row && row.fp!==proof.fp) throw new ActorStoreError("damaged");
        row=proof;
      },key);
      if (!wanted()) return false;
      let prev:M|undefined;
      const batch:M[]|undefined=view==="chat"?[]:undefined;
      const {meta}=this.io.legacy(this.directory,m=>{
        batch?.push(m as M);
        if (!pair && prev?.id===input && m.id===reply) pair=[prev,m as M];
        prev=m as M;
        return !!batch || !pair;
      });
      if (pair && batch && meta) chat=this.bind({...meta,messages:batch});
      // Only a missing legacy request may install a store on first send.
      return row || pair ? false : undefined;
    };
    const claimed=next ? this.transact(read,legacy) : this.query(read,legacy);
    return {row,pair,chat,claimed:!!claimed};
  }

  receipt(key:string) { return this.turn(key,"receipt").row; }
  fail(key:string,fp:string):boolean {
    return this.transact(db=>db.prepare(
      "UPDATE receipts SET phase='failed' WHERE key=? AND fp=? AND phase='claimed'",
    ).run(key,fp).changes===1,()=>false);
  }

  /** The caller already owns the immutable prefix. Only concurrent appends
   * and the latest cursor need to be read while holding the write lock. */
  update(seed:ActorStoreChat<M>, change:(latest:ActorStoreChat<M>)=>ActorWrite, receiptKey?:string):ActorStoreChat<M> {
    return this.transact((db,{meta,count})=>{
      this.current(seed,meta);
      const messages=seed.messages.slice();
      if (meta) {
        if (messages.length>count) throw new ActorStoreError("changed");
        this.io.rows(db,messages.length,count,m=>messages.push(m as M));
      }
      const latest={...(meta ?? seed),messages};
      const first=messages.length;
      const outcome=change(latest);
      if (outcome==="unchanged" && !receiptKey)
        return meta ? this.bind(latest) : latest;
      if (outcome!=="commit" && (outcome!=="write" || receiptKey)) throw new ActorStoreError("changed");
      if (latest.messages!==messages || messages.length<first || latest.personaId!==seed.personaId ||
          latest.resetId!==seed.resetId) throw new ActorStoreError("changed");
      // A borrowed handle or a confirmed post alone does not retire legacy sessions.
      if (outcome==="commit") {
        for (const key of ["worldRouteSessionId","worldRouteStyleHash","hostSessionId","privateActor","sessionId"])
          Reflect.deleteProperty(latest,key);
        if (messages.length>first) latest.updatedAt=new Date().toISOString();
      }
      const insert=insertRows(db);
      for (let i=count; i<messages.length; ++i) insert(messages[i],i);
      saveMeta(db,latest,messages.length);
      if (receiptKey) {
        if (messages.length !== first+2 || messages[first].id !== "msg_u_"+receiptKey ||
            messages[first+1].id !== "msg_c_"+receiptKey ||
            !db.prepare("UPDATE receipts SET phase='done' WHERE key=? AND phase='claimed'").run(receiptKey).changes)
          throw new ActorStoreError("changed");
      }
      return this.bind(latest);
    });
  }

  /** A device supplies no batch. A foreground post supplies the incoming rows
   * once, then its first committed start. A seeded prefix is not part of this post. */
  append(seed:ActorStoreMeta & {messages?:readonly M[]}, message:M, legacyId?:string,
    batch?: readonly M[] | {postStart:number}, anchor?:ActorStoreMeta["actorSession"]) {
    return this.transact((db,{meta,count})=>{
      this.current(seed,meta);
      const prefix=batch && seed.messages;
      if (meta && prefix && prefix.length>count) throw new ActorStoreError("changed");
      const continued=batch && "postStart" in batch;
      const incoming=continued ? undefined : batch;
      if (continued && (!Number.isSafeInteger(batch.postStart) ||
          batch.postStart<(prefix?.length ?? 0) || batch.postStart>=count))
        throw new ActorStoreError("changed");
      const fresh=!confirmed(db,message.id,legacyId,message.world);
      if (!fresh && !incoming?.length) return;
      const insert=insertRows(db);
      if (!meta && prefix) for (const row of prefix) insert(row,count++);
      const start=count, actorTurn=batch ? start+1 : undefined;
      const positions:number[]=[];
      if (incoming) for (const row of incoming) positions.push(insert({...row,actorTurn,actorPost:undefined},count++));
      if (fresh) positions.push(insert({...message,actorTurn,actorPost:continued ? batch.postStart+1 : undefined},count++));
      // A device ACK can have created the log before the first foreground write.
      const next={...(meta ?? seed),updatedAt:message.at};
      if (batch && anchor) next.actorSession ??= anchor;
      saveMeta(db,next,count);
      return {start,positions,fresh};
    });
  }

  reset(chat:ActorStoreChat<M>):void {
    this.transact((db,{meta})=>{
      if (chat.personaId!==basename(this.directory) || !chat.resetId || chat.resetId===meta?.resetId)
        throw new ActorStoreError("changed");
      db.exec("DELETE FROM messages; UPDATE receipts SET phase='failed' WHERE phase='claimed'");
      chat.messages.forEach(insertRows(db));
      saveMeta(db,chat,chat.messages.length);
    });
  }
}
