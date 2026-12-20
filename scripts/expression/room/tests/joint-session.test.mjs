import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import * as ai from "../scene/entry.mjs";
import { cleanView } from "../scene/room-policy.mjs";

const cfg=JSON.parse(readFileSync(new URL("../client/tuning.json",import.meta.url)));
const epoch=1797696200;
function room(at="desk"){
  const s=ai.initial();
  ai.liveStage(s);
  ai.setWorldObjects(s,true);
  const frame={status:"ready",activity:"resting",age:0,timing:{at:epoch,seq:1},
    habitat:{v:1,at,hand:null,revision:3,layout:0,vase:false,
      bins:{table:[10,9,8],tray:[],night:[2],sofa:[]},version:null,page:null},
    home:{v:1,rev:1,active:null,available:[],state:[0,0,0,0,2,0],plants:[[0,87],[5,3],[80,50],[15,31]]}};
  const merge=()=>ai.mergeHome(s,frame,ai.residentPose);
  const tick=(seconds=1,inp={x:0,z:0})=>{
    for(let i=0;i<seconds*30;i++)ai.step(s,inp,cfg,1/30);
  };
  assert(merge());
  tick();
  const accept=skill=>{
    const t=ai.offerTurn(s);
    assert(t.view.actions.includes(skill));
    assert(!ai.answerTurn(s,t,{skill},"fixture"));
    assert(!s.house.joint);
    assert(ai.confirmCompany(s,true));
    return t.port;
  };
  const settle=port=>{
    for(let i=0;i<55&&port.receipt.stage==="started";i++)tick();
    assert.equal(port.receipt.stage,"completed");
  };
  const advance=()=>{
    frame.timing.seq++;
    frame.timing.at=epoch+Math.floor(s.now);
    frame.home.rev++;
    frame.habitat.revision++;
  };
  const poll=()=>{
    for(let i=0;i<30;i++){
      frame.timing.at=epoch+Math.floor(s.now);
      frame.timing.seq++;
      merge();
      tick();
    }
    assert.equal(s.house.revision,frame.habitat.revision);
  };
  return {s,frame,merge,tick,accept,settle,advance,poll};
}

for(const skill of ["sleep_with","game_with","pillow"])test(skill+": entry is not departure",()=>{
  const {s,tick,accept,settle,advance,merge}=room(skill==="pillow"?"sofaWindow":"desk");
  if(skill==="pillow"){ai.perform(s,"mySofa");tick(20);}
  const p=accept(skill);
  assert.equal(ai.offerTurn(s).view.phase,"joining");
  advance();
  assert(merge());
  settle(p);
  const t=ai.offerTurn(s);
  assert.equal(t.view.phase,"joined");
  assert(cleanView(t.view));
  if(skill==="sleep_with")assert.equal(t.view.activity,"sleep");
  assert(t.view.actions.includes("leave"));
  assert(!t.view.actions.includes("invite"));
  assert(!t.view.actions.includes("tv"));
  assert(ai.answerTurn(s,t,{skill:"leave"},"exit"));
  assert.equal(ai.offerTurn(s).view.phase,"blocked");
  tick(12);
  assert(!s.house.joint&&!s.daily&&!s.sofa?.pillow);
  assert.equal(p.receipt.stage,"completed");
  assert.equal(ai.offerTurn(s).view.phase,"solo");
});

test("a local stop still works after entry; it cannot end an unrelated personal task",()=>{
  const {s,tick,accept,settle}=room();
  settle(accept("game_with"));
  ai.commitVisitor(s,"停");
  tick(16);
  assert(!s.daily&&!s.house.joint);
  ai.perform(s,"personal:tv");
  tick(1);
  const playing=s.daily;
  assert(playing?.solo);
  ai.pauseCompany(s);
  assert.equal(s.daily,playing);
  assert.notEqual(playing.phase,"leaving");
});

