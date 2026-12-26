import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PassThrough} from 'node:stream';
import {EventEmitter} from 'node:events';
import {initial,step,perform,liveStage,mergeHome,residentPose} from '../scene/entry.mjs';
import {together} from '../client/together.mjs';
import {proximity} from '../client/contact.mjs';
import {contactBridge,signalPacket,receipt} from '../server/contact.mjs';
import {V,rot} from '../rig/math.mjs';
import {attend} from '../rig/attention.mjs';
import {readTrajectory} from '../server/trajectory.mjs';
import {explain} from '../client/trajectory.mjs';
const cfg=JSON.parse(readFileSync(new URL('../client/tuning.json',import.meta.url)));
const uuid='12345678-1234-1234-1234-123456789012';
const draining=()=>new Promise(r=>setImmediate(r));

test('same sofa, no modes: load and C do not signal; a seat does not call; E never runs come',async()=>{
  const old=[globalThis.document,globalThis.addEventListener,globalThis.performance];
  const taps={},sent=[],labels=[];
  let now=12000,choice='stay',n=0;
  const s=initial();liveStage(s);
  const frame={status:'ready',activity:'reading',age:1,seq:10,
    habitat:{v:1,at:'sofaWindow',hand:null,revision:1,layout:0,vase:false,bins:{table:[10,9,8],tray:[],night:[],sofa:[]},version:null,page:null}};
  function api(key,p){
    if(key==='resident')return Promise.resolve(frame);
    sent.push({key,...p});
    if(p.op==='call')return Promise.resolve({ok:true,id:++n,focus:choice,remaining:5800,revision:1,cue:p.cue});
    return Promise.resolve({ok:true});
  }
  try{
    globalThis.performance={now:()=>now};
    globalThis.document={hidden:false,querySelector:()=>({}),addEventListener:(k,v)=>taps[k]=v};
    globalThis.addEventListener=(k,v)=>taps[k]=v;
    const room=together(api,x=>labels.push(x),()=>({s,ai:{mergeHome,residentPose}}));
    async function walk(frames){
      for(let j=0;j<frames;j++){
        step(s,{x:0,z:0},cfg,1/60);now+=1000/60;
        if(j%12===0){room.tick();await draining();}
      }
    }
    await draining();room.tick();await walk(100);
    room.info();
    assert.deepEqual(sent,[]);
    assert.equal(s.activities.actors[1].task,'read');
    const before=[s.a.x,s.a.z,s.a.yaw];
    perform(s,'mySofa');await walk(1500);
    assert.equal(s.house.local,false);
    assert.equal(proximity(s),'beside');
    assert(sent.some(p=>p.cue==='beside'));
    assert(sent.every(p=>p.key==='contact'&&p.op==='near'&&!p.confirm));
    assert.equal(s.activities.actors[1].task,'read');
    assert.deepEqual([s.a.x,s.a.z,s.a.yaw],before);
    await Promise.all([room.contact.call(),room.contact.call()]);
    assert.equal(sent.filter(p=>p.op==='call').length,1);
    assert.equal(s.house.attention,undefined);
    assert.equal(sent.at(-1).confirm,true);
    await room.contact.call();
    assert.equal(sent.filter(p=>p.op==='call').length,1);
    assert.match(labels.at(-1),/上次选择：未要求转头/);
    now+=46000; // use a new, eligible call rather than bypassing the cooldown
    choice='listen';
    await room.contact.call();
    assert.equal(s.house.attention.kind,'listen');
    assert.equal(s.house.local,false);
    await walk(30);
    const pose={q:rot(0,-Math.PI/2),head:rot(.32,-Math.PI/2),hip:V(s.a.x,.46,-s.a.z)};
    const hit=attend(s,{hip:V(s.p.x,.46,-s.p.z)},pose);
    assert.equal(hit,2);
    room.contact.rendered(hit);room.contact.rendered(hit);await draining();
    assert.equal(sent.filter(x=>x.op==='shown').length,1);
    assert.equal(s.activities.actors[1].task,'read');
    await walk(420);assert.equal(s.house.attention,undefined);
    assert.equal(s.house.revision,1);
    document.hidden=true;taps.visibilitychange();await draining();
    assert.equal(sent.at(-1).op,'gone');
    await room.contact.call();assert.equal(n,2);
    taps.pagehide();
  }finally{
    delete globalThis[Symbol.for('HD0.shared.books')];
    for(const [i,k] of ['document','addEventListener','performance'].entries()){
      if(old[i]===undefined)delete globalThis[k];else globalThis[k]=old[i];
    }
  }
});

