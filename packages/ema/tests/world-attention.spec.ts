import { expect, it } from "vitest";
import { Perception } from "../src/cognition/world-attention.js";

const scope = {actor:"iris",world:"player"};
const level = (before:number,after:number) => ({fixture:"lamp",field:"level",before,after});

it("counts distinct actions, not changed fields, and skips only a declined invitation", () => {
  const p = new Perception();
  const sample = () => p.sample(100,scope,[],[]);
  for (const field of ["guestPlate","residentPlate"])
    p.add({fixture:"dishes",field,before:0,after:1},7);
  expect(sample()).toMatchObject({kind:"none",ambient:false});
  p.add(level(2,1),8);
  const offered=sample();
  expect(offered).toMatchObject({kind:"group",ambient:true});
  offered.skip();
  expect(sample()).toMatchObject({kind:"group",ambient:false,rows:offered.rows});
  p.add(level(1,0),9);
  expect(sample().ambient).toBe(true);
});

it("keeps observed changes until admission or withdrawal, not until a clock boundary", () => {
  const p = new Perception();
  p.add(level(0,1),1);
  p.add({...level(0,1),fixture:"radio"},2);
  p.add(level(1,2),3);
  const sample = (now:number)=>p.sample(now,scope,[],[]);
  const observed=sample(300);
  expect(observed).toMatchObject({kind:"group",rows:[
    {object:"radio",before:0,after:1,count:1},
    {object:"lamp",before:0,after:2,count:2,peak:2},
  ]});
  expect(sample(3600).rows).toEqual(observed.rows);
  observed.consume();
  expect(sample(3600).rows).toEqual([]);
  expect(sample(300).rows).toEqual([]);
});

it("consumes only the submitted prefix, including for a second sip at the same time", () => {
  const p = new Perception();
  const cup = {fixture:"tea",field:"level",consumable:true};
  p.add({...cup,before:150,after:100,delivery:{instance:"cup-1",since:0}},1);
  const sip = p.sample(1,scope,[],[]);
  expect(sip.kind).toBe("related");
  p.add({...cup,before:100,after:50},2);
  p.add(level(0,1),2);
  sip.consume();
  expect(p.sample(2,scope,[],[])).toMatchObject({kind:"none",links:[],
    rows:[{object:"tea",before:100,after:50,peak:100,count:1},{object:"lamp",count:1}]});
  p.clear();
  p.add({...cup,before:150,after:100},1);
  sip.consume();
  expect(p.sample(2,scope,[],[]).rows).toHaveLength(1);
});

it.each(["concern","experience"] as const)("uses the source's lifetime for %s evidence", kind => {
  const p = new Perception();
  const ref = {...scope,kind,target:"lamp",key:"note",since:30,until:100000};
  p.add(level(2,1),1);
  const view = (now:number) => p.sample(now,scope,[ref],[]);
  expect(view(ref.since-1).links).toEqual([]);
  for (const now of [ref.since,ref.until-1]) {
    expect(view(now).rows).toMatchObject([{object:"lamp",via:[kind]}]);
    expect(p.sample(now,scope,[ref],[ref.key]).links).toEqual([]);
  }
  expect(view(ref.until).links).toEqual([]);
  expect(view(ref.until).rows).toMatchObject([{object:"lamp",before:2,after:1}]);
});

it("keeps consumption separate from the next serving, even when the cup ends full again", () => {
  const p = new Perception();
  const cup = {fixture:"tea",field:"otherCupMl",consumable:true};
  const read = () => p.sample(9000,scope,[],[]);
  p.add({...cup,before:150,after:100,delivery:{instance:"first",since:1}},1);
  const firstSip = p.sample(2,scope,[],[]);
  p.add({...cup,before:100,after:50},2);
  p.add({...cup,before:50,after:0},3);
  p.add({...cup,before:0,after:150,delivery:null},4);
  const [finished,fresh] = read().rows;
  expect(finished).toMatchObject({before:150,after:0,count:3,via:["delivery"]});
  expect(fresh).toMatchObject({before:0,after:150,count:1});
  expect(fresh.via).toBeUndefined();
  firstSip.consume();
  const rest = read();
  expect(rest.links).toEqual([]);
  expect(rest.rows).toMatchObject([{before:100,after:0,count:2},{before:0,after:150,count:1}]);
  rest.consume();
  expect(read().rows).toEqual([]);
});

