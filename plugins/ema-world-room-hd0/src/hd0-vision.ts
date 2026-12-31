// Scene bindings only. Logical seats, not costume, mesh or account names,
// determine who is the observer and who is visiting in this private room.
import type { WorldEntities } from "@prism-shadow/ema-world/scene";

export const roomEntities=Object.freeze<WorldEntities>({
  self:{name:"自己",kind:"self"},visitor:{name:"同室的对方（当前用户）",kind:"person"},
  desk:{name:"书桌",kind:"place"},sofa:{name:"沙发",kind:"place"},
  shelf:{name:"书架",kind:"place"},bed:{name:"床",kind:"place"},
  table:{name:"茶几",kind:"place"},window:{name:"窗户",kind:"place"},
  ...Object.fromEntries(["cup","phone","book"].flatMap((key,i)=>[0,1].map(j=>
    [key+j,{name:["茶杯","手机","书"][i],kind:"object"}])))
});
export const details=Object.keys(roomEntities).filter(id=>id!=="self");