test("a requested seat change survives cancellation of an unfinished joint approach",()=>{
  const {s,tick,accept}=room();
  const p=accept("sleep_with");
  tick(1);
  ai.perform(s,"mySofa");
  tick(30);
  assert.equal(p.receipt.stage,"cancelled");
  assert(!s.daily&&!s.house.joint);
  assert.equal(ai.surroundings(s).seat,"sofa");
});

for(const cue of ["WASD","walkOut","wheel"])test(cue+": an independent exit retains only the other clock until superseded",()=>{
  const {s,tick,accept,settle,frame,advance,poll}=room();
  settle(accept("sleep_with"));
  ai.perform(s,"activity:leave:1");
  tick();
  assert.equal(s.daily?.phase,"doing");
  if(cue==="wheel"){
    const card=ai.pointRain(s), trail=["personal","carry","rest"];
    const sheet=ai.expandRain(s,card,trail);
    assert.equal(sheet.choices.find(x=>x.id==="leave").label,"轻轻起床");
    assert(ai.chooseRain(s,card,trail,"leave",sheet.token,{perform:cmd=>ai.perform(s,cmd)}));
  }else if(cue==="WASD")tick(.3,{x:1,z:0});
  else ai.perform(s,cue);
  tick(18);
  assert(!s.house.joint&&!s.night?.slots[0]);
  assert.equal(s.night.slots[1].phase,"doing");
  const me={...s.p};
  advance();
  const at=frame.timing.at;
  frame.home.active=["cook",at,at+54];
  poll();
  assert(!s.night?.slots[1]);
  assert.equal(ai.homePose(s).residentWork?.id,"cook");
  assert.equal(s.p.x,me.x);
  assert.equal(s.p.z,me.z);
});

test("same-target revisions do not cancel work but a genuine move must win even during approach",()=>{
  const {s,tick,accept,advance,merge,poll,frame}=room();
  const p=accept("game_with");
  tick(.5);
  advance();
  assert(merge());
  tick(.5);
  assert.equal(p.receipt.stage,"started");
  advance();
  frame.habitat.at="sofaInner";
  poll();
  assert(!s.daily&&!s.house.joint);
  assert.equal(p.receipt.stage,"cancelled");
  assert.equal(ai.offerTurn(s).view.fish,"sofa");
});

test("water interlude retains the visitor's exit without granting control of the other sleeper",()=>{
  const {s,tick,accept,settle}=room();
  settle(accept("sleep_with"));
  ai.perform(s,"activity:break:0");
  tick(60);
  assert.equal(s.night.slots[0].phase,"doing");
  const other=s.night.slots[1];
  ai.perform(s,"activity:leave:0");
  tick(15);
  assert(!s.night.slots[0]);
  ai.perform(s,"life:end");
  tick(8);
  assert.equal(s.night.slots[1],other);
  assert.equal(other.phase,"doing");
});

for(const skill of ["meal_with","tv","web_with"])test(skill+": stop while waiting never starts a second job",()=>{
  const {s,tick,accept}=room();
  const p=accept(skill);
  tick(skill==="meal_with" ? 0.5 : 24);
  assert.equal(p.receipt.stage,"started");
  ai.pauseCompany(s);
  tick(15);
  assert.equal(p.receipt.stage,"cancelled");
  assert(!s.daily&&!s.house.joint&&!s.meal);
});

test("a concurrent gesture can end without consuming the session or the user's next destination",()=>{
  const {s,tick,accept,settle,advance,frame,poll}=room();
  settle(accept("game_with"));
  const joined=s.house.joint;
  const t=ai.offerTurn(s);
  assert(ai.answerTurn(s,t,{skill:"nod"},"response"));
  tick(4);
  assert.equal(t.port.receipt.stage,"completed");
  assert.equal(joined,s.house.joint);
  ai.perform(s,"mySofa");
  tick(25);
  // The remaining player may keep the game. The visitor is no longer playing.
  assert.deepEqual(s.activities.shared.members,[1]);
  assert.equal(ai.offerTurn(s).view.phase,"blocked");
  assert.deepEqual(ai.surroundings(s),{seat:"sofa",activity:"sit"});
  const me={...s.p};
  advance();
  frame.habitat.at="bed";
  poll();
  assert(!s.daily&&!s.house.joint);
  assert.equal(s.p.x,me.x);
  assert.equal(s.p.z,me.z);
  assert.equal(ai.surroundings(s).seat,"sofa");
});

