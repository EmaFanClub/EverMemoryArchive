import {it,expect} from "vitest";
import {roomHint,roomView,roomAction} from "../src/services/room-turn.js";
const asleep={v:2,fish:"bed",seat:"away",activity:"free",phase:"solo",doing:"sleep",
  actions:["break_activity"],goals:["hug","stand"],awareness:{activity:"working",near:"near",recent:[]}};
it("goals and executable operations come from the scene, not prose",()=>{
  const v=roomView(asleep)!;
  expect(roomHint(v)).toContain("需要先结束");
  expect(roomAction(v,"room.hug")).toEqual({skill:"hug"});
  expect(roomAction(v,"room.break_activity")).toEqual({skill:"break_activity"});
  expect(roomAction(v,"room.hug",{skill:"stand"})).toBeUndefined();
  for (const bad of ["room.pat","room.hug.tea","我想起床抱抱你","<Action goal=\"hug\">好</Action>"])
    expect(roomAction(v,bad)).toBeUndefined();
  expect(roomView({...asleep,actions:[]})).toBeUndefined();
  expect(roomView({...asleep,goals:["cook"]})).toBeUndefined();
  expect(roomView({...asleep,seat:"desk"})).toBeUndefined();
});
it("request-only and observational feedback never authorize a future action",()=>{
  const feedback={goal:"hug",step:"break_activity",status:"unconfirmed"};
  const v=roomView({...asleep,feedback,requested:true})!;
  expect(roomHint(v)).toContain("unconfirmed");
  expect(roomAction(v,"room.hug")).toBeUndefined();
  expect(roomAction(v,"room.request.hug")).toEqual({skill:"hug",reply:"request"});
  expect(roomView({...asleep,feedback:{...feedback,note:"extra"}})).toBeUndefined();
  expect(roomView({...asleep,feedback:{...feedback,status:"words"}})).toBeUndefined();
});
it("a change of mind must refer to an active plan, not an older receipt",()=>{
  const feedback={goal:"hug",step:"break_activity",status:"preparing"};
  const current=roomView({...asleep,goals:undefined,actions:[],feedback})!;
  expect(roomAction(current,"room.cancel")).toEqual({cancelGoal:true});
  expect(roomAction(roomView(asleep)!,"room.cancel")).toBeUndefined();
  expect(roomAction(roomView({...asleep,feedback:{...feedback,status:"completed"}})!,"room.cancel")).toBeUndefined();
  expect(roomAction(current,"room.cancel",{skill:"hug"})).toBeUndefined();
});
