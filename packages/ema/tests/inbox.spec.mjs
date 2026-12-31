const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");
import assert from "node:assert/strict";

// Source checkout only: installed commands are standalone bundles. All files
// and SQLite records below are synthetic, never an account or live grant.
import { DatabaseSync } from "node:sqlite";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, linkSync, lstatSync, mkdtempSync, readFileSync, writeFileSync,
  readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { selection, receipts, report } from "../runtime/actor/inbox.mjs";
import { inboxModeFor, inboxReport } from "@prism-shadow/EverMemoryArchive/actor";
const now = 1766000000000;

function scratch(t) {
  const path=mkdtempSync(join(tmpdir(),"ema-inbox-test-"));
  const clean = () => rmSync(path,{force:true,recursive:true});
  if (t.after) t.after(clean); else t.onTestFinished(clean);
  return path;
}

test("native inspector: a bare source checkout has no actor grant and cannot change a mode",t=>{
  const home=scratch(t);
  const r=spawnSync(process.execPath,["--no-warnings",
    fileURLToPath(new URL("../runtime/actor/inbox.mjs",import.meta.url))],{
    cwd:home,env:{...process.env,HOME:home,USERPROFILE:home},encoding:"utf8",
    input:'{"mode":"arrival"}',timeout:10000,windowsHide:true,shell:false});
  assert.equal(r.status,0,r.stderr);
  assert.equal(r.stderr,"");
  assert.deepEqual(JSON.parse(r.stdout),{unavailable:true});
  assert.deepEqual(readdirSync(home),[]);
});

test("native inbox: exact selection, private atomic mode, no alternate file or fallback identity",t=>{
  const path=scratch(t), inbox=join(path,"inbox.sqlite");
  for (const req of [[],null,{},true,{mode:"other"},{mode:"prompt",before:0},{before:"1"},
    {before:-1},{before:1.5},{before:true},{before:Number.MAX_SAFE_INTEGER+1},{before:0,actor:"other"}])
    assert.throws(()=>selection(req));
  assert.deepEqual(selection({before:20}),{before:20});
  for (const mode of ["prompt","arrival","balanced"])
    assert.deepEqual(selection({mode}),{mode,before:0});
  if (!process.getuid) {
    assert.throws(()=>report(path,{mode:"balanced"},now),/unbound/);
    assert.deepEqual(readdirSync(path),[]);
    return;
  }
  chmodSync(path,0o700);
  assert.deepEqual(report(path,{before:0},now),{v:1,mode:"prompt",rows:[],more:false});
  assert.deepEqual(readdirSync(path),[]);
  assert.equal(report(path,{mode:"arrival"},now).mode,"arrival");
  assert.equal(report(path,{before:0},now).mode,"arrival");
  assert.equal(lstatSync(inbox).mode & 0o077,0);
  assert.deepEqual(readdirSync(path),["inbox.sqlite"]);
  const bytes=readFileSync(inbox);
  chmodSync(inbox,0o644);
  assert.throws(()=>report(path,{mode:"prompt"},now));
  chmodSync(inbox,0o600);
  linkSync(inbox,join(path,"linked.sqlite"));
  assert.throws(()=>report(path,{mode:"prompt"},now));
  assert.deepEqual(readFileSync(inbox),bytes);
});

test("the same private inbox reads a legacy mode until an explicit edit, without changing another space",t=>{
  const a=scratch(t), b=scratch(t), legacy=join(a,"inbox-mode.json");
  writeFileSync(legacy,'{"mode":"balanced"}',{mode:0o600});
  assert.equal(inboxReport(a,{before:0},now).mode,"balanced");
  assert.equal(existsSync(join(a,"inbox.sqlite")),false);
  assert.equal(inboxReport(a,{before:0,mode:"arrival"},now).mode,"arrival");
  assert.equal(readFileSync(legacy,"utf8"),'{"mode":"balanced"}');
  assert.equal(inboxModeFor(a),"arrival");
  assert.equal(inboxModeFor(b),"prompt");
  assert.deepEqual(readdirSync(b),[]);
  const db=new DatabaseSync(join(a,"inbox.sqlite"));
  try {
    db.exec("BEGIN EXCLUSIVE");
    assert.equal(inboxModeFor(a),"prompt");
    db.exec("ROLLBACK");
    db.prepare("INSERT INTO inbox(ref,queued,mode,basis,stage) VALUES('broken',?,'arrival','reply','?')").run(now);
    assert.throws(()=>inboxReport(a,{before:0,mode:"prompt"},now),/invalid receipt/);
    assert.equal(inboxModeFor(a),"arrival");
    db.exec("DELETE FROM inbox_mode");
    assert.equal(inboxModeFor(a),"prompt"); // A corrupt setting must not revive the old file.
  } finally { db.close(); }
});

test("native inbox: exclusive 30-day cutoff and row cursor, legacy phone column, no text or future fields",()=>{
  const db=new DatabaseSync(":memory:");
  try {
    db.exec("CREATE TABLE inbox (ref TEXT PRIMARY KEY, queued INTEGER, mode TEXT, basis TEXT, "+
      "stage TEXT, size INTEGER, attempts INTEGER, batched INTEGER, session INTEGER, submitted INTEGER, "+
      "returned INTEGER, posted INTEGER, closed INTEGER, future TEXT)");
    const add=db.prepare("INSERT INTO inbox(ref,queued,mode,basis,stage,size,attempts,submitted,posted,future) "+
      "VALUES (?,?,'prompt','contact','done',1,1,?,?,'never-exported')");
    add.run("boundary",now-30*86400000,now,now);
    for(let i=0;i<22;i++) add.run("hidden-"+i,now-1000+i,now-200,now);
    const first=receipts(db,now), tail=receipts(db,now,first.rows.at(-1).n);
    assert.equal(first.more,true);
    assert.equal(first.rows.length,20);
    assert.equal(first.rows[0].n,23);
    assert.equal(tail.more,false);
    assert.deepEqual(tail.rows.map(x=>x.n),[3,2]);
    assert.ok(!("phone" in first.rows[0]));
    assert.doesNotMatch(JSON.stringify(first),/never-exported|hidden|future|ref/);
    db.exec("ALTER TABLE inbox ADD COLUMN phone INTEGER");
    db.prepare("UPDATE inbox SET phone=? WHERE rowid=23").run(now-100);
    const data=receipts(db,now);
    assert.equal(data.rows[0].phone,now-100);
    assert.equal(data.rows[1].phone,null); // Existing SQL column, no receipt.
    for(const change of ["mode='other'","basis='other'","stage='superseded'","phone='text'","attempts=-1","size=1.5"]) {
      db.exec("BEGIN; UPDATE inbox SET "+change+" WHERE rowid=23");
      assert.throws(()=>receipts(db,now),/invalid receipt/);
      db.exec("ROLLBACK");
    }
  } finally { db.close(); }
});
