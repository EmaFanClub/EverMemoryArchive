import {test} from 'node:test';
import {residentNode} from '../server/identity.mjs';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {readTrajectory,trajectoryReader} from '../server/trajectory.mjs';
import {explain} from '../client/trajectory.mjs';
import {title} from '../client/room-log.mjs';

function round(id=41){
  const before={at:'night',hand:null,activity:'resting',page:null,revision:12};
  return {id,start:1797583504,end:1797583510,due:1797583504,next:1797583690,
    step:'done',status:'ok',trigger:'timer',before,
    sense:{at:'night',hand:null,near:[],changes:[{kind:'missing',book:0,zone:'night'}],
      actions:['rest','move'],lines:0,previous:false,items:0,page:null,row:null},
    recall:[{kind:'reading',book:0,at:'night',page:1,row:8,follow:'not_resumed'}],
    plan:{action:'rest',seconds:180,to:null,book:null,item:null,untilEnd:false},
    after:{...before,revision:13},reason:null};
}
const page=(...rows)=>({v:1,rows,more:false});
test('only typed fields survive, including id zero; a missing book has no remote location',()=>{
  const r=round(),privateText='not-in-the-inspector';
  const expected=structuredClone(page(r));
  for(const o of [r,r.sense,r.sense.changes[0],r.recall[0],r.plan,r.before,r.after]){
    Object.assign(o,{note:privateText,text:privateText,history:[privateText],wish:privateText,
      url:privateText,layout:4,dest:'sofa',bins:{sofa:[0]}});
  }
  const result=readTrajectory(page(r));
  assert.deepEqual(result,expected);
  const d=explain(result.rows[0]);
  assert.match(d.sense.join(''),/床头柜.*没看到.*去向未知/);
  assert.ok(d.recall[0].includes(title(0)));
  assert.match(d.recall[0],/第 1 页 第 8 行.*未继续/);
  assert.doesNotMatch(JSON.stringify(d),/沙发|not-in-the-inspector/);
  assert.match(d.result[0],/已执行.*#13/);
  assert.match(d.result.at(-1),/16:48:10/);
});

test('familiar only at discovery; distinguishes reading context from an unfinished intention',()=>{
  const r=round();
  r.sense.changes=[{kind:'familiar',book:2,zone:'sofa'}];
  r.sense.previous=true;r.sense.page=3;r.sense.row=1;
  r.recall=[{kind:'wish',book:null,at:null,page:null,row:null,follow:'released'}];
  r.plan={...r.plan,action:'take',book:2};
  const d=explain(r);
  assert.match(d.sense.join(''),/沙发.*又见到了.*第 3 页/);
  assert.match(d.recall.join(''),/短期心愿.*已放下.*读书笔记/);
  assert.equal(d.action,'拿起'+title(2));
  assert.doesNotMatch(d.result.join(''),/手持/);
});

test('note presence does not invent a private intention or an advanced page',()=>{
  const r=round();
  r.sense={...r.sense,previous:true,changes:[],lines:9,page:4,row:9};
  r.before={...r.before,activity:'reading',page:4};
  r.recall=[];
  const d=explain(r);
  assert.match(d.recall.join(''),/读书笔记.*没有召回短期心愿/);
  assert.equal(d.sense.join('').match(/第 4 页/g).length,1);
  assert.doesNotMatch(d.result.join(''),/翻页|第 5 页/);
});
test('plan is not proof of execution; failures, pending and interrupted attempts are distinct',()=>{
  const r=round();
  r.recall=[];r.after={...r.before};r.trigger='retry';r.reason='action';
  r.step='execute';r.status='deferred';r.plan={...r.plan,action:'take',book:10};
  let d=explain(readTrajectory(page(r)).rows[0]);
  assert.match(d.action,/拿起/);
  assert.match(d.result[0],/未完成/);
  assert.doesNotMatch(d.result.join(''),/已执行|手持/);
  assert.match(d.result.at(-1),/计划重试/);
  r.reason='timeout';r.step='model';r.plan=null;
  d=explain(r);
  assert.match(d.plan[0],/没有收到/);
  assert.match(d.result[0],/决策超时/);
  r.status='interrupted';r.next=r.after=r.end=r.reason=null;
  assert.match(explain(r).result[0],/中断.*未确认/);
  r.status='running';
  assert.match(explain(r).result[0],/正在/);
  r.status='budget';r.step='reserve';r.sense=null;
  assert.match(explain(r).plan[0],/未请求模型/);
});
test('a later turn failure does not undo an applied World action',()=>{
  const r=round();
  for(const [status,notice] of [['failed',/决策超时/],['budget',/预算不足/],['expired',/已过期/],['interrupted',/已中断/]]){
    const row={...r,status,reason:status==='failed'?'timeout':null};
    const {result}=explain(readTrajectory(page(row)).rows[0]);
    assert.match(result[0],/已执行.*#13/);
    assert.match(result[1],notice);
    assert.doesNotMatch(result.join(''),/回合完成|没有执行动作|没有触发画面/);
  }
  const failed={...r,status:'failed',reason:'action'};
  assert.match(explain(failed).result[1],/后续动作未完成/);
  for(const step of ['execute',undefined])
    assert.doesNotMatch(explain({...failed,step}).result.join(''),/已执行|后续动作/);
});
test('a completed turn can display speech even when its action failed',()=>{
  const r=round();
  r.plan.action='shelf';r.step='execute';r.reason='action';r.displayed=r.end;
  const d=explain(readTrajectory(page(r)).rows[0]);
  assert.match(d.result[0],/回合完成.*动作未完成/);
  assert.match(d.attention.join(''),/文字已完整显示/);
  assert.doesNotMatch(d.result.join(''),/已执行|正式决定/);
  assert.doesNotMatch(explain({...r,reason:null}).result.join(''),/已执行/);
  assert.match(explain({...r,status:'expired',displayed:null}).result[0],/动作未完成.*过期/);
});
test('a timed action keeps its own stage beside the failed turn',()=>{
  const r=round();
  r.status='failed';r.reason='stream';r.plan.action='sleep';
  for(const [stage,notice] of [['started',/已开始.*等待结算/],['completed',/已完成/],['cancelled',/已中断.*未结算/]]){
    const execution={action:'sleep',stage,start:r.start,until:r.end};
    if(stage!=='started')execution.at=r.end;
    const {result}=explain(readTrajectory(page({...r,execution})).rows[0]);
    assert.match(result[0],notice);
    assert.match(result[1],/回合未完成.*响应流异常/);
  }
});
test('a pause or glance is not a physical action; displayed does not require a speech forecast',()=>{
  const r=round();
  r.sense.contact='near';
  for(const plan of [null,{...r.plan,action:null,focus:'glance'},{...r.plan,action:'attention',focus:'glance'}]){
    const d=explain(readTrajectory(page({...r,plan})).rows[0]);
    assert.doesNotMatch(JSON.stringify(d),/已执行|动作未识别|没有收到/);
    if(plan)assert.match(d.action,/看你一眼/);
  }
  assert.match(explain({...r,trigger:'ambient',plan:{action:'attention',focus:'glance'}}).action,/看你一眼/);
  const d=explain(readTrajectory(page({...r,displayed:r.end+1})).rows[0]);
  assert.match(d.attention.join(''),/已完整显示/);
  assert.doesNotMatch(d.attention.join(''),/没有选择开口|尚无完整文字回执/);
});
test('bad schema or pagination cannot become an empty history or relay free text',()=>{
  for(const bad of [null,{unavailable:true},{v:1,rows:[]},page({...round(),reason:'private'}),
    page({...round(),recall:[{...round().recall[0],kind:'private'}]}),
    page({...round(),plan:{...round().plan,action:'private'}}),page(round(1),round(2)),
    page(round(2),round(2)),page(...Array.from({length:11},(_,i)=>round(30-i)))])
    assert.equal(readTrajectory(bad),null);
  assert.equal(readTrajectory(page(round()),41),null);
  assert.deepEqual(readTrajectory(page()),page());
  const slice={v:1,rows:Array.from({length:10},(_,i)=>round(50-i)),more:true};
  assert.deepEqual(readTrajectory(slice),slice);
  assert.deepEqual(readTrajectory(page(round(40)),41),page(round(40)));
});
test('manual page requests only; a fixed read-only command, single in-flight, cursor on stdin',async()=>{
  const jobs=[];
  const launch=(program,args,opts)=>{
    const child=Object.assign(new EventEmitter(),{stdin:new PassThrough(),stdout:new PassThrough(),
      kill(){this.killed=true;}});
    jobs.push({program,args,opts,child});
    return child;
  };
  const load=trajectoryReader('room-host',{launch});
  for(const bad of [null,-1,1.2,'1',{},Infinity])assert.equal(await load(bad),null);
  assert.equal(jobs.length,0);
  const p=load(45);
  assert.equal(p,load(45));
  assert.equal(await load(50),null);
  assert.equal(jobs.length,1);
  const {program,args,opts,child}=jobs[0];
  assert.equal(program,'ssh');assert.equal(opts.shell,false);
  assert.equal(args.at(-2),'room-host');
  assert.equal(args.at(-1),residentNode()+`trajectory.mjs`);
  assert.equal(child.stdin.read().toString(),'45');
  child.stdout.end(JSON.stringify(page(round())));
  child.emit('close',0);
  assert.deepEqual(await p,page(round()));
  const q=load(0);jobs[1].child.stdout.end('private');jobs[1].child.emit('close',1);
  assert.equal(await q,null);
  const w=load(0);jobs[2].child.stdout.end('x'.repeat(100000));
  assert.equal(await w,null);
  assert(jobs[2].child.killed);
  assert.equal(await load("review",3),null);
  const review=load("review",7), report=jobs[3];
  assert.deepEqual(report.args,args);
  assert.equal(report.child.stdin.read().toString(),'"review"');
  report.child.emit("close",1);
  assert.equal(await review,null);
});

test("visit never looks like a call or message; silence, speech choice, actual display are distinct",()=>{
  const r=round();
  r.trigger="visit";r.sense.contact="arrival";r.plan.action="attention";
  r.plan.focus="stay";r.recall=[];r.plan.publicLine="should-not-be-stored";
  const sealed=readTrajectory(page(r));
  assert(!JSON.stringify(sealed).includes("should-not-be-stored"));
  const first=explain(sealed.rows[0]);
  assert.match(first.action,/到访/);
  assert.match(first.attention.join(""),/没有选择开口/);
  r.plan.focus="listen";r.plan.wantsSpeech=true;
  const next=explain(readTrajectory(page(r)).rows[0]);
  assert.match(next.attention.join(""),/选择在房间里开口/);
  assert.match(next.attention.join(""),/尚无画面回执/);
});

test('an invitation is not an incoming QQ message or an autonomous plan; old pages stay readable',()=>{
  const row=round(7);
  const data=readTrajectory(page({...row, trigger:'studio',origin:'invitation'}, round(6)));
  assert.equal(data.rows[0].trigger,'invitation');
  assert.match(explain(data.rows[0]).sense.join(''),/转达/);
  assert.equal(data.rows[1].trigger,'timer');
  assert.equal(readTrajectory(page({...row,trigger:'invitation'})).rows[0].trigger,'invitation');
  assert.equal(readTrajectory(page({...row,trigger:'studio',origin:'garbage'})).rows[0].trigger,'studio');
});
