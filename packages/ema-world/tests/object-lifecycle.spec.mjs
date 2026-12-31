const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");
import assert from 'node:assert/strict';
import {itemLedger,acquireItem,releaseItem,regripItem,stepItem,itemReceipt,itemPresence} from '../src/worlds/object-lifecycle.ts';
const item={actor:'A',hands:['L'],item:'map',origin:'rack',destination:'case',verb:'transfer',version:5};
test('world-scoped ownership, nested resources and atomic hand transfer',()=>{
 const a=itemLedger(), b=itemLedger();
 const c=acquireItem(a,{...item,resources:['case']},0);
 assert.ok(c&&acquireItem(b,item,0));
 for(const fields of [{actor:'B'},{item:'tool'},{item:'case',actor:'B'},{actor:'B',item:'parcel',resources:['map']},
    {actor:'B',item:'parcel',owner:'A',personal:true},{item:'parcel',hands:['R','R']}])
   assert.equal(acquireItem(a,{...item,...fields},0),null);
 const tool=acquireItem(a,{...item,item:'tool',hands:['R']},0);
 assert.equal(regripItem(a,c.id,['R']),false);assert.deepEqual(c.hands,['L']);
 assert.ok(releaseItem(a,tool.id)&&regripItem(a,c.id,['R']));
 assert.ok(acquireItem(a,{...item,item:'tool'},1));
});
test('a transported item is not at the destination until contact and receipt',()=>{
 const l=itemLedger(),c=acquireItem(l,item,1);
 assert.equal(stepItem(c,'place',2,true),false);
 assert.equal(stepItem(c,'grasp',3,false),false);
 assert.equal(stepItem(c,'grasp',0,true),false);
 for(const phase of ['grasp','carry','place','commit'])assert.ok(stepItem(c,phase,5,true));
 assert.equal(itemPresence(c).holder,'A');
 const ack={id:c.id,unit:1,version:6};
 assert.equal(itemReceipt(l,{...ack,version:7},6),false);
 assert.ok(itemReceipt(l,ack,6));assert.equal(itemPresence(c).location,'case');
 assert.equal(itemReceipt(l,ack,6),false);
});
test('resumable multi-step operation without view; late and duplicate receipts have no effect',()=>{
 const l=itemLedger(), c=acquireItem(l,{...item,item:'kiln',verb:'fire',units:3},0);
 assert.ok(stepItem(c,'use',1,true)&&stepItem(c,'commit',2,true));
 const copy=JSON.parse(JSON.stringify(l));
 assert.ok(itemReceipt(copy,{id:c.id,unit:1,version:6},3));
 assert.equal(itemPresence(copy.active[0]).remaining,2);
 assert.ok(stepItem(copy.active[0],'commit',4,true)&&releaseItem(copy,c.id));
 const next=acquireItem(copy,{...item,item:'kiln',verb:'fire',units:3,completed:1,version:6},4);
 assert.ok(stepItem(next,'use',5,true)&&stepItem(next,'commit',6,true));
 assert.equal(itemReceipt(copy,{id:c.id,unit:2,version:7},7),false);
 assert.ok(itemReceipt(copy,{id:next.id,unit:2,version:7},7));
 assert.equal(next.completed,2);
});