test("an already occupied screen relinquishes its local pose on a new authoritative job",()=>{
  const {s,tick,accept,frame,poll}=room();
  const p=accept("tv");
  tick(24);
  assert.equal(s.daily.phase,"waiting");
  const start=epoch+Math.floor(s.now);
  frame.home.rev++;
  frame.home.active=["cook",start,start+54];
  // Home clock may move ahead of the habitat clock. Do not fake a habitat move.
  poll();
  assert.equal(p.receipt.stage,"cancelled");
  assert(!s.daily&&!s.house.joint);
  assert.equal(ai.homePose(s).residentWork?.id,"cook");
});


import {nightStage} from "../rig/night.mjs";
import {walks} from "../scene/goals.mjs";

const xy = (w) => [w.x,w.z];
const distance = (x,y) => Math.hypot(x[0]-y[0],x[1]-y[1]);
for (const at of ["desk","sofaInner","sofaWindow"]) {
  test(at+": a confirmed approach overlaps, never borrows a berth or runs through the partner",()=>{
    for (const hz of [15,30,60]) {
      const {s,tick,accept}=room(at);
      if(at==="sofaInner"){
        ai.perform(s,"mySofa");tick(25);
        assert(s.places.roles.every(r=>r.seat==="sofa"));
      }
      const p=accept("sleep_with"), people=[s.p,s.a];
      const start=people.map(xy), first=[null,null], length=[0,0];
      let prev=start,overlap=0,waiting=false;
      for(let n=0;n<20*hz&&p.receipt.stage==="started";n++){
        ai.step(s,{x:0,z:0},cfg,1/hz);
        const pos=people.map(xy);
        const delta=pos.map((q,j)=>distance(q,prev[j]));
        assert(distance(...pos)>.36);
        if(delta.every(v=>v>.07/hz))overlap++;
        for(const j of [0,1]){
          assert(delta[j]<1.1/hz);
          if(distance(pos[j],start[j])>.04)first[j]??=n/hz;
          length[j]+=delta[j];
          if(s.daily?.phase==="going"&&nightStage(s).roles[j]?.k>.4){
            assert(distance(pos[j],walks.Bed.p[j])<.01);
            assert(!people[j].lift);
            assert.equal(nightStage(s).cover[j],0);
            waiting=true;
          }
        }
        prev=pos;
      }
      assert.equal(p.receipt.stage,"completed");
      assert(first.every(t=>t!=null&&t<2));
      assert(overlap>hz*.65);
      assert(waiting);
      assert(length[0]<5.2 && length[1]<4.5);
      for(const j of [0,1])assert(distance(prev[j],walks.Bed.p[j])<.01);
    }
  });
}

test("a witnessed independent bedtime moves through a visitor's approach; a solo trip never summons a companion",()=>{
  for(const arrival of [null,.6,2.4]){
    const {s,tick,advance,merge,frame}=room();
    const start=xy(s.a);
    ai.perform(s,"activity:task:0:sleep");
    if(!arrival){
      tick(21);
      assert.deepEqual(xy(s.a),start);
      assert.equal(s.night.slots[0].phase,"doing");
      assert(!s.night.slots[1]&&!s.house.joint);
      continue;
    }
    tick(arrival);
    assert.equal(s.places.roles[0].phase,"walk");
    advance();
    const when=frame.timing.at;
    frame.home.active=["sleep",when,when+3600];
    frame.habitat.at="night";
    assert(merge());
    let down=false,walking=false;
    for(let i=0;i<18*30;i++){
      if(i%12===0){
        frame.timing.at=epoch+Math.floor(s.now);
        frame.timing.seq++;
        assert(merge());
      }
      const prev=xy(s.a);
      tick(1/30);
      assert(distance(xy(s.a),prev)<.04);
      const phase=s.places?.roles[1]?.phase;
      if(phase==="walk")walking=true;
      if(phase==="in"&&ai.homePose(s).night?.slots[1]?.phase==="settling")down=true;
      if(i===3)assert.equal(phase,"out");
    }
    assert(down && walking);
    assert(!s.house.joint&&!s.night.slots[1]);
    assert.equal(s.house.dwelling.active[1],when);
    assert.equal(s.night.slots[0].phase,"doing");
    assert.equal(ai.homePose(s).night.slots[1].phase,"doing");
  }
});

