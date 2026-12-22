// Test both source ports and a self-contained image. Only the runtime carried
// by the host is visible to children; no accounts or real reader files.
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { assemble } from "./build-life.mjs";
const base=import.meta.dirname;
const home=mkdtempSync(join(tmpdir(),"ema-headless-"));
const env={PATH:dirname(process.execPath),SystemRoot:process.env.SystemRoot,HOME:home,USERPROFILE:home,
  TEMP:home,TMP:home,TMPDIR:home,LIFE_HOME:join(home,".local/share/ema-offline-life/state")};
try {
  const files=readdirSync(base,{recursive:true}).map(String);
  assert(!files.some(f=>f.endsWith(".py")),"unexpected foreign runtime source");
  const image=await assemble(join(home,"image"));
  const cwd=join(image,"life");
  assert.deepEqual(readdirSync(cwd).sort(),["ema-observer","feed","inbox","owner","service","trajectory"].map(k=>k+".mjs"));
  const run=(entry,args=[],input="")=>execFileSync(process.execPath,["--no-warnings",entry,...args],{
    cwd,input,encoding:"utf8",env,timeout:30000}).trim();
  const check=mode=>run(join(base,"tests/image.mjs"),[mode]);
  assert.deepEqual(JSON.parse(run("ema-observer.mjs",[],
    JSON.stringify({actor:"example",material:[],now:1700000000}))),[]);
  const full=await assemble(join(home,"installed"),join(base,"../../use-ema/life"));
  const entries=readdirSync(join(full,"life"));
  for (const file of ["lens","screen","plan","private-route","private-route-cli","owner","feed","trajectory","inbox","service","ema-observer"])
    assert(entries.includes(file+".mjs"));
  for (const file of entries) {
    assert(file.endsWith(".mjs"));
    execFileSync(process.execPath,["--check",join(full,"life",file)],{env,timeout:10000});
  }
  // A service has no stdin protocol. Leave its pipe open: bundling a
  // second CLI entrypoint here used to block the process before startup.
  const unbound=spawn(process.execPath,["--no-warnings","service.mjs"],{cwd,env,stdio:["pipe","ignore","pipe"],timeout:8000});
  let error="";
  unbound.stderr.on("data",chunk=>error+=chunk);
  assert.deepEqual(await once(unbound,"close"),[1,null]);
  assert.match(error,/requires a provisioned resident/);
  for (const [entry,input] of [["inbox",'{"before":0}'],["trajectory","0"],["trajectory",'"review"']])
    assert.deepEqual(JSON.parse(run(entry+".mjs",[],input)),{unavailable:true});
  const db=new DatabaseSync(join(home,"writer.sqlite"));
  try {
    db.exec("BEGIN IMMEDIATE");
    assert.equal(check("lease"),"busy");
  } finally { db.close(); }
  assert.equal(check("lease"),"admitted");

  const first=JSON.parse(check("first")), resumed=JSON.parse(check("restart"));
  assert.deepEqual(resumed,first);
  const file=join(env.LIFE_HOME,"now.json");
  const now=Math.floor(Date.now()/1000),s=JSON.parse(readFileSync(file,"utf8"));
  writeFileSync(file,JSON.stringify({...s,at:now,since:now-1,next_at:now+600,memo:"not public",history:["private"]}));
  const raw=run("feed.mjs",["--once","--monitor"]);
  assert.doesNotMatch(raw,/private|not public|line one|budget|history|edition/);
  assert.deepEqual(JSON.parse(raw).home.cups,[0,150]);
  assert.equal(JSON.parse(run("feed.mjs",["--once"])).home,undefined);
  // Invalidating a live view is itself observable. Silence would leave a
  // stale but actionable offer on screen until the client times out.
  const feed=spawn(process.execPath,["--no-warnings","feed.mjs","--monitor"],
    {cwd,env,timeout:8000,stdio:["ignore","pipe","inherit"]});
  const closed=once(feed,"close");
  const lines=createInterface({input:feed.stdout})[Symbol.asyncIterator]();
  const receive=async()=>{
    const {value,done}=await lines.next();
    assert(!done,"feed closed without delivering a state transition");
    return JSON.parse(value);
  };
  try {
    assert.equal((await receive()).status,"ready");
    writeFileSync(file,JSON.stringify({...s,at:now,seq:s.seq+1,planner:{mode:"private"}}));
    assert.deepEqual(await receive(),{});
    writeFileSync(file,JSON.stringify({...s,at:now,seq:s.seq+2}));
    assert.equal((await receive()).seq,s.seq+2);
  } finally { feed.kill(); await closed; }
  if (!process.argv.includes("--image-only")) {
    // Keep node:test out of the workspace Vitest file discovery.
    const tests=readdirSync(join(base,"tests")).filter(name=>name.endsWith(".check.mjs")).sort();
    assert(tests.length);
    const child=spawnSync(process.execPath,["--no-warnings","--test","--test-concurrency=2",...tests.map(name=>join(base,"tests",name))],
        {env,stdio:"inherit",timeout:120000});
    if (child.error) throw child.error;
    assert.equal(child.status,0);
  }
  const {worldState,dwelling,next,rows}=resumed;
  console.log(JSON.stringify({world:worldState.world,next,cupMl:dwelling.cups[1],receipts:rows.length,
    stage:rows[0].execution.stage,sharedLease:true,restarted:true}));
} finally { rmSync(home,{recursive:true,force:true}); }
