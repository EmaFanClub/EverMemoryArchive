import {expect,it} from "vitest";
import {
  observeTrajectory,
  catalogReader,
  type ReviewMaterial,
} from "../src/cognition/trajectory-observer.js";
const scope={actor:"resident",space:"private"};
const now=1800000000;
const os:ReviewMaterial={...scope,at:now-60,turn:1,kind:"os",body:"记得花园里那一小株蒲公英"};
it("reviewer receives authored private material only; caller output cannot invent references, dialogue or commands",async()=>{
  const fixtures=[os,{...os,space:"group"},{...os,actor:"other"},
    {...os,at:now-30*86400},{...os,kind:"thinking" as const},{...os,kind:"user" as const}];
  const res=await observeTrajectory(scope,fixtures as ReviewMaterial[],async rows=>{
    expect(rows).toEqual([{source:"e0",at:os.at,kind:"os",body:os.body}]);
    return [{source:"e0",topic:"园艺",intention:"<raw>",body:os.body},{source:"foreign",topic:"捏造"}];
  },now);
  expect(res).toEqual([{turn:1,topic:"园艺"}]);
});
it("repetition is not desire; an ambiguous reference is not a missing skill",async()=>{
  const reader=catalogReader([{label:"园艺",aliases:["蒲公英"],capability:"plant"},{label:"绘画",aliases:["画画"]}]);
  const log=await observeTrajectory(scope,[os,{...os,turn:2,kind:"wish"},
    {...os,turn:3,body:"我想画画，把蒲公英画下来"}],reader,now);
  expect(log).toEqual([{turn:1,topic:"园艺"},{turn:2,topic:"园艺",desire:{label:"园艺",skill:"plant"}}]);
});
