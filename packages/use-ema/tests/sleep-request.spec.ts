import {it,expect} from "vitest";
import {roomHint,roomView,roomChoices,type RoomMotion} from "../src/services/room-turn.js";
const room={v:2,fish:"desk",seat:"away",activity:"free",phase:"solo",actions:["sleep_with","game_with","bed"]};
const busy={...room,doing:"game",actions:["break_activity"],goals:["sleep_with"]};
function select(v:object,label:string) {
  let motion:RoomMotion|undefined;
  const choice=roomChoices(roomView(v)!,()=>motion,m=>{motion=m}).find(c=>c.label===label);
  choice?.run(()=>{});
  return motion;
}
const invitation="邀请一起休息", response="应对方邀请一起休息";
it("responding now and initiating an invitation are different",()=>{
  expect(roomHint(roomView(room))).toContain("道晚安不是邀请");
  expect(select(room,response)).toEqual({skill:"sleep_with",reply:"request"});
  expect(select(room,invitation)).toEqual({skill:"sleep_with"});
  for(const k of ["应对方邀请坐到床边","应对方邀请一起玩游戏","确认上次邀请",""])
    expect(select(room,k)).toBeUndefined();
});
it("the busy actor may accept but never queues a future invitation",()=>{
  expect(roomHint(roomView(busy))).toContain("道晚安不是邀请");
  expect(select(busy,response+"（需先结束手上活动）")).toEqual({skill:"sleep_with",reply:"request"});
  expect(select(busy,invitation+"（需先结束手上活动）")).toBeUndefined();
  expect(select({...room,pending:"sleep_with"},response)).toBeUndefined();
  expect(select({...room,actions:[],pending:"sleep_with"},"确认上次邀请")).toEqual({answer:"accept"});
});