it("admits all visible fields together without evicting a pending reversal", () => {
  const p = new Perception();
  const sample = (now:number)=>p.sample(now,scope,[],[]);
  for (const field of ["guestPlate","residentPlate"])
    p.add({fixture:"dishes",field,before:0,after:1},1);
  p.add(level(2,1));
  p.add({fixture:"cooler",field:"power",before:0,after:1});
  p.add({fixture:"rack",field:"hanging",before:0,after:1});
  const pending = sample(1005);
  expect(pending.rows.map(r=>r.object)).toEqual(["dishes","dishes","lamp","cooler","rack"]);
  p.add(level(1,2));
  p.add({fixture:"curtain",field:"position",before:0,after:1});
  expect(sample(1007).rows.map(r=>r.object)).toEqual(["dishes","dishes","cooler","rack","curtain"]);
  pending.consume();
  expect(sample(1008)).toMatchObject({kind:"group",rows:[
    {object:"lamp",before:1,after:2,count:1},{object:"curtain",count:1},
  ]});
  expect(sample(2000).rows).toEqual(sample(1008).rows);
  sample(2000).consume();
  expect(sample(2001).rows).toEqual([]);
});

it("keeps a reversal after the sampled prefix is admitted, never after abandonment or revocation", () => {
  const p = new Perception();
  const sample = (now:number)=>p.sample(now,scope,[],[]);
  p.add(level(2,1));
  const pending = sample(4);
  p.add(level(1,2));
  expect(sample(5).rows).toEqual([]);
  pending.consume();
  expect(sample(6)).toMatchObject({kind:"none",
    rows:[{object:"lamp",before:1,after:2,count:1}]});
  sample(6).consume();
  expect(sample(50).rows).toEqual([]);

  p.add(level(2,1));
  const abandoned = sample(52);
  p.add(level(1,2));
  abandoned.skip();
  expect(sample(96).rows).toEqual([]);
  p.clear();
  p.add(level(2,1));
  abandoned.consume();
  expect(sample(98).rows).toMatchObject([{before:2,after:1,count:1}]);

  const dimmed = sample(98);
  p.add(level(1,2));
  p.add(level(2,1));
  p.add(level(1,0));
  dimmed.consume();
  dimmed.consume();
  expect(sample(100).rows).toMatchObject([{before:1,after:0,count:1}]);
});

it.each([15,16])("settles at the sampled value after %i later writes displaced the snapshot", count => {
  const p = new Perception();
  const sample = () => p.sample(1,scope,[],[]);
  p.add(level(2,1));
  const pending = sample();
  for (let i=0; i<count; i++) p.add(i%2 ? level(2,1) : level(1,2));
  p.add({fixture:"curtain",field:"position",before:0,after:1});
  pending.consume();
  const curtain = {object:"curtain",count:1};
  expect(sample()).toMatchObject(count%2 ?
    {kind:"group",rows:[{object:"lamp",before:1,after:2,count:1},curtain]} :
    {kind:"none",rows:[curtain]});
});

it.each([15,16])("a revoked sample cannot acknowledge the next visit after %i later writes", count => {
  const p = new Perception();
  const sample = (now:number) => p.sample(now,scope,[],[]);
  p.add(level(2,1));
  const stale = sample(0);
  p.clear();
  p.add(level(2,1));
  for (let i=0; i<count; i++) p.add(i%2 ? level(2,1) : level(1,2));
  const {rows} = sample(200);
  expect(rows).toMatchObject(count%2 ? [] : [{object:"lamp",before:2,after:1,count:1}]);
  expect(sample(2).rows).toEqual(rows);
  stale.consume();
  expect(sample(2).rows).toEqual(rows);
});

it("does not mistake the edge of the display window for the original value", () => {
  const p = new Perception();
  p.add(level(1,2));
  for (let i=0; i<15; i++) p.add(i%2 ? level(0,2) : level(2,0));
  expect(p.sample(2,scope,[],[]).rows).toMatchObject([{count:15,after:0}]);
  p.add(level(0,1));
  expect(p.sample(2,scope,[],[]).rows).toEqual([]);
  expect(p.sample(600,scope,[],[]).rows).toEqual([]);
});

it("does not consume replacement writes at the same time after a clock rewind", () => {
  const p = new Perception();
  p.add(level(2,1));
  p.add(level(1,0));
  const stale = p.sample(2,scope,[],[]);
  p.sample(1,scope,[],[]);
  p.clear();
  p.add(level(2,1));
  p.add(level(1,0));
  stale.consume();
  expect(p.sample(2,scope,[],[]).rows).toMatchObject([{before:2,after:0,count:2}]);
});

it("does not attribute an unwitnessed gap to the newly shared change", () => {
  const p = new Perception();
  p.add(level(2,0),1);
  const old=p.sample(1,scope,[],[]);
  p.add(level(1,2),3); // Nobody saw 0 → 1.
  old.consume();
  expect(p.sample(2,scope,[],[])).toMatchObject({
    kind:"none",rows:[{before:1,after:2,count:1}],
  });
});
