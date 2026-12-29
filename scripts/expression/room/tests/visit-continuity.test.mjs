import test from "node:test";
import assert from "node:assert/strict";
import * as ai from "../scene/entry.mjs";
import { paint, roomFrame, tick as step, until } from "./room-fixture.mjs";

const gap=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z);
function fixture(){
  const s=ai.initial();
  ai.liveStage(s);
  ai.setAffection(s,true);
  ai.setWorldObjects(s,true);
  const f={...roomFrame(),timing:{at:1797696200,seq:1},
    home:{v:1,rev:1,active:null,available:[],state:[0,0,0,0,2,0],plants:[[0,87],[5,3],[80,50],[15,31]]}};
  const sync=()=>ai.mergeHome(s,f,ai.residentPose);
  const next=()=>{f.habitat.revision++;f.timing.seq++;f.timing.at+=1;return sync();};
  assert(sync());
  step(s,45);
  return {s,f,sync,next};
}
function act(s,skill) {
  const t=ai.offerTurn(s);
  assert(t.view.actions.includes(skill),skill);
  assert(ai.answerTurn(s,t,{skill},"fresh"));
  return t;
}

test("live spokes and legacy prompts agree on the requester and never perform a draft",()=>{
  const {s}=fixture(), outputs=[],card=ai.pointRain(s),path=["people"];
  const menu=ai.expandRain(s,card,path),ports={compose:text=>outputs.push(text)};
  ai.bindVisit(s,ports);
  for(const [id,line] of [["hug","你可以抱抱我吗？"],["pat","你可以摸摸我的头吗？"],["kiss","你可以亲一下我的脸颊吗？"]]){
    assert(menu.choices.find(c=>c.id===id).label.startsWith("请她"));
    assert(ai.chooseRain(s,card,path,id,menu.token,ports));
    ai.perform(s,id==="hug"?id:id+"Me");
    assert.deepEqual(outputs.splice(0),[line,line]);
  }
  ai.perform(s,"patHer");
  ai.perform(s,"kissHer");
  assert.deepEqual(outputs,["我可以摸摸你的头吗？","我可以亲一下你的脸颊吗？"]);
  for (const words of ["可以抱抱我吗？","我可以抱你吗？","可以吗？"]){
    ai.commitVisitor(s,words);
    assert.equal(ai.answerTurn(s,ai.offerTurn(s),undefined,"words"),false);
    assert(!s.house.affection && !s.house.local);
  }
});

for(const kind of ["hug","pat","kiss","sofa"])test("same destination stays put across and after a live "+kind,()=>{
  const {s,f,next,sync}=fixture(), visitor={...s.p}, initial=structuredClone(f);
  const t=act(s,kind);
  const reports = [];
  t.trace.onEnd = (status, detail, shown) => reports.push([status, shown]);
  let contact=false, peak=0;
  for(let i=0;i<1500 && t.port.receipt.stage!=="completed";i++){
    const prev={...s.a};
    step(s);
    if(i===14||i===92||(!contact&&s.house.affection?.contact)) {
      const here={...s.a};
      assert(next());
      assert.equal(gap(s.a,here),0);
      const shot = paint(s);
      if (s.house.affection?.contact) assert.equal(shot.touch, s.house.affection);
    }
    if(s.house.affection?.contact){
      contact=true;
      if(kind!=="hug")assert.equal(s.pat?.command,kind+"Me");
    }
    peak=Math.max(peak,gap(prev,s.a));
  }
  assert.equal(t.port.receipt.stage,"completed");
  assert.deepEqual(reports, [["completed", true]]);
  assert(contact||kind==="sofa");
  assert(peak<.09,kind+" peak "+peak);
  const landed={...s.a}, late=ai.offerTurn(s);
  assert(gap(landed,visitor)<1.1||kind==="sofa");
  for(let i=0;i<4;i++){
    f.home.rev++;
    f.home.state[4]=i%3;
    assert(next());assert(sync());step(s,15);
    assert.equal(s.house.dwelling.state[4],i%3);
    assert.equal(gap(s.a,landed),0);
    assert.equal(gap(s.p,visitor),0);
    assert.equal(ai.offerTurn(s).view.fish,kind==="sofa"?"sofa":"away");
  }
  assert(!ai.mergeHome(s,initial,ai.residentPose));
  assert(!ai.answerTurn(s,late,{skill:"nod"},"old"));
  assert(!ai.answerTurn(s,t,{skill:kind},"replay"));
  assert.equal(s.house.revision,f.habitat.revision);
  assert.equal(t.port.receipt.stage,"completed");
});

test("the next genuinely different seat is reached on foot; a fresh viewer sees only the destination",()=>{
  const {s,f,next}=fixture(), visitor={...s.p};
  const turn=act(s,"pat");
  until(s, () => s.house.affection?.contact);
  assert.equal(paint(s).touch, s.house.affection);
  until(s, () => !s.house.affection);
  assert.equal(turn.port.receipt.stage,"completed");
  const here={...s.a};
  f.habitat.at="sofaWindow";
  assert(next());
  assert.equal(gap(here,s.a),0);
  assert.equal(s.places.roles[1].want,"sofa");
  const cold=ai.initial();ai.liveStage(cold);
  assert(ai.mergeHome(cold,f,ai.residentPose));
  assert.equal(cold.places.roles[1].seat,"sofa");
  assert.equal(cold.places.roles[1].slot,0);
  let walking=false;
  for(let i=0;i<720;i++){
    const prev={...s.a};
    if(i===40)assert(next());
    step(s);
    if(s.a.speed>.2)walking=true;
    assert(gap(s.a,prev)<.06);
    assert.equal(gap(visitor,s.p),0);
  }
  assert(walking);
  assert.equal(s.places.roles[1].seat,"sofa");
  assert.equal(gap(cold.a,s.a),0);
});

test("moving a book does not recall the resident; a new stop cannot be undone by a refresh",()=>{
  const {s,f,next}=fixture(), visitor={...s.p};
  const t=act(s,"hug"); step(s,26);
  ai.commitVisitor(s,"停");
  step(s,165);assert.equal(t.port.receipt.stage,"cancelled");
  const at={...s.a};
  f.habitat.layout++;
  f.habitat.bins.sofa.push(f.habitat.bins.table.pop());
  assert(next());step(s,60);
  assert.deepEqual(s.library.bins.sofa,[8]);
  assert.equal(gap(s.a,at),0);
  assert.equal(gap(s.p,visitor),0);
  assert(!s.house.affection&&!ai.offerTurn(s).view.actions.includes("hug"));
});
