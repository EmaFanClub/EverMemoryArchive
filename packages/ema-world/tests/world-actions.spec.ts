import {expect,it} from "vitest";
import {WorldActionRegistry, worldRefTag, type ActionReceipt} from "../src/world-actions.js";
const grant = {id:"water",label:"浇花",group:"plant",permission:{provider:"greenhouse",scope:"water"}};
it("separate worlds, atomic definitions, missing/revoked grant, never requests access",()=>{
  let allowed=false;
  const w=new WorldActionRegistry("garden",{status:()=>({connected:true,permissions:{water:allowed?"granted":"revoked"}})});
  const other=new WorldActionRegistry("gallery");
  const observe=()=>({actor:"resident",revision:2,availability:()=>true as const});
  expect(()=>w.register([grant,grant])).toThrow();
  const lease=w.register([grant]);
  expect(other.inspect(observe()).available).toEqual([]);
  const no=w.open(observe);
  expect(no.menu.blocked.water).toBe("permission");
  allowed=true;
  let effects=0;
  const run=()=>{effects++;return true;};
  expect(no.choose("water",run).reason).toBe("permission");
  const live=w.open(observe);
  allowed=false;
  expect(live.choose("water",run).reason).toBe("permission");
  allowed=true;
  const old=w.open(observe);lease.dispose();
  w.register([grant]);
  expect(old.choose("water",run).reason).toBe("changed");
  expect(effects).toBe(0);
});
it("single use, identity, time, stale state, consent, interruption and actual outcomes",()=>{
  const w=new WorldActionRegistry("gallery");
  w.register([{id:"look",group:"painting",label:"欣赏画作"}]);
  let actor="a",revision=1,now=0,busy=false,executions=0;
  const events:ActionReceipt[]=[];
  const turn=()=>w.open(()=>({actor,revision,availability:()=>busy?"busy":true}),
    {now:()=>now,ttlMs:10,onReceipt:r=>events.push(r)});
  const apply=()=>{executions++;return true;};
  for(const update of [()=>{actor="b";},()=>{revision++;},()=>{now+=10;},()=>{busy=true;}]){
    const t=turn();update();expect(t.choose("look",apply).stage).toBe("rejected");
  }
  busy=false;
  expect(turn().choose(null,apply).stage).toBe("skipped");
  expect(turn().choose("unknown",apply).stage).toBe("rejected");
  expect(turn().choose("look",()=>false).stage).toBe("failed");
  expect(executions).toBe(0);
  events.length=0;
  const t=turn();
  t.choose("look",apply);t.choose("look",apply);
  t.report("contact");t.report("contact");t.report("completed");t.report("cancelled");
  expect(executions).toBe(1);
  expect(events.map(r=>r.stage)).toEqual(["selected","started","contact","completed"]);
  const late=turn();
  late.choose("look",apply); w.dispose();
  expect(late.report("completed").stage).toBe("cancelled");
});

it("local choices need live availability, not a clock; explicit deadlines still apply", () => {
  const gallery = new WorldActionRegistry("gallery");
  gallery.register([{ id: "look", group: "art", label: "欣赏画作" }]);
  let time = 0, reads = 0, revision = 1, busy = false;
  const now = () => { reads++; return time; };
  const observe = () => ({ actor: "resident", revision, availability: () => busy ? "busy" as const : true as const });
  const open = () => gallery.open(observe, { now });
  const steady = open(), moved = open();
  time += 5 * 60_000;
  expect(steady.choose("look", (_, check) => check()).stage).toBe("started");
  revision++;
  expect(moved.choose("look", () => true).reason).toBe("changed");
  const occupied = open();
  busy = true;
  expect(occupied.choose("look", () => true).reason).toBe("busy");
  expect(reads).toBe(0);

  busy = false;
  const timed = () => gallery.open(observe, { now, ttlMs: 10 });
  const early = timed(), late = timed();
  time += 9;
  expect(early.choose("look", () => true).stage).toBe("started");
  time++;
  expect(late.choose("look", () => true).reason).toBe("expired");
  expect(() => gallery.open(observe, { ttlMs: 0 })).toThrow("invalid turn");
});

it("host offers someone else's world without HD0 fields or a phrase router",()=>{
  expect(worldRefTag({id:"book.1",label:"<tag>&"})).toBe('<X id="book.1">&lt;tag&gt;&amp;</X>');
  expect(()=>worldRefTag({id:'s" bad="id',label:'x'})).toThrow();
  const gallery=new WorldActionRegistry("gallery");
  gallery.register([{id:"next_frame",label:"看下一幅",group:"art"}]);
  let selected="";
  const lease=gallery.bind({
    observe:actor=>({revision:1,availability:()=>actor==="guest"?"permission":true}),
    start:(actor,id,check,report)=>{
      if(!check())return false;
      selected=actor+":"+id;
      queueMicrotask(()=>report("completed"));
      return true;
    },
  });
  expect(gallery.offer("guest")!.choose("next_frame").stage).toBe("rejected");
  let time = 0;
  const old = gallery.offer("resident", { now: () => time })!;
  time += 60_000;
  expect(old.choose("next_frame").reason).toBe("expired");
  expect(selected).toBe("");
  const view=gallery.offer("resident")!;
  expect(view.description).toContain("next_frame=看下一幅");
  expect(view.choose("next_frame").stage).toBe("started");
  expect(selected).toBe("resident:next_frame");
  const stale=gallery.offer("resident")!;
  lease.dispose();
  expect(stale.choose("next_frame").stage).toBe("rejected");
  expect(gallery.offer("resident")).toBeUndefined();
});
