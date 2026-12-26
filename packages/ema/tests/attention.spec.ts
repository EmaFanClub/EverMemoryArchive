import { expect, it } from "vitest";
import { attentionDue, planDeadline, planInterval, pageDeadline, retryAttention, resumeAttention } from "../src/cognition/attention.js";
import { Perception } from "../src/cognition/world-attention.js";

it("preserves future alarms and quarantines interrupted turns instead of replaying them", () => {
  expect(resumeAttention(100.9)).toBe(105);
  expect(resumeAttention(100.9, { next: 90, pending: false })).toBe(102);
  expect(resumeAttention(100.9, { next: 90, pending: true })).toBe(400);
  expect(resumeAttention(100.9, { next: 800, pending: true })).toBe(800);
  expect(() => resumeAttention(100, { next: -1, pending: false })).toThrow();
});

it("shortens only for an audited lease and never truncates reading", () => {
  expect(pageDeadline(101.4, 230, 100)).toBe(160);
  expect(pageDeadline(200, 230, 100)).toBe(201);
  expect(planInterval({ action: "next", untilEnd: true })).toBe(60);
  expect(() => planInterval({ action: "rest", untilEnd: true })).toThrow();
  const lease = { now: 100, duration: 90 };
  expect(planDeadline(300, { ...lease, audit: { duration: 90, delay: 95 } })).toBe(195);
  for (const audit of [{ duration: 91, delay: 95 }, { duration: 90, delay: 89 }])
    expect(planDeadline(300, { ...lease, audit })).toBe(400);
});

const quiet={now:100,next:500,lastCall:0,slots:[]};

it("selects one deadline: quiet intent, concern, or coalesced arrival; a foreground interrupts both", () => {
  expect(attentionDue(quiet)).toEqual({at:500,trigger:"timer"});
  expect(attentionDue({...quiet,changedAt:112,socialAt:116})).toEqual({at:112,trigger:"ambient"});
  expect(attentionDue({...quiet,changedAt:112,next:140})).toEqual({at:140,trigger:"timer"});
  expect(attentionDue({...quiet,changedAt:112,foreground:true}).at).toBe(Infinity);
  expect(attentionDue({...quiet,changedAt:112,blocked:true}).at).toBe(Infinity);
  expect(attentionDue({...quiet,changedAt:112,backoff:true}).at).toBe(500);
  expect(attentionDue({...quiet,occupied:true}).at).toBe(Infinity);
});

it("works for a non-room World, combining one actor's interests without importing another's", () => {
  const p=new Perception(), scope={actor:"iris",world:"player"};
  const event={fixture:"station",field:"track",before:2,after:3};
  p.add(event,100,8);
  const wish={...scope,kind:"concern" as const,key:"w1",target:"station",since:70,until:200};
  expect(p.sample(100,scope,[],[]).kind).toBe("none");
  expect(p.sample(100,scope,[{...wish,actor:"other"}],[]).kind).toBe("none");
  expect(p.sample(100,scope,[{...wish,world:"hd0"}],[]).kind).toBe("none");
  expect(p.sample(100,scope,[wish],[])).toMatchObject({at:102,kind:"related",links:[wish]});
  expect(p.sample(100,scope,[wish],["w1"]).kind).toBe("none");
  p.add({...event,before:3,after:2},101,9);
  expect(p.sample(102,scope,[wish],[]).rows).toEqual([]);
});

it("defers until renewal and backs off from the failure time, never from an old deadline", () => {
  expect(retryAttention(0,{now:100,error:"budget_limit",renew:999.8}))
    .toEqual({next:1001,errors:0,stage:"budget",fault:"budget_limit"});
  expect(retryAttention(0,{now:102,error:"action"})).toEqual({next:402,errors:1,stage:"deferred",fault:"action"});
  expect(retryAttention(8,{now:105,error:"auth"})).toEqual({next:21705,errors:9,stage:"deferred",fault:"auth"});
  expect(retryAttention(8,{now:110,error:"usage",blocked:true}))
    .toEqual({next:21710,errors:9,stage:"blocked",fault:"usage"});
});
