import {it,expect} from "vitest";
import {roomHint,roomView,roomWorld,type RoomMotion} from "../../ema-world-room-hd0/src/room-turn.js";
const room={v:2,fish:"desk",seat:"away",activity:"free",phase:"solo",actions:["sleep_with","game_with","bed"]};
const busy={...room,doing:"game",actions:["break_activity"],goals:["sleep_with"]};
function select(v:object,action:string,args={}) {
  let motion:RoomMotion|undefined;
  const act=roomWorld(roomView(v)!,()=>motion,m=>{motion=m});
  act(action,args,()=>{});
  return motion;
}
const response={reply:"request"};
function sleepDescription(v:object){
  const act=roomWorld(roomView(v)!,()=>undefined,()=>{throw Error("unexpected motion")});
  const bed=act("inspect",{object:"bed"},()=>{}) as {verbs:string[];description:string};
  expect(bed.verbs).toContain("sleep_with");
  return bed.description;
}
it("responding now and initiating an invitation are different",()=>{
  expect(roomHint(roomView(room))).toBe(roomHint(roomView({...room,actions:["bed"]})));
  expect(sleepDescription(room)).toContain("邀请一起休息");
  expect(sleepDescription(room)).toContain('args.reply="request"');
  expect(select(room,"sleep_with",response)).toEqual({skill:"sleep_with",reply:"request"});
  expect(select(room,"sleep_with")).toEqual({skill:"sleep_with"});
  expect(select(room,"sleep_with",{reply:"accept"})).toBeUndefined();
  for(const k of ["bed","game_with","accept",""]) expect(select(room,k,response)).toBeUndefined();
});
it("the busy actor may accept but never queues a future invitation",()=>{
  expect(roomHint(roomView(busy))).toBe(roomHint(roomView({...busy,goals:undefined})));
  expect(sleepDescription(busy)).not.toContain("邀请一起休息");
  expect(sleepDescription(busy)).toContain('args.reply="request"');
  expect(select(busy,"sleep_with",response)).toEqual({skill:"sleep_with",reply:"request"});
  expect(select(busy,"sleep_with")).toBeUndefined();
  expect(select({...room,pending:"sleep_with"},"sleep_with",response)).toBeUndefined();
  expect(select({...room,actions:[],pending:"sleep_with"},"accept")).toEqual({answer:"accept"});
});
