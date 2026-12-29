import {test} from 'node:test';
import {usage,withRoom} from '../../../../packages/ema/runtime/tests/presence-fixture.mjs';
import {pairedActor} from './paired-fixture.mjs';
import {residentNode} from '../server/identity.mjs';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {readLongReview,readTrajectory,trajectoryReader} from '../server/trajectory.mjs';
import {explain,outcomeHint,reviewHints} from '../client/trajectory.mjs';
import {title} from '../client/room-log.mjs';

function round(id=41){
  const before={at:'night',hand:null,activity:'resting',page:null,revision:12};
  return {id,start:1797583504,end:1797583510,due:1797583504,next:1797583690,
    step:'done',status:'ok',trigger:'timer',before,
    sense:{at:'night',hand:null,near:[],changes:[{kind:'missing',book:0,zone:'night'}],
      lines:0,previous:false,items:0,page:null,row:null},
    recall:[{kind:'reading',book:0,at:'night',page:1,row:8,follow:'not_resumed'}],
    plan:{action:'rest',seconds:180,to:null,book:null,item:null,untilEnd:false},
    after:{...before,revision:13},reason:null};
}
const page=(...rows)=>({v:1,rows,more:false});
const read=row=>readTrajectory(page(row)).rows[0];
const show=row=>explain(read(row));
function recorded(action,stage,id){
  const row=round(id);
  row.plan.action=action;
  row.execution={action,stage,at:row.end};
  if(stage==='applied')row.execution.revision=row.after.revision;
  return row;
}
test('a current observation has no menu; legacy choices are still validated, not execution',()=>{
  const current=recorded('rest','applied'),old=round(40);
  Object.assign(old.sense,{actions:['rest','move'],skills:['hug']});
  const batch=page(current,old);
  assert.deepEqual(readTrajectory(batch),batch);
  assert.match(show(current).result[0],/已执行/);
  assert.doesNotMatch(show(old).result.join(''),/已执行/);
  for(const menu of [{actions:null},{actions:['secret']},{skills:['secret']}])
    assert.equal(readTrajectory(page({...old,sense:{...old.sense,...menu}})),null);
});
test('only typed fields survive, including id zero; a missing book has no remote location',()=>{
  const r=recorded('rest','applied'),privateText='not-in-the-inspector';
  const expected=structuredClone(page(r));
  for(const o of [r,r.sense,r.sense.changes[0],r.recall[0],r.plan,r.before,r.after,r.execution]){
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
  let d=show(r);
  assert.match(d.action,/拿起/);
  assert.match(d.result[0],/动作结果未确认/);
  assert.doesNotMatch(d.result.join(''),/已执行|手持/);
  assert.match(d.result.at(-1),/计划重试/);
  r.reason='timeout';r.step='model';r.plan=null;
  d=explain(r);
  assert.match(d.plan[0],/没有记录/);
  assert.match(d.result[0],/决策超时/);
  const pending={...r,next:null,after:null,end:null,reason:null};
  for(const [status,notice] of [['interrupted',/已中断/],['running',/进行中/]])
    assert.match(show({...pending,status}).result[0],notice);
  const budget=show({...pending,status:'budget',step:'reserve',sense:null});
  assert.match(budget.result[0],/预算不足/);
  assert.doesNotMatch(JSON.stringify(budget),/未请求模型|没有执行动作/);
});
test('a later turn failure does not undo an applied World action',()=>{
  const r=recorded('rest','applied');
  for(const [status,notice] of [['failed',/决策超时/],['budget',/预算不足/],['expired',/已过期/],['interrupted',/已中断/]]){
    const row={...r,status,reason:status==='failed'?'timeout':null};
    const {result}=show(row);
    assert.match(result[0],/已执行.*#13/);
    assert.match(result[1],notice);
    assert.doesNotMatch(result.join(''),/回合完成|没有执行动作|没有触发画面/);
  }
  const failed={...r,status:'failed',reason:'action'};
  assert.match(explain(failed).result[1],/回合未完成/);
  for(const step of ['execute','done',undefined]){
    assert.match(explain({...failed,step}).result[0],/已执行/);
    assert.doesNotMatch(explain({...failed,step,execution:undefined}).result.join(''),/已执行|后续动作|动作未完成/);
  }
});
test('a completed turn can display speech even when its action failed',()=>{
  const r=recorded('shelf','failed');
  for(const [status,reason] of [['ok','action'],['ok',null],['expired','action']]){
    const {result,attention}=show({...r,step:'execute',displayed:r.end,status,reason});
    assert.match(result[0],/动作未完成/);
    assert.match(attention.join(''),/文字已完整显示/);
    assert.doesNotMatch(result.join(''),/已执行|现场版本|没有触发画面/);
    if(status==='expired')assert.match(result.join(''),/动作未完成.*过期/);
  }
});
test('one task can have several independent actions; later device facts do not overwrite a commit',()=>{
  const first=recorded('rest','applied',41),last=recorded('shelf','failed',42);
  for(const row of [first,last]) Object.assign(row,{turn:41,status:'failed',reason:'timeout'});
  first.after={...first.after,at:'desk',revision:14};
  first.outbound={via:'computer',started:first.end,taken:first.end+1,opened:first.end+2,
    delivery:'sent',reported:first.end+3,text:'private',ticket:'private'};
  const rows=readTrajectory(page(last,first)).rows;
  assert.deepEqual(rows.map(r=>[r.id,r.turn,r.status]),[[42,41,'failed'],[41,41,'failed']]);
  assert.doesNotMatch(JSON.stringify(rows),/private/);
  const [b,a]=rows.map(explain);
  assert.match(a.result.join(''),/已执行.*#13.*决策超时.*已确认发送/);
  assert.doesNotMatch(a.result.join(''),/#14|回合完成/);
  assert.match(b.result.join(''),/动作未完成.*决策超时/);
  assert.doesNotMatch(b.result.join(''),/已执行|回合完成/);
});
test('a later step points to the original observation even off-page and keeps its own review',()=>{
  const step={...round(42),turn:41,sense:null,recall:[],trigger:'retry'};
  const d=show(step);
  assert.match(d.sense.join(''),/沿用.*#41.*观察.*召回/);
  assert.doesNotMatch(d.sense.join(''),/可选动作/);
  assert.deepEqual(d.recall,[]);
  const review={events:[],feeling:true,wish:true,prior:null,effect:null,wishes:[]};
  const reviewed=show({...step,review});
  assert.match(reviewed.recall.join(''),/感受.*牵挂/);
  assert.doesNotMatch(reviewed.recall.join(''),/没有.*召回/);
  for(const turn of [undefined,42])assert.doesNotMatch(show({...step,turn}).sense.join(''),/沿用/);
});
test('review distinguishes an offered memory from a response and drops private text',()=>{
  const base=round(4);
  const review={events:[{source:'room',action:'hug',status:'cancelled',turn:null,at:base.start-1,
    used:true,location:'never'}],feeling:true,wish:true,prior:2,effect:'offered',wishes:[2],text:'never'};
  const batch=page({...base,review,plan:null,sense:null,recall:[],after:null});
  const filtered=readTrajectory(batch);
  assert.doesNotMatch(JSON.stringify(filtered),/never/);
  const hints=reviewHints(filtered.rows[0].review).join(' ');
  assert.match(hints,/拥抱：已中断/);
  assert.match(hints,/已提供，未确认回应/);
  assert.doesNotMatch(hints,/已完成/);
  assert.match(reviewHints({...review,effect:'echo'}).join(' '),/又想起/);
  review.events[0].action='arbitrary';
  assert.equal(readTrajectory(batch),null);
});
test('a cause supplements a Room receipt, never substitutes for its outcome',()=>{
  const at=round().end,detail={phase:'prepare',cause:'permission'};
  const receipts=['cancelled','rejected','failed','unconfirmed'].map((status,i)=>
    ({at,action:'hug',status,...(i<2&&{detail})}));
  const report=readLongReview({v:1,days:30,at,rows:[],receipts},7,at);
  assert.deepEqual(report.receipts,receipts);
  const lines=report.receipts.map(outcomeHint);
  assert.match(lines[0],/已中断.*权限不可用/);
  assert.match(lines[1],/未执行.*权限不可用/);
  assert.match(lines[2],/动作未完成/);
  assert.match(lines[3],/结果未知/);
});
test('a legacy contact option is not an attempt; a real receipt can lack device details',()=>{
  const course={change:'offered',channel:'outside',company:'away',opening:true,ref:3};
  const r={...round(),plan:null,course};
  assert.equal(read(r).outbound,undefined);
  assert.doesNotMatch(show(r).result.join(''),/选择联系|已确认发送/);
  course.change='attempt';
  assert.match(show(r).result.join(''),/选择联系，尚无回执/);
  Object.assign(course,{reported:r.end,delivery:'sent',text:'private'});
  assert.deepEqual(read(r).outbound,{reported:r.end,delivery:'sent'});
  assert.match(show(r).result.join(''),/已确认发送，不表示已读/);
});
test('a device or a displayed pose remains visible without a successful task or a physical plan',()=>{
  const r=round();
  r.plan=null;r.status='expired';
  r.outbound={via:'phone',started:r.end,delivery:'cancelled'};
  const d=show(r);
  assert.match(d.plan.join(''),/选了手机/);
  assert.doesNotMatch(d.plan.join(''),/没有.*决定/);
  assert.match(d.result.join(''),/过期.*取消/);
  assert.doesNotMatch(d.result.join(''),/现场改变|没有触发画面/);
  assert.match(explain({...r,shown:r.end+1}).attention.join(''),/已渲染/);
});
test('the bridge checks the action and the receipt shape; missing evidence stays unknown',()=>{
  const r=round(),instant={action:'rest',stage:'applied',at:r.end};
  const bare=show(r);
  assert.match(bare.result.join(''),/动作.*未确认/);
  assert.doesNotMatch(bare.result.join(''),/已执行|正式决定/);
  assert.doesNotMatch(explain({...r,execution:instant}).result.join(''),/#13/);
  for(const turn of [0,-1,1.5,'secret',r.id+1]) assert.equal(readTrajectory(page({...r,turn})),null);
  for(const execution of [{...instant,action:'move'},{...instant,stage:'started'},
    {...instant,stage:'unknown'},{...instant,at:null},{...instant,at:r.end+1},{...instant,revision:'secret'}])
    assert.equal(readTrajectory(page({...r,execution})),null);
  r.plan.action='sleep';
  const timed={action:'sleep',stage:'completed',start:r.start,until:r.end,at:r.end};
  for(const execution of [{...instant,action:'sleep'},{...timed,stage:'started'},
    {...timed,at:r.end-1},{...timed,stage:'cancelled',at:r.end+1},{...timed,at:undefined}])
    assert.equal(readTrajectory(page({...r,execution})),null);
  // The task bounds the start, not a later settlement. Old rows can omit its end.
  assert.equal(readTrajectory(page({...r,end:r.start,execution:{...timed,start:r.start+1}})),null);
  for(const end of [r.start,undefined]){
    const safe=read({...r,end,execution:{...timed,token:'private'}});
    assert.deepEqual(safe.execution,timed);
  }
  r.plan.action='lamp_dim';
  assert.equal(readTrajectory(page({...r,execution:{...timed,action:'lamp_dim'}})),null);
});
test('a timed action keeps its own stage beside the failed turn',()=>{
  const r=round();
  r.status='failed';r.reason='stream';r.plan.action='sleep';
  for(const [stage,notice] of [['started',/已开始.*等待结算/],['completed',/已完成/],['cancelled',/已中断/]]){
    const execution={action:'sleep',stage,start:r.start,until:r.end};
    if(stage!=='started')execution.at=r.end;
    const {result}=show({...r,execution});
    assert.match(result[0],notice);
    assert.match(result[0],stage==='started'?/16:45:04/:/16:45:10/);
    assert.match(result[1],/回合未完成.*响应流异常/);
  }
});
test('a pause or glance is not a physical action; displayed does not require a speech forecast',()=>{
  const r=round();
  r.sense.contact='near';
  for(const plan of [null,{...r.plan,action:null,focus:'glance'},{...r.plan,action:'attention',focus:'glance'}]){
    const d=show({...r,plan});
    assert.doesNotMatch(JSON.stringify(d),/已执行|动作未识别|没有收到/);
    if(plan)assert.match(d.action,/看你一眼/);
  }
  assert.match(explain({...r,trigger:'ambient',plan:{action:'attention',focus:'glance'}}).action,/看你一眼/);
  const d=show({...r,displayed:r.end+1});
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

test("the inspector keeps the original page's movement and caption receipts independent",t=>withRoom(async r=>{
  Object.assign(r.view,{at:"seat",seat:"sofaInner",activity:"read",actions:["listen"]});
  r.l.respond=async view=>{
    await view.room("listen",{object:"visitor"},()=>{});
    return {usage,speech:"等我看完这一页。",note:"private note"};
  };
  const p=await pairedActor(t,r,{present:offer=>offer.kind==="say"});
  p.page.enter();
  await r.tick(1);
  await p.flush();
  assert.deepEqual(p.offers.map(x=>x.kind),["listen","say"]);
  const [row]=readTrajectory(r.batch(2)).rows;
  assert.equal(row.trigger,"visit");
  assert.equal(row.sense.visitor,"seat");
  assert.equal(row.plan.gesture,"listen");
  assert(row.notShown && row.displayed);
  assert(!row.shown && !row.notDisplayed);
  const shown=explain(row);
  assert.match(shown.sense.join(""),/邻座/);
  assert.match(shown.attention.join(""),/动作未呈现.*文字已完整显示/);
  assert.doesNotMatch(JSON.stringify([row,shown]),/private note|等我看完这一页|动作已呈现/);
}));

test("an earlier visit remains readable without confusing it with a call or message",()=>{
  const r=round();
  r.trigger="visit";r.sense.contact="arrival";r.plan.action="attention";
  r.plan.focus="stay";r.recall=[];r.plan.publicLine="should-not-be-stored";
  const sealed=read(r);
  assert(!JSON.stringify(sealed).includes("should-not-be-stored"));
  const first=explain(sealed);
  assert.match(first.action,/到访/);
  assert.doesNotMatch(first.attention.join(""),/选择开口|完整显示/);
  r.plan.focus="listen";r.plan.wantsSpeech=true;
  const next=show(r);
  assert.match(next.attention.join(""),/选择在房间里开口/);
  assert.match(next.attention.join(""),/尚无画面回执/);
});

test('an invitation is not an incoming QQ message or an autonomous plan; old pages stay readable',()=>{
  const row=round(7);
  const data=readTrajectory(page({...row, trigger:'studio',origin:'invitation'}, round(6)));
  assert.equal(data.rows[0].trigger,'invitation');
  assert.match(explain(data.rows[0]).sense.join(''),/转达/);
  assert.equal(data.rows[1].trigger,'timer');
  assert.equal(read({...row,trigger:'invitation'}).trigger,'invitation');
  assert.equal(read({...row,trigger:'studio',origin:'garbage'}).trigger,'studio');
});
