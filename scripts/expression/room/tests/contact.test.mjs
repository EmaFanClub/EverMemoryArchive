import { test } from "node:test";
import assert from "node:assert/strict";
import { V, rot } from "../rig/math.mjs";
import { attend } from "../rig/attention.mjs";

test('gaze tracks left and right with no snap or lingering offset',()=>{
  const s={house:{revision:7,attention:{id:31,kind:'glance',start:0,duration:3}}};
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
