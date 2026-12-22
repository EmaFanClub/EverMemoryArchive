// Exercise a standalone image in an empty location and HOME. No loopback
// room, model credentials, browser, account, downloaded books or UI bundle.
import assert from "node:assert/strict";
import {mkdtempSync,readdirSync,rmSync,readFileSync} from "node:fs";
import {execFileSync} from "node:child_process";
import {DatabaseSync} from "node:sqlite";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {assemble} from "./build-life.mjs";
const home=mkdtempSync(join(tmpdir(),"ema-headless-"));
try {
  const image=await assemble(join(home,"image"));
  const files=readdirSync(image,{recursive:true}).map(String);
  const roomFiles=files.filter(k=>/\.(?:bin|unity|glb|html|css|json|sqlite|png|jpg)$|(?:^|[\\/])(?:client|rig|scene|assets|tests)(?:[\\/]|$)/.test(k)).length;
  assert.equal(roomFiles,0);
  assert(!files.some(f=>/(?:^|[\\/])(?:check|verify)[^/\\]*\.py$/.test(f)));
  assert(!files.some(f=>/(?:plan|browser|private-route)\.mjs$/.test(f)));
  const check=(file,...args)=>execFileSync(process.platform==="win32"?"python":"python3",["-B","-X","utf8","-",...args],{
    cwd:join(image,"life"),encoding:"utf8",input:readFileSync(new URL(file,import.meta.url)),timeout:30000,
    env:{PATH:process.env.PATH,SystemRoot:process.env.SystemRoot,HOME:home,USERPROFILE:home,
         TEMP:home,TMP:home,PYTHONNOUSERSITE:"1",LIFE_HOME:join(home,".local/share/ema-offline-life/state")}});
  const gate=new DatabaseSync(join(home,"writer.sqlite"));
  try {
    gate.exec("BEGIN IMMEDIATE");
    assert.equal(check("./headless-check.py","lease").trim(),"busy");
  } finally {gate.close();}
  assert.equal(check("./headless-check.py","lease").trim(),"admitted");
  const report=JSON.parse(check("./headless-check.py"));
  check("./life/check_continuous.py");
  assert.equal(report.viewers,0);
  for(const key of ["phonePocket","showerAway","oneChance","qqPhone","qqComputer","sharedWorld","textAction","sleepReceipt","otherWorld","singleOwner","resumed","budgetRetained","unchangedAlarm","noReplay","noBrowser","noCredentials"])
    assert.equal(report[key],true,key);
  // Fresh interpreters, same private state: no process-local continuity.
  const first=JSON.parse(check("./headless-check.py","first"));
  const resumed=JSON.parse(check("./headless-check.py","restart"));
  assert.deepEqual(resumed,first);
  const demo03={actor:resumed.actor,world:resumed.worldState.world,next:resumed.next,
    cupMl:resumed.dwelling.cups[1],receipts:resumed.rows.length,stage:resumed.rows[0].execution.stage};
  console.log(JSON.stringify({...report,roomFiles,demo03,sharedLease:true}));
}finally{rmSync(home,{recursive:true,force:true});}
