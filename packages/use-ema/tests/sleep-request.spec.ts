import {it,expect} from "vitest";
import {roomHint,roomView,roomEnvelope} from "../src/services/room-turn.js";
const room={v:2,fish:"desk",seat:"away",activity:"free",phase:"solo",actions:["sleep_with","game_with","bed"]};
const busy={...room,doing:"game",actions:["break_activity"],goals:["sleep_with"]};
const select=(v:object,k:string)=>roomEnvelope("<Action "+k+">一起睡吧。</Action>",roomView(v)).motion;
it("responding now and initiating an invitation are different",()=>{
  expect(roomHint(roomView(room))).toContain('skill="sleep_with" reply="request"');
  expect(select(room,'skill="sleep_with" reply="request" target="bed"')).toEqual({skill:"sleep_with",reply:"request",target:"bed"});
  expect(select(room,'skill="sleep_with"')).toEqual({skill:"sleep_with"});
  for(const k of ['skill="bed"','skill="game_with"','skill="sleep_with" target="tea"','goal="sleep_with"'])
    expect(select(room,k+' reply="request"')).toBeUndefined();
  expect(select(room,'skill="sleep_with" reply="accept"')).toBeUndefined();
  expect(select(room,'')).toBeUndefined();
});
it("the busy actor may accept but never queues a future invitation",()=>{
  expect(roomHint(roomView(busy))).toContain('goal="sleep_with" reply="request"');
  expect(select(busy,'goal="sleep_with" reply="request"')).toEqual({skill:"sleep_with",reply:"request"});
  expect(select(busy,'goal="sleep_with"')).toBeUndefined();
  expect(select(busy,'skill="sleep_with" reply="request"')).toBeUndefined();
  expect(select({...room,pending:"sleep_with"},'skill="sleep_with" reply="request"')).toBeUndefined();
  expect(select({...room,actions:[],pending:"sleep_with"},'answer="accept"')).toEqual({answer:"accept"});
});
