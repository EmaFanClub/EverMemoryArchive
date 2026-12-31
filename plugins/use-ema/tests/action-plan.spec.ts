import {it,expect} from "vitest";
import {roomHint,roomView,roomWorld,type RoomMotion,type RoomView} from "../../ema-world-room-hd0/src/room-turn.js";
function select(v:RoomView,action:string,args={},motion?:RoomMotion){
  const act=roomWorld(v,()=>motion,m=>{motion=m});
  return act(action,args,()=>{})?motion:undefined;
}
const asleep={v:2,fish:"bed",seat:"away",activity:"free",phase:"solo",doing:"sleep",
  actions:["break_activity"],goals:["hug","stand"],awareness:{activity:"working",near:"near"}};
it("goals and executable operations come from the scene, not prose",()=>{
  const v=roomView(asleep)!;
  const describe=roomWorld(v,()=>undefined,()=>{throw Error("unexpected motion")});
  expect(describe("inspect",{object:"visitor"},()=>{})).toMatchObject({verbs:["hug"],description:expect.stringContaining("需先结束手上活动")});
  const seated=roomView({...asleep,goals:["desk"]})!;
  const desk=roomWorld(seated,()=>undefined,()=>{throw Error("unexpected motion")});
  expect(desk("inspect",{object:"desk"},()=>{})).toMatchObject({
    verbs:["move"],description:expect.stringContaining("需先结束手上活动")});
  expect(select(seated,"move",{object:"desk"})).toEqual({skill:"desk",target:"desk"});
  expect(select(seated,"desk",{object:"desk"})).toBeUndefined();
  expect(select(v,"glance")).toBeUndefined();
  expect(select(v,"hug")).toEqual({skill:"hug"});
  expect(select(v,"break_activity")).toEqual({skill:"break_activity"});
  expect(select(v,"hug",{},{skill:"stand"})).toBeUndefined();
  for (const bad of ["room.pat","room.hug.tea","我想起床抱抱你","<Action goal=\"hug\">好</Action>"])
    expect(select(v,bad)).toBeUndefined();
  expect(roomView({...asleep,actions:[]})).toBeUndefined();
  expect(roomView({...asleep,goals:["cook"]})).toBeUndefined();
  expect(roomView({...asleep,seat:"desk"})).toBeUndefined();
});
it("a receipt for an earlier hug cannot put it back among the current goals",()=>{
  const feedback={goal:"hug",step:"break_activity",status:"unconfirmed"};
  const v=roomView({...asleep,feedback,goals:["stand"]})!;
  expect(roomHint(v)).toContain("unconfirmed");
  expect(select(v,"hug")).toBeUndefined();
  expect(select(v,"hug",{reply:"request"})).toBeUndefined();
  expect(select(v,"stand")).toEqual({skill:"stand"});
  expect(roomView({...asleep,feedback:{...feedback,note:"extra"}})).toBeUndefined();
  expect(roomView({...asleep,feedback:{...feedback,status:"words"}})).toBeUndefined();
});
it("a change of mind must refer to an active plan, not an older receipt",()=>{
  const feedback={goal:"hug",step:"break_activity",status:"preparing"};
  const current=roomView({...asleep,goals:undefined,actions:[],feedback})!;
  expect(select(current,"cancelGoal")).toEqual({cancelGoal:true});
  expect(select(roomView(asleep)!,"cancelGoal")).toBeUndefined();
  expect(select(roomView({...asleep,feedback:{...feedback,status:"completed"}})!,"cancelGoal")).toBeUndefined();
  expect(select(current,"cancelGoal",{},{skill:"hug"})).toBeUndefined();
});
