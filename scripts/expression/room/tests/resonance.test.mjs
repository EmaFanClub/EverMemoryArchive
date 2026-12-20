import test from "node:test";
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {evaluateWorldAttention as evaluate} from "../../../../packages/ema/src/cognition/world-attention.ts";
import {readTrajectory} from "../server/trajectory.mjs";
import {explain} from "../client/trajectory.mjs";
import {rainOptions} from "../scene/rain-policy.ts";
import {expandRain,dispatchOrbit} from "../scene/rain-orbit.mjs";
import * as ai from "../scene/entry.mjs";
import {household} from "../scene/household-state.mjs";
import {sockets} from "../scene/places.mjs";
import {homePose} from "../scene/dwelling-pose.mjs";

test("EMA opportunity is world / actor / instance scoped and has no action",()=>{
 const scope={world:'workshop',actor:'one'};
 const e={...scope,kind:'delivery',target:'canvas',instance:'x1',key:'r2',since:1,until:50000};
 const x={...scope,observed:[{target:'canvas',instance:'x1'}],changes:1,now:3,evidence:[e],spent:[]};
 assert.deepEqual(evaluate(x),{kind:'related',links:[{target:'canvas',kind:'delivery',key:'r2'}]});
 for(const p of [{actor:'two'},{world:'other'},{observed:[{target:'canvas',instance:'y'}]},{observed:[]},{now:0},{now:7201},{spent:['r2']},{changes:0}])
   assert.equal(evaluate({...x,...p}).kind,'none');
 assert.equal(evaluate({...x,evidence:[],changes:2}).kind,'group');
 assert.equal(evaluate({...x,evidence:[e,e]}).links.length,1);
});

test("real gift reaches Inspector without private thought or receipt id",{skip:!process.env.LIFE_SHELF},()=>{
 const file=fileURLToPath(new URL('../../../../packages/ema/runtime/life/check_association.py',import.meta.url));
 const batch=JSON.parse(execFileSync(process.platform==='win32'?'python':'python3',['-B','-X','utf8',file,'--fixture']));
 const row=readTrajectory(batch).rows[0];
 assert.deepEqual(row.sense.ambient,[{object:'tea',count:1,via:['delivery']}]);
 assert.match(explain(row).sense.join(''),/交给你的这一份/);
 batch.rows[0].sense.ambient[0].via=['unapproved'];
 assert.equal(readTrajectory(batch),null);
});

const at=1797696200;
function scene(plates=[1,2],active=null){
 const f={status:'ready',seq:8,age:0,auth:false,activity:'resting',
   timing:{at:at+1,since:at,next:at+600,untilEnd:false},
   habitat:{v:1,at:'sofaInner',hand:null,revision:2,layout:0,vase:false,
     bins:{table:[10,9,8],tray:[],night:[2],sofa:[]},version:null,page:null},
   home:{v:1,rev:5,active,available:[],cups:[0,0],plates,visitor:plates[0]===1?['meal']:[],
     state:[plates.includes(1)?1:2,0,0,0,2,0],plants:[[0,87],[5,3],[80,50],[15,31]]}};
 const s=ai.initial();ai.liveStage(s);ai.setWorldObjects(s,true);
 assert(ai.mergeHome(s,f,ai.residentPose));
 return s;
}
test("the guest can eat a saved serving in every live meal ring, never via local practice",()=>{
 const s=scene();
 assert.equal(homePose(s).meal.bowls[0].left,4);
 assert.equal(homePose(s).meal.bowls[1].left,0);
 assert(!household({...s.house.dwelling,plates:[2,1]}));
 for(const kind of ['table','kitchen','teaware','fridge']){
   const hit={kind},card={...rainOptions(hit,{}),hit,token:'fixture'};
   const ring=expandRain(s,card,['meal']);
   const sent=[],ports={serve:x=>sent.push(x),perform:assert.fail};
   assert.equal(ring.choices.find(x=>x.id==='meal').scope,'world');
   assert(dispatchOrbit(s,card,['meal'],'meal',ring.token,ports));
   assert.deepEqual(sent,[{skill:'meal',serial:5,revision:2}]);
   assert(!dispatchOrbit(scene([2,2]),card,['meal'],'meal',ring.token,ports));
 }
});
test("guest meal after ack is only a pose, not control of the other avatar",()=>{
 const s=scene([2,1]);
 const r=s.places.roles[0];Object.assign(r,{phase:'idle',seat:'sofa',down:1,slot:0});
 s.house.mealAt=s.now-2;
 // A stale seated flag alone is not physical contact.
 assert.equal(homePose(s).meal.bowls[0].at,'tray');
 [s.p.x,s.p.z]=sockets.sofa[0].pos;
 let view=homePose(s);
 assert.equal(view.meal.bowls[0].at,'hand');
 assert.equal(view.meal.bowls[1].at,'tray');
 assert.equal(view.meal.bowls[1].left,4);
 assert(!s.meal);
 s.house.affection={};
 assert.equal(homePose(s).meal.bowls[0].at,'tray');
 s.house.affection=null;s.house.mealAt=s.now-17;
 assert.equal(homePose(s).meal.bowls[0].left,0);
});
