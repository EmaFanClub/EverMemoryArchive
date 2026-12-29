import { expect, it } from "vitest";
import { Perception } from "../src/cognition/world-attention.js";

const scope = {actor:"iris",world:"player"};
const level = (before:number,after:number) => ({fixture:"lamp",field:"level",before,after});

it("ages individual writes rather than dropping or renewing a whole batch", () => {
  const p = new Perception();
  p.add(level(0,1),0,1);
  p.add({...level(0,1),fixture:"radio"},1,2);
  p.add(level(1,2),44,3);
  const sample = (now:number)=>p.sample(now,scope,[],[]);
  expect(sample(44)).toMatchObject({expiresAt:45,at:46,kind:"group"});
  expect(sample(45)).toMatchObject({expiresAt:46,at:46,kind:"group"});
  expect(sample(46)).toMatchObject({expiresAt:89,kind:"none",
    rows:[{object:"lamp",before:1,after:2,count:1,peak:2}]});
  expect(sample(89).rows).toEqual([]);
});

it("consumes only the submitted prefix, including for a second sip at the same time", () => {
  const p = new Perception();
  const cup = {fixture:"tea",field:"level",consumable:true};
  p.add({...cup,before:150,after:100,delivery:{instance:"cup-1",since:0}},1,1);
  const sip = p.sample(1,scope,[],[]);
  expect(sip.kind).toBe("related");
  p.add({...cup,before:100,after:50},1,2);
  p.add(level(0,1),1,2);
  sip.consume();
  expect(p.sample(2,scope,[],[])).toMatchObject({kind:"none",links:[],
    rows:[{object:"tea",before:100,after:50,peak:100,count:1},{object:"lamp",count:1}]});
  p.clear();
  p.add({...cup,before:150,after:100},1,1);
  sip.consume();
  expect(p.sample(2,scope,[],[]).rows).toHaveLength(1);
});

it("limits the view to four fields without evicting a pending reversal", () => {
  const p = new Perception();
  const sample = (now:number)=>p.sample(now,scope,[],[]);
  for (const field of ["guestPlate","residentPlate"])
    p.add({fixture:"dishes",field,before:0,after:1},1001,1);
  p.add(level(2,1),1002);
  p.add({fixture:"cooler",field:"power",before:0,after:1},1003);
  const pending = sample(1005);
  p.add(level(1,2),1006);
  p.add({fixture:"curtain",field:"position",before:0,after:1},1007);
  expect(sample(1007).rows.map(r=>r.object)).toEqual(["dishes","dishes","cooler","curtain"]);
  pending.consume();
  expect(sample(1008)).toMatchObject({kind:"group",expiresAt:1051,rows:[
    {object:"lamp",before:1,after:2,count:1},{object:"curtain",count:1},
  ]});
  expect(sample(1052).rows).toEqual([]);
});

it("keeps a reversal after the sampled prefix is admitted, never after abandonment or revocation", () => {
  const p = new Perception();
  const sample = (now:number)=>p.sample(now,scope,[],[]);
  p.add(level(2,1),1);
  const pending = sample(4);
  p.add(level(1,2),5);
  expect(sample(5).rows).toEqual([]);
  pending.consume();
  expect(sample(6)).toMatchObject({kind:"none",expiresAt:50,
    rows:[{object:"lamp",before:1,after:2,count:1}]});
  expect(sample(50).rows).toEqual([]);

  p.add(level(2,1),51);
  const abandoned = sample(52);
  p.add(level(1,2),53);
  expect(sample(96).rows).toEqual([]); // Expiring the first write must not revive the second.
  abandoned.consume();
  expect(sample(96).rows).toEqual([]);
  p.clear();
  p.add(level(2,1),97);
  abandoned.consume();
  expect(sample(98).rows).toMatchObject([{before:2,after:1,count:1}]);

  const dimmed = sample(98);
  p.add(level(1,2),99);
  p.add(level(2,1),99);
  p.add(level(1,0),99);
  dimmed.consume();
  dimmed.consume();
  expect(sample(100).rows).toMatchObject([{before:1,after:0,count:1}]);
});

it.each([15,16])("settles at the sampled value after %i later writes displaced the snapshot", count => {
  const p = new Perception();
  const sample = () => p.sample(1,scope,[],[]);
  p.add(level(2,1),1);
  const pending = sample();
  for (let i=0; i<count; i++) p.add(i%2 ? level(2,1) : level(1,2),1);
  p.add({fixture:"curtain",field:"position",before:0,after:1},1);
  pending.consume();
  const curtain = {object:"curtain",count:1};
  expect(sample()).toMatchObject(count%2 ?
    {kind:"group",rows:[{object:"lamp",before:1,after:2,count:1},curtain]} :
    {kind:"none",rows:[curtain]});
});

it.each([15,16])("cannot revive an expired acknowledgement by rewinding after %i later writes", count => {
  const p = new Perception();
  const sample = (now:number) => p.sample(now,scope,[],[]);
  p.add(level(2,1),0);
  const stale = sample(0);
  for (let i=0; i<count; i++) p.add(i%2 ? level(2,1) : level(1,2),2);
  const {rows} = sample(45);
  expect(rows).toMatchObject(count%2 ? [] : [{object:"lamp",before:2,after:1,count:1}]);
  expect(sample(44).rows).toEqual(rows);
  stale.consume();
  expect(sample(44).rows).toEqual(rows);
});

it("does not mistake the edge of the display window for the original value", () => {
  const p = new Perception();
  p.add(level(1,2),0);
  for (let i=0; i<15; i++) p.add(i%2 ? level(0,2) : level(2,0),1);
  expect(p.sample(2,scope,[],[]).rows).toMatchObject([{count:15,after:0}]);
  p.add(level(0,1),2);
  expect(p.sample(2,scope,[],[]).rows).toEqual([]);
  expect(p.sample(46,scope,[],[]).rows).toEqual([]);
});

it("does not consume replacement writes at the same time after a clock rewind", () => {
  const p = new Perception();
  p.add(level(2,1),0);
  p.add(level(1,0),2);
  const stale = p.sample(2,scope,[],[]);
  p.sample(1,scope,[],[]);
  p.add(level(1,0),2);
  stale.consume();
  expect(p.sample(2,scope,[],[]).rows).toMatchObject([{before:2,after:0,count:2}]);
});
