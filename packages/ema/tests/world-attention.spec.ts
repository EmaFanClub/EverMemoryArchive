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
