import {test} from "node:test";
import assert from "node:assert/strict";
import {canContact,postOnce,routeFor} from "../../../../packages/use-ema/src/services/qq-delivery.mjs";
import {createEncounter as createResident} from "../../../../packages/ema/runtime/actor/encounter.mjs";
import {createEncounter} from "../client/encounter.mjs";

function outbox(stamp,text){
 const posted=[];
 const send=(target,grant,{started=stamp,now=started,reply={}}={})=>
   postOnce(target,grant,text,started,now,async body=>{posted.push(body);return reply;});
 return {posted,send};
}

test("a contact preference changes neither the target nor the rolling attempt limit",async()=>{
 const stamp=Date.parse("2026-06-18T01:15:00+08:00")/1000;
 assert.equal(canContact(stamp,"unknown",0,true),true);
 assert.equal(canContact(stamp,"away",0,false),false);
 assert.equal(canContact(stamp,"occupied",0,true),false);
 assert.equal(canContact(stamp,"unknown",stamp-86399,true),false);
 assert.equal(canContact(stamp,"unknown",stamp-86400,true),true);
 const target={pin:"bound",channel:"private"},grant={pin:target.pin,anytime:true};
 const {send,posted}=outbox(stamp,"晚安。");
 for(const g of [{pin:"bound"},{...grant,anytime:"true"},{...grant,pin:"other"}])
   assert.deepEqual(await send(target,g),{status:"cancelled"});
 assert.deepEqual(await send(target,grant,{now:stamp+30}),{status:"cancelled"});
 const reply={ok:true,channelId:target.channel,result:{id:"receipt"}};
 assert.deepEqual(await send(target,grant,{reply}),{status:"sent",id:"receipt"});
 assert.deepEqual(posted,[{channelId:target.channel,content:"晚安。",proactive:true}]);
});
test("only one pinned group can receive a single request; an unknown acknowledgement is not success",async()=>{
 const actor="reader",channel="qqbot:group:abcdef";
 const config={world:{bindings:{qqbot:actor},qqbot:{default_persona:actor,app_id:123,observer_groups:[77],observer_group_map:{abcdef:77}}},
   activities:{personas:{reader:{world:"qqbot",channel_id:channel,allow_route_drift:false}}}};
 const live={configured:true,gatewayState:"ready",defaultPersona:actor,appId:"123",proactiveGroupPermissions:[]};
 const target=routeFor(actor,config,live);assert.equal(target.channel,channel);
 for(const override of [{defaultPersona:"other"},{gatewayState:"offline"},{appId:456},{proactiveGroupPermissions:[{channelId:channel,status:"denied"}]}]){
   assert.equal(routeFor(actor,config,{...live,...override}),undefined);
 }
 config.world.qqbot.observer_groups.push(88);
 assert.equal(routeFor(actor,config,live),undefined);
 const now=86400+3600,grant={pin:target.pin};
 const {send,posted}=outbox(now,"晚上好！");
 for(const v of [undefined,{...target,pin:"mismatch"}])assert.deepEqual(await send(v,grant),{status:"cancelled"});
 assert.deepEqual(await send(target,grant,{now:now+30}),{status:"cancelled"});
 assert.deepEqual(await send(target,grant,{started:now-1}),{status:"cancelled"});
 assert.equal(posted.length,0);
 assert.deepEqual(await send(target,grant),{status:"uncertain"});
 assert.equal(posted.length,1);
 const reply={ok:true,channelId:channel,result:{id:"new"}};
 assert.deepEqual(await send(target,grant,{now:now+1,reply}),{status:"sent",id:"new"});
 const message={channelId:channel,content:"晚上好！",proactive:true};
 assert.deepEqual(posted,[message,message]);
});

test("sitting down keeps shared company, not standing gestures; unsharing does not silence chat", () => {
  const wire = [], seen = [];
  const scene = {
    at: "near", share: true, chat: true, actions: ["glance", "hug"],
    resident: "by her book", activity: "read", weather: true,
    draft: "未发出的文字", location: { x: 1, z: 4 }, book: "private",
  };
  const visitor = createEncounter({
    read: () => ({ ...scene }),
    send: frame => wire.push(frame),
    present: offer => { seen.push(offer.kind); return true; },
  });
  visitor.connected();
  visitor.sample();
  assert.deepEqual(wire, []);
  visitor.enter();
  const standing = wire.at(-1);
  assert(standing.chat && standing.share && standing.actions.hug);
  assert.deepEqual(standing, {
    type: "view", at: "near", chat: standing.chat, share: standing.share,
    actions: { glance: standing.actions.glance, hug: standing.actions.hug },
    activity: "read", weather: true,
  });
  scene.actions.reverse();
  visitor.sample();
  assert.equal(wire.length, 1, "reordering the same actions is not a new visit observation");
  Object.assign(scene, { at: "seat", seat: "sofaInner", actions: ["glance"] });
  visitor.sample();
  const seated = wire.at(-1);
  assert.equal(seated.share, standing.share);
  assert.equal(seated.chat, standing.chat);
  assert.notEqual(seated.actions.glance, standing.actions.glance);
  assert(!seated.actions.hug);
  visitor.receive({ type: "offer", kind: "hug", permit: standing.actions.hug, id: "1" });
  assert.equal(wire.at(-1).shown, false);
  scene.share = false;
  visitor.sample();
  assert.deepEqual(wire.at(-1), {
    type: "view", at: "seat", seat: "sofaInner", chat: standing.chat, actions: seated.actions,
  });
  visitor.receive({ type: "offer", kind: "say", chat: standing.chat, text: "还在呀。", id: "2" });
  assert.deepEqual(seen, ["say"]);
  scene.share = true;
  visitor.sample();
  const again = wire.at(-1);
  assert(again.share && again.share !== standing.share);
  assert.deepEqual(again.actions, seated.actions);
  scene.resident = "by the window";
  visitor.sample();
  const moved = wire.at(-1);
  assert.notEqual(moved.share, again.share);
  assert.notEqual(moved.actions.glance, again.actions.glance);
  assert.equal(moved.chat, again.chat);
});

