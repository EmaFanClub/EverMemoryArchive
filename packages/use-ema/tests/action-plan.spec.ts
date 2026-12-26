import {it,expect} from "vitest";
import {roomHint,roomView,roomChoices,type RoomMotion,type RoomView} from "../src/services/room-turn.js";
function select(v:RoomView,label:string,motion?:RoomMotion){
  const choice=roomChoices(v,()=>motion,m=>{motion=m}).find(c=>c.label===label);
  return choice?.run(()=>{})?motion:undefined;
}
const hug="你靠近并抱住对方（需先结束手上活动）";
const cancel="取消尚未完成的目标";
const asleep={v:2,fish:"bed",seat:"away",activity:"free",phase:"solo",doing:"sleep",
  actions:["break_activity"],goals:["hug","stand"],awareness:{activity:"working",near:"near",recent:[]}};
it("goals and executable operations come from the scene, not prose",()=>{
  const v=roomView(asleep)!;
  expect(select(v,"看一眼对方")).toBeUndefined();
  expect(select(v,hug)).toEqual({skill:"hug"});
  expect(select(v,"停下自己正在做的事")).toEqual({skill:"break_activity"});
  expect(select(v,hug,{skill:"stand"})).toBeUndefined();
  for (const bad of ["room.pat","room.hug.tea","我想起床抱抱你","<Action goal=\"hug\">好</Action>"])
    expect(select(v,bad)).toBeUndefined();
  expect(roomView({...asleep,actions:[]})).toBeUndefined();
  expect(roomView({...asleep,goals:["cook"]})).toBeUndefined();
  expect(roomView({...asleep,seat:"desk"})).toBeUndefined();
});
it("request-only and observational feedback never authorize a future action",()=>{
  const feedback={goal:"hug",step:"break_activity",status:"unconfirmed"};
  const v=roomView({...asleep,feedback,requested:true})!;
  expect(roomHint(v)).toContain("unconfirmed");
  expect(select(v,hug)).toBeUndefined();
  expect(select(v,"回应明确请求："+hug)).toEqual({skill:"hug",reply:"request"});
  expect(roomView({...asleep,feedback:{...feedback,note:"extra"}})).toBeUndefined();
  expect(roomView({...asleep,feedback:{...feedback,status:"words"}})).toBeUndefined();
});
it("a change of mind must refer to an active plan, not an older receipt",()=>{
  const feedback={goal:"hug",step:"break_activity",status:"preparing"};
  const current=roomView({...asleep,goals:undefined,actions:[],feedback})!;
  expect(select(current,cancel)).toEqual({cancelGoal:true});
  expect(select(roomView(asleep)!,cancel)).toBeUndefined();
  expect(select(roomView({...asleep,feedback:{...feedback,status:"completed"}})!,cancel)).toBeUndefined();
  expect(select(current,cancel,{skill:"hug"})).toBeUndefined();
});
