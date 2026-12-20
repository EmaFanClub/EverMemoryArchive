import { cleanView,cleanMotion } from "../../../../../scripts/expression/room/scene/room-policy.mjs";
import { hd0Gestures, hd0Social, hd0Places, hd0Company } from "../../../../ema/src/worlds/hd0-actions.ts";
// No actions that require a life-service writer or a separate contact grant.
const foreground = new Set([...hd0Gestures,...hd0Social,...hd0Places,...hd0Company]
  .map(x=>x.id).filter(id=>!["hug","pat","kiss"].includes(id)));

// This adapter is loaded in its own same-origin frame. Leaving it releases
// the entire renderer, clock, geometry buffers, listeners and GPU context.
const slot = Symbol.for("ema.room.mount");
const mount = parent[Symbol.for("ema.room.acquire")](window);
const $ = q=>document.querySelector(q);
const label = mount.actor?.name || "EMA";
document.documentElement.dataset.label = label;
document.documentElement.dataset.resident = mount.actor?.id || "";
$("header .id small").textContent = mount.actor ? (mount.actor.share ? "前台房间 · 对话与动作" : "前台房间 · 工坊文字对话") : "前台房间 · 未连接对话";
$("#tag b").textContent = label;
$("#room").setAttribute("aria-label","房间，WASD 移动，Enter 对话");
$("#restart").textContent = "回到起点";
$("#call").title = "E · 打开文字对话";
$("#call").hidden = $("#sync").hidden = $("#mark").hidden = $("#privacy").hidden = true;
$("#talk").hidden = !mount.actor;

// Local scene initialization, not a successful read from the life service.
// There is no background tick, arrival, contact, voice or household grant.
function bind(toast,current,openChat) {
  const info = () => toast("前台房间 · 不连接后台作息和物品存档");
  const enter = s=>{
    const {ai}=current();
    if (!ai.mergeHome(s,{
      status:"ready", activity:"resting", age:0, seq:1,
      habitat:{v:1,at:"sofaWindow",hand:null,version:null,page:null,layout:0,
        revision:1,vase:false,bins:{table:[],tray:[],night:[],sofa:[]}},
    },ai.residentPose)) throw Error("前台场景初始化失败");
  };
  return {
    canSend: !!mount.actor,
    textOnly: !mount.actor?.share,
    tick(){ const {s}=current(); if (s?.house?.revision<0) enter(s); },
    restore(_,s){enter(s);return false;},
    synced(s){return s?.house?.revision>=0 && !s.house.local && !s.rehearsal;},
    contact:{call(){if(mount.actor)openChat();else info();},rendered(){}},
    info,
  };
}
const pending = new Set();
async function api(name,data,signal) {
  if (name==="reality") return {available:false};
  if (name!=="studio-chat" || data.confirm!==true || !mount.actor || !data.id ||
      pending.has(data.id) || document.hidden) return {ok:false,reason:"unavailable"};
  pending.add(data.id);
  if (pending.size>512) pending.delete(pending.values().next().value);
  const scene = mount.actor.share && cleanView(data.room);
  const room = scene ? {...scene, actions:scene.actions.filter(id=>foreground.has(id))} : undefined;
  const {say,motion,delivery} = await mount.actor.turn(data.words,signal,room);
  // As in the managed room, the existing outstanding ticket, current pose
  // and invitation checks ultimately decide whether a selection can play.
  const selected = room && cleanMotion(room,motion,delivery);
  return {ok:true,id:data.id,say,...(selected?{motion:selected}:{})};
}
globalThis[slot]={...mount,revision:__ROOM_REVISION__,api,bind};
import("./boot.mjs").catch(()=>mount.failed());
