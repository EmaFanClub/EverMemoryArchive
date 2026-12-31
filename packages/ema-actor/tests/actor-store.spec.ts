import { afterEach, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync,
  rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { ACTOR_STORE_FILE, ActorStore, ActorStoreError, type ActorStoreChat, type ActorStoreMessage } from "../src/actor-store.js";
import { acquireArchiveWriter, readArchiveCheckpoint } from "../src/archive-writer.js";

const roots:string[]=[];
afterEach(()=>{
  vi.restoreAllMocks();
  for (const dir of roots.splice(0)) rmSync(dir,{recursive:true,force:true});
});
const at="2020-01-01T00:00:00.000Z", key="a".repeat(64), fp="b".repeat(64);
const speech=(id:string,text=id):ActorStoreMessage=>({id,at,text,speaker:"reader",role:"companion",
  world:"web",channel:"web:room"});
const head={personaId:"reader",agentId:"reader",updatedAt:at,title:"旧标题"};
const seed=():ActorStoreChat=>({...head,messages:[]});
const pair=(id:string):ActorStoreMessage[]=>[
  {...speech("msg_u_"+id,"问"),speaker:"player",role:"user"},
  speech("msg_c_"+id,""),
];
function fixture(){
  const root=realpathSync(mkdtempSync(join(tmpdir(),"ema-store-")));
  roots.push(root);
  const dir=join(root,head.personaId);
  mkdirSync(dir);
  return {dir,store:new ActorStore(dir),json:join(dir,"chat-session.json"),old:join(dir,".turns")};
}
function sql(file:string,command:string){
  const db=new DatabaseSync(file);
  try{db.exec(command);}finally{db.close();}
}

it("keeps one actor clock and the original notebook across a change of residence",()=>{
  const {dir}=fixture(), file=join(dir,"writer.sqlite");
  const home={habitat:{at:"desk"},bookmarks:{novel:{at:32}}};
  const visit=(name:string|null,run:(writer:ReturnType<typeof acquireArchiveWriter>)=>void)=>{
    const writer=acquireArchiveWriter(dir,undefined,name);
    try { run(writer); } finally { writer.close(); }
  };
  visit("hd0",w=>w.commit(home,{next:1,memo:"old note"}));
  sql(file,"CREATE TRIGGER no_world BEFORE UPDATE OF world ON checkpoint BEGIN SELECT RAISE(ABORT,'world touched'); END;");
  visit(null,w=>{
    expect(w.read()).toEqual({next:1,pending:false,errors:0});
    w.commit(undefined,{next:2,pending:true,memory:"rain"});
  });
  sql(file,"DROP TRIGGER no_world");
  visit("garden",w=>{
    expect(w.world).toBeUndefined();
    expect(w.read()).toEqual({next:2,pending:true,errors:0,memory:"rain"});
    w.commit({pot:{water:4}},{next:3,memory:"sun"},{memo:"garden note"});
  });
  visit("hd0",w=>{
    expect(w.world).toEqual(home);
    expect(w.read()).toMatchObject({next:3,memory:"sun",memo:"old note"});
    w.commit({...home,habitat:{at:"shelf"}},{next:4},{});
  });
  expect(readArchiveCheckpoint(dir,undefined,"garden")).toMatchObject({next:4,pot:{water:4},memo:"garden note"});
});

it("leaves probes read-only, then imports both receipt generations and preserves absolute positions",()=>{
  const {dir,store,json,old}=fixture();
  const archive={...head,worldRouteSessionId:"legacy",actorSession:{id:"one",start:1,seen:3,late:[1,2]},
    messages:[speech("greeting"),speech("shared"),{...speech("shared"),world:"other"},...pair(key)]};
  writeFileSync(json,JSON.stringify(archive));
  mkdirSync(old);
  const journal=join(old,"receipts.sqlite"), proof=join(old,"c".repeat(64));
  sql(journal,`CREATE TABLE receipts(key TEXT PRIMARY KEY,fp TEXT,phase TEXT,at INTEGER);
    INSERT INTO receipts VALUES('${key}','${fp}','done',5);`);
  writeFileSync(proof,JSON.stringify({fp,phase:"failed",at:7}));
  const files=[json,journal,proof], before=files.map(f=>readFileSync(f));
  expect(store.read()).toEqual(archive);
  expect(store.receipt(key)).toEqual({fp,phase:"done",at:5});
  expect(store.unique("shared")).toBeUndefined();
  expect(store.pair(key)).toEqual(pair(key));
  expect(existsSync(store.file)).toBe(false);
  expect(store.claim("d".repeat(64),fp)).toBe(true);
  expect(readdirSync(dir).sort()).toEqual([".turns",ACTOR_STORE_FILE,"chat-session.json"]);
  expect(files.map(f=>readFileSync(f))).toEqual(before);
  for(const file of files) writeFileSync(file,"ignored after migration");
  expect(store.read()).toEqual(archive);
  expect(store.unique("shared")).toBeUndefined();
  expect(store.receipt("c".repeat(64))).toEqual({fp,phase:"failed",at:7});
  expect(store.claim(key,fp)).toBe(false);
  expect(store.pair(key)).toEqual(pair(key));
  const positions:number[]=[];
  expect(store.scan((_,i)=>{positions.push(i);return false;},2)?.actorSession).toEqual(archive.actorSession);
  expect(positions).toEqual([2]);
});

it("appends a late ACK and commits a silent pair, cursor and receipt without reading or rewriting the prefix",()=>{
  const {store,dir}=fixture();
  const start=store.update(seed(),chat=>{chat.messages.push(speech("old","prior-text"));return true;});
  const ack=store.head()!;
  expect(store.claim(key,fp)).toBe(true);
  const other=new ActorStore(dir);
  expect(other.claim(key,fp)).toBe(false);
  sql(store.file,`CREATE TRIGGER no_rewrite BEFORE UPDATE ON messages BEGIN SELECT RAISE(ABORT,'old row'); END;
    CREATE TRIGGER no_delete BEFORE DELETE ON messages BEGIN SELECT RAISE(ABORT,'old row'); END;`);
  const parse=vi.spyOn(JSON,"parse");
  expect(other.append(ack,speech("ack"))).toBe(true);
  expect(other.append(ack,speech("ack"))).toBe(false);
  const result=store.update(start,(chat,has)=>{
    expect(has("ack","old-key","web")).toBe(true);
    expect(chat.messages.map(m=>m.id)).toEqual(["old","ack"]);
    chat.messages.push(...pair(key));
    chat.actorSession={id:"one",binding:"b",transport:"host",start:0,seen:4,late:[1,2]};
    return true;
  },key);
  expect(parse.mock.calls.some(([s])=>s.includes("prior-text"))).toBe(false);
  parse.mockRestore();
  expect(other.read()).toEqual(result);
  expect(other.receipt(key)?.phase).toBe("done");
  expect(other.pair(key)?.[1].text).toBe("");
});

it("numbers each foreground ACK at the actual tail without revisiting previous bubbles",()=>{
  const {store,dir}=fixture(), other=new ActorStore(dir);
  const start=store.update(seed(),chat=>{chat.messages.push(speech("old"));return true;});
  const ask={...speech("ask"),role:"user" as const,speaker:"player"};
  const copy=vi.spyOn(start.messages,"slice"), parse=vi.spyOn(JSON,"parse");
  expect(store.append(start,speech("first"),undefined,[ask])).toBe(true);
  expect(other.append(head,speech("side"))).toBe(true);
  expect(store.append(start,speech("next"),undefined,[])).toBe(true);
  expect(copy).not.toHaveBeenCalled();
  expect(parse.mock.calls.some(([s])=>s.includes('"role"'))).toBe(false);
  parse.mockRestore();
  expect(store.append(start,speech("next"),undefined,[])).toBe(false);
  expect(store.append(start,speech("next"),undefined,[{...ask,id:"later"}])).toBe(true);
  expect(store.read()?.messages.map(m=>[m.id,m.actorTurn])).toEqual([
    ["old",undefined],["ask",2],["first",2],["side",undefined],["next",5],["later",6],
  ]);
});

it("cannot strand an incoming batch when inserting its ACK fails",()=>{
  const {store}=fixture();
  const start=store.update(seed(),()=>true);
  sql(store.file,"CREATE TRIGGER reject_ack BEFORE INSERT ON messages WHEN NEW.id='ack' BEGIN SELECT RAISE(ABORT,'stop'); END;");
  expect(()=>store.append(start,speech("ack"),undefined,pair(key).slice(0,1))).toThrow(ActorStoreError);
  expect(store.read()).toEqual(start);
});

it("rolls back all writes on failed completion and fences both an old ACK and a queued claim on reset",()=>{
  const {store}=fixture();
  const before=store.update(seed(),c=>{c.messages.push(speech("first"));return true;});
  store.claim(key,fp);
  sql(store.file,`CREATE TRIGGER reject_done BEFORE UPDATE OF phase ON receipts
    WHEN NEW.phase='done' BEGIN SELECT RAISE(ABORT,'rollback'); END;`);
  expect(()=>store.update(before,c=>{c.title="attempt";c.messages.push(...pair(key));return true;},key))
    .toThrow(ActorStoreError);
  expect(store.read()).toEqual(before);
  expect(store.receipt(key)?.phase).toBe("claimed");
  const reset={...seed(),resetId:randomUUID()};
  store.reset(reset);
  expect(store.claim(key,fp)).toBe(false);
  expect(store.receipt(key)?.phase).toBe("failed");
  expect(()=>store.append(before,speech("late"))).toThrow(ActorStoreError);
  expect(store.read()).toEqual(reset);
});

it.each(["torn","wrong actor","repeated messages","empty journal","broken file","conflicting proof"])(
  "never publishes a partially imported store: %s",fault=>{
    const {dir,store,json,old}=fixture();
    const raw=fault==="torn"?'{"messages":[':fault==="wrong actor"?'{"personaId":"other","messages":[]}':
      fault==="repeated messages"?'{"personaId":"reader","messages":[],"messages":[]}':JSON.stringify(seed());
    writeFileSync(json,raw);
    mkdirSync(old);
    const path=join(old,"receipts.sqlite");
    if(fault==="empty journal") writeFileSync(path,"");
    if(fault==="broken file") writeFileSync(join(old,key),"{");
    if(fault==="conflicting proof"){
      sql(path,`CREATE TABLE receipts(key TEXT PRIMARY KEY,fp TEXT,phase TEXT,at INTEGER);
        INSERT INTO receipts VALUES('${key}','${fp}','claimed',1);`);
      writeFileSync(join(old,key),JSON.stringify({fp:key,phase:"done",at:2}));
      expect(()=>store.receipt(key)).toThrow(ActorStoreError);
    }
    expect(()=>store.claim("e".repeat(64),fp)).toThrow(ActorStoreError);
    expect(readFileSync(json,"utf8")).toBe(raw);
    expect(readdirSync(dir).sort()).toEqual([".turns","chat-session.json"]);
  });

it.each(["","broken","missing table"])("never falls back to a stale JSON file if actor.sqlite is damaged (%s)",fault=>{
  const {store,json}=fixture();
  writeFileSync(json,JSON.stringify(seed()));
  if(fault==="missing table") sql(store.file,"CREATE TABLE unrelated(id INTEGER)");
  else writeFileSync(store.file,fault);
  const bytes=readFileSync(store.file);
  for(const op of [()=>store.head(),()=>store.read(),()=>store.receipt(key),()=>store.claim(key,fp)])
    expect(op).toThrow(ActorStoreError);
  expect(readFileSync(store.file)).toEqual(bytes);
});

it("falls back to ordered rows only for a result size limit, never for missing history",()=>{
  const {store,json}=fixture();
  const saved=store.update(seed(),chat=>{
    chat.messages.push(speech("z","a,b"),speech("b","[]"),speech("a","最后"));
    return true;
  });
  writeFileSync(json,JSON.stringify(saved));
  const original=DatabaseSync.prototype.prepare;
  const probe=vi.spyOn(DatabaseSync.prototype,"prepare").mockImplementation(function(this:DatabaseSync,query:string){
    if (query.includes("group_concat")) throw Object.assign(Error("SQLITE_TOOBIG"),{errcode:18});
    return original.call(this,query);
  });
  expect(store.read()).toEqual(saved);
  expect(probe.mock.calls.some(([q])=>q.includes("group_concat"))).toBe(true);
  probe.mockRestore();
  sql(store.file,"DELETE FROM messages WHERE seq=1");
  expect(()=>store.read()).toThrow(ActorStoreError);
  expect(()=>store.scan(()=>{})).toThrow(ActorStoreError);
});

it("does not follow linked legacy files, receipt directories or linked databases",()=>{
  const a=fixture(), b=fixture();
  writeFileSync(a.json,JSON.stringify(seed()));
  linkSync(a.json,b.json);
  expect(()=>a.store.read()).toThrow(ActorStoreError);
  const c=fixture();
  symlinkSync(a.dir,c.old,process.platform==="win32"?"junction":"dir");
  expect(()=>c.store.claim(key,fp)).toThrow(ActorStoreError);
  expect(existsSync(c.store.file)).toBe(false);
  const d=fixture();
  d.store.claim(key,fp);
  linkSync(d.store.file,a.store.file);
  expect(()=>a.store.receipt(key)).toThrow(ActorStoreError);
});

it("refuses an old instance after replacement even if the persona ID is reused",()=>{
  const {dir}=fixture();
  const mark=()=>writeFileSync(join(dir,".creation.json"),JSON.stringify({
    registered:true,instance:randomUUID(),syncResult:{personaId:head.personaId},
  }));
  mark();
  const original=new ActorStore(dir);
  original.append(head,speech("first"));
  mark();
  expect(()=>original.append(head,speech("late"))).toThrow(ActorStoreError);
  expect(()=>new ActorStore(dir).read()).toThrow(ActorStoreError);
});

it.each(["recover","claim"])("leaves a hot journal untouched on status and lets SQLite recover on %s",mode=>{
  const {store}=fixture();
  expect(store.recover().head()).toBeUndefined();
  expect(existsSync(store.file)).toBe(false);
  const saved=store.update(seed(),c=>{c.messages.push(speech("committed"));return true;});
  // Force dirty pages out of the child's cache, then exit before COMMIT.
  const crash=spawnSync(process.execPath,["-e",`
    const db=new (require("node:sqlite").DatabaseSync)(process.argv[1]);
    db.exec("PRAGMA cache_size=2; BEGIN IMMEDIATE; UPDATE metadata SET n=161");
    const put=db.prepare("INSERT INTO messages(seq,body) VALUES(?,?)");
    const body=JSON.stringify({text:"x".repeat(8192)});
    for(let i=1;i<=160;i++) put.run(i,body);
    process.exit(43);
  `,store.file]);
  expect(crash.status).toBe(43);
  const journal=store.file+"-journal";
  const before=readFileSync(journal);
  expect(()=>store.receipt(key)).toThrow(ActorStoreError);
  expect(readFileSync(journal)).toEqual(before);
  if(mode==="claim") expect(store.turn(key,"pair",{fp}).claimed).toBe(true);
  else store.recover();
  expect(store.read()).toEqual(saved);
  expect(existsSync(journal)).toBe(false);
});
