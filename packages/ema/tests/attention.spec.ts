import { expect, it, vi } from "vitest";
import { attentionDue, attentionDeadline, idleDeadline, pageDeadline, retryAttention, resumeAttention } from "../src/cognition/attention.js";
import { Perception } from "../src/cognition/world-attention.js";

it("uses the actor's idle interval, independent of where she may post", () => {
  const pin = {minWakeMinutes:30, maxWakeMinutes:90, initiative:"outgoing", world:"qqbot"};
  expect(idleDeadline(10, undefined, 0)).toBe(10 + 120*60);
  expect(idleDeadline(10, undefined, 1)).toBe(10 + 240*60);
  expect(idleDeadline(10, pin, .5)).toBe(10 + 60*60);
  const other = {...pin, world:"private", initiative:"none"};
  expect(idleDeadline(10, other, .5)).toBe(idleDeadline(10, pin, .5));
  expect(idleDeadline(10, {heartbeatIntervalMinutes:45}, 0)).toBe(10 + 36*60);
  expect(idleDeadline(10, {minWakeMinutes:300}, 0)).toBe(10 + 300*60);
  expect(idleDeadline(10, {maxWakeMinutes:20}, 1)).toBe(10 + 20*60);
});

it("preserves future alarms and quarantines interrupted turns instead of replaying them", () => {
  expect(resumeAttention(100.9)).toBe(105);
  expect(resumeAttention(100.9, { next: 90, pending: false })).toBe(102);
  expect(resumeAttention(100.9, { next: 90, pending: true })).toBe(400);
  expect(resumeAttention(100.9, { next: 800, pending: true })).toBe(800);
  expect(() => resumeAttention(100, { next: -1, pending: false })).toThrow();
});

it("uses the actual lease, page or configured idle opportunity, never model-supplied seconds", () => {
  const idle = vi.fn((now: number) => now + 300);
  expect(pageDeadline(101.4, 230, 100)).toBe(160);
  expect(pageDeadline(200, 230, 100)).toBe(201);
  expect(attentionDeadline(100,400)).toBe(400);
  expect(attentionDeadline(100,idle,190)).toBe(190);
  expect(attentionDeadline(100,400,109)).toBe(160);
  expect(attentionDeadline(100,idle,undefined,421)).toBe(521);
  expect(idle).not.toHaveBeenCalled();
  expect(attentionDeadline(100,idle)).toBe(400);
  expect(idle.mock.calls).toEqual([[100]]);
});

const quiet={now:100,next:500,slots:[]};
const change={ambient:true};

it("uses an open moment now, with priority for a due observation and foreground input", () => {
  expect(attentionDue(quiet)).toEqual({at:500,trigger:"timer"});
  for (const next of [99,100])
    expect(attentionDue({...quiet,change,next})).toEqual({at:next,trigger:"timer"});
  expect(attentionDue({...quiet,change,next:101})).toEqual({at:100,trigger:"ambient"});
  expect(attentionDue({...quiet,change,foreground:true}).at).toBe(Infinity);
  expect(attentionDue({...quiet,change,blocked:true}).at).toBe(Infinity);
  expect(attentionDue({...quiet,change,backoff:true}).at).toBe(500);
  expect(attentionDue({...quiet,occupied:true}).at).toBe(Infinity);
});

it("counts four admissions in a rolling hour, not a fixed delay after each one", () => {
  const due=(now:number,slots:number[])=>attentionDue({...quiet,now,slots,next:now+500,change});
  for (const bad of [null,[-1],[1.2],[true],["0"]])
    expect(due(199,bad as number[]).trigger).toBe("timer");
  expect(due(184,[5])).toEqual({at:184,trigger:"ambient"});
  expect(due(100,[99,99,99])).toEqual({at:100,trigger:"ambient"});
  expect(due(100,[99,99,99,99])).toEqual({at:600,trigger:"timer"});
  expect(due(3599,[3430,180,360,0])).toEqual({at:3600,trigger:"ambient"});
  expect(due(3600,[0,180,360,3599])).toEqual({at:3600,trigger:"ambient"});
  expect(due(3600,[0,180,360,3599,3600])).toEqual({at:3780,trigger:"ambient"});
});

it("rechecks a held observation on release; withdrawing it leaves only the original clock", () => {
  const p=new Perception(), scope={actor:"iris",world:"player"};
  p.add({fixture:"lamp",field:"level",before:2,after:1});
  p.add({fixture:"curtain",field:"position",before:0,after:1});
  const due=(now:number,foreground=false)=>attentionDue({...quiet,now,foreground,change:p.sample(now,scope,[],[])});
  expect(due(101,true)).toEqual({at:Infinity,trigger:"idle"});
  expect(due(401)).toEqual({at:401,trigger:"ambient"});
  p.clear();
  expect(due(401)).toEqual({at:500,trigger:"timer"});
  expect(due(500)).toEqual({at:500,trigger:"timer"});
});

it("works for a non-room World, combining one actor's interests without importing another's", () => {
  const p=new Perception(), scope={actor:"iris",world:"player"};
  const event={fixture:"station",field:"track",before:2,after:3};
  p.add(event,8);
  const wish={...scope,kind:"concern" as const,key:"w1",target:"station",since:70,until:200};
  expect(p.sample(100,scope,[],[]).kind).toBe("none");
  expect(p.sample(100,scope,[{...wish,actor:"other"}],[]).kind).toBe("none");
  expect(p.sample(100,scope,[{...wish,world:"hd0"}],[]).kind).toBe("none");
  expect(p.sample(100,scope,[wish],[])).toMatchObject({ambient:true,kind:"related",links:[wish]});
  expect(p.sample(100,scope,[wish],["w1"]).kind).toBe("none");
  p.add({...event,before:3,after:2},9);
  expect(p.sample(102,scope,[wish],[]).rows).toEqual([]);
});

it("defers until renewal and backs off from the failure time, never from an old deadline", () => {
  expect(retryAttention(0,{now:100,error:"budget_limit",renew:999.8}))
    .toEqual({next:1001,errors:0,stage:"budget",fault:"budget_limit"});
  expect(retryAttention(2,{now:1005,error:"budget_limit",renew:999.8}))
    .toEqual({next:1007,errors:2,stage:"budget",fault:"budget_limit"});
  expect(retryAttention(0,{now:102,error:"action"})).toEqual({next:402,errors:1,stage:"deferred",fault:"action"});
  expect(retryAttention(8,{now:105,error:"auth"})).toEqual({next:21705,errors:9,stage:"deferred",fault:"auth"});
  expect(retryAttention(8,{now:110,error:"usage",blocked:true}))
    .toEqual({next:21710,errors:9,stage:"blocked",fault:"usage"});
});
