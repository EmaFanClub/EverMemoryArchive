import test from "node:test";
import assert from "node:assert/strict";
import {observeCups,setDownCup,teaTransfer} from "../scene/tea-location.mjs";
test("a new visit restores only confirmed cup supports, scoped to this room owner and snapshot",()=>{
 const values=new Map(), resident={resident:"one"};
 const fresh=(rev,cups=[150,0],local=false)=>{
   const s={house:{local}},next={rev,cups};
   observeCups(s,next);s.house.dwelling=next;
   return s;
 };
 const doc=globalThis.document,store=globalThis.localStorage;
 try{
   globalThis.document={documentElement:{dataset:resident}};
   globalThis.localStorage={getItem:k=>values.get(k),setItem:(k,v)=>values.set(k,v)};
   const a=fresh(5,[0,0]);
   const next={rev:6,cups:[150,0]};
   observeCups(a,next);a.house.dwelling=next;
   assert.equal(teaTransfer(fresh(6).house,"drink").from,"TeaBench");
   assert.equal(teaTransfer(fresh(6,[150,0],true).house,"drink"),undefined);
   resident.resident="two";
   assert.equal(teaTransfer(fresh(6).house,"drink"),undefined);
   resident.resident="one";
   fresh(4);
   assert.equal(teaTransfer(fresh(6).house,"drink").from,"TeaBench");
   assert.equal(teaTransfer(fresh(6,[100,0]).house,"drink"),undefined);
   const b=fresh(7,[0,0]);setDownCup(b,0,"rest");
   assert.equal(teaTransfer(fresh(7,[0,0]).house,"brew").from,"sofa");
   assert.equal(teaTransfer(fresh(8,[0,0]).house,"brew"),undefined);
   for(const key of values.keys())values.set(key,"{");
   assert.doesNotThrow(()=>fresh(9));
   globalThis.localStorage={getItem(){throw Error()},setItem(){throw Error()}};
   assert.doesNotThrow(()=>fresh(10));
 }finally{globalThis.document=doc;globalThis.localStorage=store}
});
