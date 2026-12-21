import {it,expect} from "vitest";
import {roomHint,roomView,roomEnvelope} from "../src/services/room-turn.js";
const asleep={v:2,fish:"bed",seat:"away",activity:"free",phase:"solo",doing:"sleep",
  actions:["break_activity"],goals:["hug","stand"],awareness:{activity:"working",near:"near",recent:[]}};
it("goals and executable operations stay separate, no prose inference",()=>{
  const view=roomView(asleep)!;
  expect(view).toBeTruthy();
  const choose=(a:string)=>roomEnvelope('<Action '+a+'>我想起床。</Action>',view).motion;
  expect(roomHint(view)).toContain("可选择的后续目标");
  expect(choose('goal="hug" focus="listen"')).toEqual({skill:"hug"});
  expect(choose('skill="break_activity" focus="glance"')).toEqual({skill:"break_activity"});
  expect(choose('goal="hug" skill="stand"')).toBeUndefined();
  for (const goal of asleep.goals)
    expect(choose('skill="'+goal+'"')).toBeUndefined();
  expect(choose('goal="pat"')).toBeUndefined();
  expect(choose('goal="stand" target="tea"')).toBeUndefined();
  expect(roomEnvelope("<Action>我想起床抱抱你</Action>",view).motion).toBeUndefined();
  expect(roomView({...asleep,actions:[]})).toBeUndefined();
  expect(roomView({...asleep,goals:["cook"]})).toBeUndefined();
  expect(roomView({...asleep,seat:"desk"})).toBeUndefined();
});
it("request-only and observational feedback never authorize a future action",()=>{
  const feedback={goal:"hug",step:"break_activity",status:"unconfirmed"};
  const v=roomView({...asleep,feedback,requested:true})!;
  expect(roomHint(v)).toContain("结果未确认");
  expect(roomEnvelope('<Action goal="hug">好</Action>',v).motion).toBeUndefined();
  expect(roomEnvelope('<Action goal="hug" reply="request">好</Action>',v).motion).toEqual({skill:"hug",reply:"request"});
  expect(roomView({...asleep,feedback:{...feedback,note:"extra"}})).toBeUndefined();
  expect(roomView({...asleep,feedback:{...feedback,status:"words"}})).toBeUndefined();
});
it("a change of mind must refer to an active plan, not an older receipt",()=>{
  const request='<Action goal="cancel">先停一下。</Action>';
  const feedback={goal:"hug",step:"break_activity",status:"preparing"};
  const current=roomView({...asleep,goals:undefined,actions:[],feedback})!;
  expect(roomEnvelope(request,current).motion).toEqual({cancelGoal:true});
  expect(roomEnvelope(request,roomView(asleep)).motion).toBeUndefined();
  expect(roomEnvelope(request,roomView({...asleep,feedback:{...feedback,status:"completed"}})).motion).toBeUndefined();
  expect(roomEnvelope(request.replace("cancel", 'cancel" skill="hug'),current).motion).toBeUndefined();
});
