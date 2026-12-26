import {it,expect} from "vitest";
import {roomHint,roomView,roomAction} from "../src/services/room-turn.js";
const room={v:2,fish:"desk",seat:"away",activity:"free",phase:"solo",actions:["sleep_with","game_with","bed"]};
const busy={...room,doing:"game",actions:["break_activity"],goals:["sleep_with"]};
const select=(v:object,k:string)=>roomAction(roomView(v)!,"room."+k);
it("responding now and initiating an invitation are different",()=>{
  expect(roomHint(roomView(room))).toContain("room.request.sleep_with");
  expect(select(room,"request.sleep_with")).toEqual({skill:"sleep_with",reply:"request"});
  expect(select(room,"sleep_with")).toEqual({skill:"sleep_with"});
  for(const k of ["request.bed","request.game_with","request.sleep_with.tea","accept",""])
    expect(select(room,k)).toBeUndefined();
});
it("the busy actor may accept but never queues a future invitation",()=>{
  expect(roomHint(roomView(busy))).toContain("room.request.sleep_with");
  expect(select(busy,"request.sleep_with")).toEqual({skill:"sleep_with",reply:"request"});
  expect(select(busy,"sleep_with")).toBeUndefined();
  expect(select({...room,pending:"sleep_with"},"request.sleep_with")).toBeUndefined();
  expect(select({...room,actions:[],pending:"sleep_with"},"accept")).toEqual({answer:"accept"});
});