test('walls, behind, distant: no nearby sight; gaze tracks left and right with no snap or lingering offset',()=>{
  const s={a:{x:1,z:4.3,yaw:Math.PI},p:{x:1,z:4.7}};
  assert.equal(proximity(s),null);
  s.a={x:2.25,z:2,yaw:-Math.PI/2};s.p={x:3.25,z:2};
  assert.equal(proximity(s),null);
  s.p.x=1.9;assert.equal(proximity(s),'near');
  s.p.x=.48;assert.equal(proximity(s),null);
  s.house={revision:7,attention:{cue:'beside',revision:7,id:31,kind:'glance',start:0,duration:3}};
  for(const sign of [1,-1]){
    let prev=rot(.34),peak=0,ack=false;
    for(let f=0;f<200;f++){
      s.now=f/60;
      const g={q:rot(0),head:rot(.34),hip:V(0,.48,0)};
      if(attend(s,{hip:V(sign*.6,.48,0)},g))ack=true;
      assert(prev.angleTo(g.head)<.115);
      prev=g.head;peak=Math.max(peak,V(0,0,1).applyQuaternion(g.head).x*sign);
    }
    assert(peak>.74&&ack);assert(prev.angleTo(rot(.34))<.001);
  }
  s.now=.5;s.house.local=true;
  assert.equal(attend(s,{},{}),null);
});

test('bridge: bounded channel and explicit calls only, no replay',async()=>{
  const jobs=[];
  function launch(cmd,args){
    const child=Object.assign(new EventEmitter(),{stdin:new PassThrough(),stdout:new PassThrough(),kill(){this.killed=true;}});
    jobs.push({cmd,args,child});return child;
  }
  const gate=contactBridge('room-host',{launch});
  const payload={op:'call',cue:'beside',revision:2};
  assert.equal((await gate.send(uuid,payload)).ok,false);
  assert.equal(signalPacket(uuid,{...payload,op:'near',cue:'voice'}),null);
  assert.equal(jobs.length,0);
  const first=gate.send(uuid,{...payload,confirm:true,name:'private',text:'private',x:1});
  assert.equal((await gate.send(uuid,{...payload,confirm:true})).reason,'busy');
  const {cmd,args,child}=jobs[0];
  assert.equal(cmd,'ssh');assert.match(args.at(-1),/owner\.mjs --attention$/);
  assert.deepEqual(JSON.parse(child.stdin.read().toString()),{...payload,client:uuid});
  const r={ok:true,id:44,focus:'glance',remaining:2500,revision:2,cue:'beside'};
  child.stdout.write(JSON.stringify({...r,memo:'private'})+'\n');
  assert.deepEqual(await first,r);
  assert.equal(receipt({...r,focus:'private'},payload).ok,false);
  const second=gate.send(uuid,{op:'shown',id:44,revision:2});
  child.emit('close',1);
  assert.equal((await second).reason,'unconfirmed');assert.equal(jobs.length,1);
  gate.close();
});
test('inspector separates a cue, a choice and a rendered pose, and excludes free text',()=>{
  const at={at:'sofaWindow',hand:null,page:4,revision:2,activity:'reading'};
  const row={id:8,start:1797583504,end:1797583511,due:1797583504,next:1797583811,
    status:'ok',step:'done',trigger:'call',reason:null,before:at,after:at,
    sense:{contact:'beside',at:at.at,hand:null,near:[],changes:[],actions:['attention'],items:0,lines:0,previous:false,page:4,row:1},
    recall:[],plan:{focus:'glance',action:'attention',seconds:null,untilEnd:false,item:null,book:null,to:null}};
  function view(){
    const value=readTrajectory({v:1,rows:[row],more:false});
    assert(value&&!JSON.stringify(value).includes('private'));return explain(value.rows[0]);
  }
  row.sense.name='private';row.plan.note='private';
  assert.match(view().sense.join(),/呼唤.*邻座/);
  assert.match(view().attention.join(),/尚无画面回执/);
  row.shown=row.end+1;assert.match(view().attention.join(),/已渲染/);
  row.plan.focus='stay';
  assert.match(view().attention.join(),/没有请求转头/);
  assert.doesNotMatch(view().attention.join(),/选择继续专注/);
  delete row.shown;delete row.plan.focus;row.trigger='timer';row.plan.action='read';
  assert.match(view().attention.join(),/未确认/);
  row.status='failed';row.trigger='call';row.reason='timeout';row.plan=null;
  assert.match(view().result.join(),/超时/);
  assert.doesNotMatch(view().attention.join(),/已渲染/);
});
