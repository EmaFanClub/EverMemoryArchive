// Exercise a standalone image in an empty location and HOME. No loopback
// room, model credentials, browser, account, downloaded books or UI bundle.
import assert from "node:assert/strict";
import {mkdtempSync,readdirSync,rmSync,readFileSync} from "node:fs";
import {execFileSync} from "node:child_process";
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
  const script=readFileSync(new URL("./headless-check.py",import.meta.url),"utf8");
  const out=execFileSync(process.platform==="win32"?"python":"python3",["-B","-X","utf8","-"],{
    cwd:join(image,"life"),encoding:"utf8",input:script,timeout:30000,
    env:{PATH:process.env.PATH,SystemRoot:process.env.SystemRoot,HOME:home,USERPROFILE:home,
         TEMP:home,TMP:home,PYTHONNOUSERSITE:"1"}});
  execFileSync(process.platform==="win32"?"python":"python3",["-B","-X","utf8","-"],{
    cwd:join(image,"life"),input:readFileSync(new URL("./life/check_continuous.py",import.meta.url)),
    timeout:30000,env:{PATH:process.env.PATH,SystemRoot:process.env.SystemRoot,HOME:home,USERPROFILE:home,
      TEMP:home,TMP:home,PYTHONNOUSERSITE:"1"}});
  const report=JSON.parse(out);
  assert.equal(report.viewers,0);
  for(const key of ["phonePocket","showerAway","oneChance","qqPhone","qqComputer","sharedWorld","textAction","sleepReceipt","otherWorld","singleOwner","resumed","budgetRetained","unchangedAlarm","noReplay","noBrowser","noCredentials"])
    assert.equal(report[key],true,key);
  console.log(JSON.stringify({...report,roomFiles}));
}finally{rmSync(home,{recursive:true,force:true});}
