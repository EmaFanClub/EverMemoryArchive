import { residentLabel } from "../scene/label.mjs";
// No DOM, key codes or controller bindings. Pointing only selects a target.
// A separate confirm must resolve against that target's finite action list.
export const targets = { me: "我", fish: residentLabel, pair: "一起", room: "房间" };
const seat = (id, title, icon, cue) => ({ id, title, icon, kind: "trip", cue });
const panel = (id, title, icon, name = id, value) => ({ id, title, icon, kind: "panel", name, value });
const more = (id, title, icon) => ({ id, title, icon, kind: "more" });
const home = (id, label, icon) => panel(id, label, icon, "home", id);
const walk = who => ({id:"walk",title:"选择目的地",icon:"walk",kind:"walk",who});
function personal(who) {
  const actor = who ? "her" : "my";
  return [
    panel("carry","随身活动","bag","personal",who),
    walk(who),
    seat("up","起身 / 停下","stand",who ? "herUp" : "walkOut"),
    seat("sofa","坐沙发","sofa",actor+"Sofa"),
    seat("desk","坐书桌前","desk",actor+"DeskSeat"),
    seat("bed","坐床边","bed",actor+"BedSeat"),
  ];
}
const menus = {
  me: personal(0),
  fish: personal(1),
  pair: [
    {id:"read", title:"共读", icon:"book",kind:"reading"},
    seat("tv","看电视","tv","life:tv"),
    seat("game","玩游戏","game","life:game"),
    seat("web","上网","desk","life:web"),
    seat("wash","洗澡","wash","life:wash"),
    seat("sleep","睡觉","moon","life:sleep"),
    walk(2),
    seat("sofa","坐一起","sofa","togetherSofa"),
    seat("up","一起起身","stand","bothUp"),
  ],
  room: [
    panel("library","书架","book"), panel("vinyl","唱机","disc"), panel("sofa","沙发和抱枕","sofa"),
    panel("nightstand","床头柜","lamp"),more("chores","日常家务","cup"),more("space","居住环境","sun"),
  ],
  chores: [
    home("tea","泡茶","cup"),home("meal","做饭和餐后","meal"),home("memo","冰箱留言","note"),
    home("plant","照顾植物","plant"),home("laundry","晾晒衣物","shirt"),panel("water","水杯","glass","nightstand"),
  ],
  space: [home("lights","灯光","lamp"),home("climate","空调","wind"),home("reality","窗帘和天气","sun")],
};
for (const rows of Object.values(menus)) {
  rows.forEach(Object.freeze);
  Object.freeze(rows);
}
export const actionsFor = target => Object.hasOwn(menus,target) ? menus[target] : [];
export function resolveAction(target,id) {
  return actionsFor(target).find(item=>item.id===id) ?? null;
}

// Distances in world metres along one normalized ray, not screen pixels.
// The same resolver can consume a mouse pick or controller raycast result.
export function nearestTarget(hits, cutoff = Infinity) {
  let selected = null;
  for (const {target, distance} of hits) {
    if ((target === "me" || target === "fish") && Number.isFinite(distance) &&
        distance >= 0 && distance < cutoff) {
      cutoff = distance;
      selected = target;
    }
  }
  return selected;
}

export function confirmAction(target,id,ports) {
  const choice=resolveAction(target,id);
  if (!choice) return false;
  switch (choice.kind) {
    case "panel": ports.panel(choice.name,choice.value); break;
    case "trip": ports.trip(choice.cue); break;
    case "walk": ports.walk(choice.who); break;
    case "reading": ports.reading(); break;
    case "more": ports.more(choice.id); break;
    default: return false;
  }
  return true;
}