test("withdrawal retires the unfinished journey, including support, never promotes a pending leg to private sleep",()=>{
  for(const cue of ["mySofa","walkOut","activity:leave:0","WASD","release"]){
    for(const delay of [1,5.7]){
      const {s,tick,accept}=room();
      const port=accept("sleep_with");
      tick(delay);
      if(cue==="WASD")tick(.35,{x:1,z:0});
      else ai.perform(s,cue);
      tick(25);
      assert.equal(port.receipt.stage,"cancelled");
      assert(!s.daily&&!s.house.joint&&!s.night?.slots[1]);
      assert.notEqual(s.places?.roles[1]?.want,"Bed");
      assert(distance(xy(s.a),walks.Bed.p[1])>.35);
      if(cue==="mySofa")assert.equal(s.places.roles[0].seat,"sofa");
    }
  }
});

test("a reported bedside destination without a sleep job is only a seat, even during a solo approach",()=>{
  const {s,tick,frame,advance,merge}=room();
  ai.perform(s,"activity:task:0:sleep");
  tick(.6);
  const start=xy(s.a);
  advance();frame.habitat.at="bed";
  assert(merge());
  tick(.1);
  assert.equal(s.places.roles[1].phase,"out");
  assert(distance(start,xy(s.a))<.05);
  tick(19);
  assert.equal(s.places.roles[1].seat,"bed");
  assert.equal(s.night.slots[0].phase,"doing");
  assert(!ai.homePose(s).night.slots[1]);
  assert(!s.house.joint);
});


for(const family of ["meal","tea"]) test(family+": a stopped handoff is not a new invitation or an automatic resume",()=>{
  const {s,tick,accept}=room();
  if(family==="tea"){ai.perform(s,"mySofa");tick(20);}
  const p=accept(family==="meal"?"meal_with":"tea");
  for(let i=0;i<840 && s[family]?.phase!=="carry";i++)tick(.1);
  assert.equal(s[family]?.phase,"carry");
  const held=s[family];
  ai.perform(s,"release");
  tick(3);
  assert.equal(p.receipt.stage,"cancelled");
  assert.equal(s[family],held);
  assert.ok(held.stopped && !held.heating);
  assert.ok(!s.house.ask && !s.travel.lanes.length);
  ai.perform(s,family+":stow");tick(.2);
  assert.ok(!s[family] && !s.house.ask);
  ai.perform(s,"myBedSeat");tick(24);
  assert.equal(s.places.roles[0].seat,"bed");
  assert.ok(!s[family] && !s.house.joint && !s.house.pair);
});
test("switching away during meal approach revokes only that meeting",()=>{
  const {s,tick,accept}=room();
  const p=accept("meal_with");tick(1.25);
  ai.perform(s,"myBedSeat");tick(22);
  assert.equal(s.places.roles[0].seat,"bed");
  assert.equal(p.receipt.stage,"cancelled");
  assert.ok(!s.meal && !s.house.joint && !s.travel.lanes.length);
});

test("the seated spawn and the first scheduled step use the very same desk socket",()=>{
  for (const cmd of ["life:read","life:sleep","tea:read:1","meal:cook:1"]) {
    const s=ai.initial(), {x,z}=s.a;
    ai.perform(s,cmd);
    ai.step(s,{x:0,z:0},cfg,1/60);
    assert.ok(Math.hypot(s.a.x-x,s.a.z-z) < 1.35/60,cmd);
  }
});
