import {test} from "node:test";
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {openWorldAccess,accessReady,openLifeTurn} from "../../../../packages/ema/src/cognition/life-continuity.ts";
import {readTrajectory} from "../server/trajectory.mjs";
import {explain} from "../client/trajectory.mjs";

// No room, chat protocol, profile, capability name, or device id is special.
const scene={revision:3,at:"garden",operation:"observe",free:["ear","sight"],
  media:[{id:"radio",kind:"portable",provides:["observe"],needs:["ear"],alongside:true},
    {id:"scope",kind:"station",at:"tower",provides:["observe"],needs:["sight"]},
    {id:"chalk",kind:"portable",provides:["write"],needs:[]}],
  activities:[{id:"stroll",attention:"shared"},{id:"pause",attention:"free"},{id:"dive",attention:"busy"}]};
const open=(s=scene,grant=true)=>openWorldAccess(s,grant,["stroll","pause","dive"]);
test("world-independent paths reflect attention and resources, never create agency",()=>{
  assert.deepEqual(open().view.map(v=>[v.via,v.with]),[["radio",["stroll","pause"]],["scope",["pause"]]]);
  assert.equal(open().choose("scope","pause").at,"tower");
  assert.equal(open().choose("radio","stroll").attention,"alongside");
  for(const args of [[null,"pause"],["chalk","pause"],["scope","stroll"],["scope","dive"],["radio","dive"],["radio","stroll","tower"],["radio","no"],["toString","pause"]]){
    assert.equal(open().choose(...args),undefined);
  }
  assert.deepEqual(open({...scene,free:[]}).view,[]);
  assert.deepEqual(open({...scene,media:[{...scene.media[0],at:"lost"}]}).view,[]);
  assert.deepEqual(open({...scene,media:[scene.media[0],scene.media[0]]}).view,[]);
  assert.deepEqual(open({...scene,revision:-1}).view,[]);
  assert.deepEqual(open(scene,false).view,[]);
  // The model cannot manufacture a path by editing its own view.
  const x=open();
  x.view[0].with.push("dive");x.view[0].via="invented";
  assert.equal(x.choose("invented","dive"),undefined);
  assert.equal(x.choose("radio","dive"),undefined);
});
test("explicit opportunity + prior intention + matching choice or no effect",()=>{
  const input={scope:"lab",now:500,turn:8,company:"away",options:["pause","stroll","dive"],potential:[],
    normal:true,canWriteOutside:true,access:scene};
  const proof={spoken:false,motion:false,outside:true};
  const prior=openLifeTurn(input).settle({reach:{kind:"ask",theme:"小树"}},proof,()=>true).course;
  const attempt={action:"pause",via:"scope",reach:{id:1,choose:"try"}};
  const run=(change={},request={})=>openLifeTurn({...input,prior,...change}).settle({...attempt,...request},proof,()=>true);
  assert.equal(run().access.at,"tower");
  for(const p of [{prior:null},{canWriteOutside:false},{access:null},{normal:false},{company:"near"},{options:["dive"]}]){
    assert.equal(run(p).external,false);
  }
  for(const raw of [{via:undefined},{via:"absent"},{action:"stroll"},{reach:{id:1,choose:"wait"}},{reach:null}]){
    const result=run({},raw);
    assert.ok(!result.external&&!result.access&&result.course.social);
  }
});
test("only an ordered handoff for the right operation, device, revision and place is usable",()=>{
  const proof={choice:open().choose("scope","pause"),snapshot:scene,at:"tower",revision:5,openedRevision:5,taken:4,opened:5};
  assert.ok(accessReady(proof,"observe",1,6));
  for(const extra of [{taken:1},{opened:4},{opened:6},{revision:4},{at:"garden"},{choice:{...proof.choice,via:"radio"}},{snapshot:{...proof.snapshot,free:[]}}]){
    assert.ok(!accessReady({...proof,...extra},"observe",1,6));
  }
  assert.ok(!accessReady(proof,"write",1,6));
  assert.ok(!accessReady(null,"observe",1,6));
});
test("mobile access survives actual host/JS seam without stopping the meal; aborts and sleep remain truthful",()=>{
  const file=fileURLToPath(new URL("../../../../packages/ema/runtime/life/check_medium.py",import.meta.url));
  const {proof,start,rows}=JSON.parse(execFileSync(process.platform==="win32"?"python":"python3",["-B","-X","utf8",file,"--fixture"],{encoding:"utf8",timeout:45000}));
  assert.ok(accessReady(proof,"message",start,start+8));
  const inspect=rows.map(raw=>readTrajectory({v:1,more:false,rows:[raw]}).rows[0]);
  const sent=inspect.filter(x=>x.course?.delivery==="sent");
  assert.equal(sent.length,1);
  assert.equal(sent[0].execution.stage,"completed");
  const v=explain(sent[0]);
  assert.match(v.plan.join(),/手机.*手头的事继续/);
  assert.match(v.result.join(),/拿起随身手机.*在手机上打开 QQ.*已确认发送/);
  assert.equal(inspect.filter(x=>x.course?.delivery==="cancelled").length,7);
  assert.ok(inspect.some(x=>x.course?.medium?.taken&&!x.course.medium.opened&&x.course.delivery==="cancelled"));
  assert.ok(!JSON.stringify(inspect).includes("最近顺利"));
});

test("a single opening permits a new initiative, not an inferred request or replay",()=>{
  const input={scope:"lab",now:500,turn:8,company:"away",options:["pause"],potential:[],
    normal:true,canWriteOutside:true,access:scene,opening:true};
  const choose={action:"pause",via:"radio",reach:{choose:"try"}};
  const run=(p={},choice=choose,valid=true)=>openLifeTurn({...input,...p}).settle(choice,
    {spoken:false,motion:false,outside:valid},()=>true);
  const sent=run();
  assert(sent.external&&sent.course.last.via==="radio"&&!sent.course.social);
  for(const p of [{opening:false},{normal:false},{company:"near"},{canWriteOutside:false},{access:null}])
    assert(!run(p).external);
  assert(!run({},choose,false).external);
  assert(!run({},{...choose,reach:undefined}).external);
  assert(!run({},{...choose,via:"unknown"}).external);
  const thought=run({},{reach:{kind:"company",theme:"quiet"}}).course;
  assert(thought.social&&!run({prior:thought}).external);
});