test("a draft interrupts words and gestures, not a shared cup, and dropping it cannot revive either", async () => {
  const scene = { at: "near", share: true, chat: true, actions: ["glance"] };
  const wire = [], pending = [];
  const visitor = createEncounter({
    read: () => ({ ...scene }),
    send: frame => wire.push(frame),
    present(offer, control) {
      const done = Promise.withResolvers();
      pending.push({ ...control, done });
      return done.promise;
    },
  });
  visitor.connected();
  visitor.enter();
  const [before] = wire;
  const words = { type: "offer", kind: "say", text: "一起喝茶吧。", chat: before.chat };
  const gesture = { type: "offer", kind: "glance", permit: before.actions.glance };
  const speaking = visitor.receive({ ...words, id: "1" });
  const looking = visitor.receive({ ...gesture, id: "2" });
  assert.equal(pending.length, 2);
  scene.busy = true;
  visitor.sample();
  assert.deepEqual(wire.findLast(x => x.type === "view"),
    { type: "view", at: "near", busy: true, share: before.share });
  const drinking = visitor.use({ skill: "drink", revision: 2, serial: 8 });
  const cup = wire.at(-1);
  assert.equal(cup.share, before.share);
  scene.busy = false;
  visitor.sample();
  const now = wire.at(-1);
  assert(now.chat && now.chat !== before.chat);
  assert(now.actions.glance && now.actions.glance !== before.actions.glance);
  for (const task of pending) {
    assert(task.signal.aborted && !task.current());
    task.done.resolve(true);
  }
  await Promise.all([speaking, looking]);
  visitor.receive({ ...words, id: "3" });
  visitor.receive({ ...gesture, id: "4" });
  assert.equal(pending.length, 2);
  assert.deepEqual(wire.filter(x => x.type === "result").map(x => [x.id, x.shown]).sort(),
    [["1", false], ["2", false], ["3", false], ["4", false]]);
  visitor.receive({ type: "used", id: cup.id, ok: true, serial: 9 });
  assert.deepEqual(await drinking, { ok: true, serial: 9 });
});

test("moving preserves a queued receipt; leaving retires unfinished offers even on the same link", async () => {
  const events = [], wire = [], done = Promise.withResolvers();
  const resident = createResident({ record: event => events.push(event) });
  let gesture, pending;
  const visitor = createEncounter({
    read: () => ({ at: "near", chat: true, actions: ["glance"] }),
    send: frame => wire.push(frame),
    present(offer, { signal }) {
      if (offer.kind === "say") return true;
      gesture = { id: offer.id, signal };
      return done.promise;
    },
  });
  const link = resident.open({ send: frame => { pending = visitor.receive(frame); } });
  const flush = () => wire.splice(0).forEach(link.onEvent);
  visitor.connected();
  visitor.enter();
  flush();
  const scene = resident.observe();
  assert(scene.offer(7, "say", "我在这里。"));
  assert(scene.offer(7, "glance"));
  resident.invalidate(); // The line was already shown. Its receipt is still in transit.
  visitor.leave();
  assert(gesture.signal.aborted);
  done.resolve(true);
  await pending;
  assert.deepEqual(wire.map(frame => frame.type), ["result", "leave"]);
  flush();

  visitor.enter();
  flush();
  link.onEvent({ type: "result", id: gesture.id, shown: true });
  assert(resident.observe().offer(8, "say", "又见面了。"));
  flush();
  link.close();
  assert.deepEqual(events.filter(e => e.type === "result").map(e => [e.key, e.kind, e.shown]),
    [[7, "say", true], [8, "say", true]]);
  assert.deepEqual(events.filter(e => e.type === "leave" || e.type === "disconnect").map(e => e.type),
    ["leave", "disconnect"]);
});
