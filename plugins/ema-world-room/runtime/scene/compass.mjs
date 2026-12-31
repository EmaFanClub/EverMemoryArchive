import { ordinaryUI } from "./visit-actions.mjs";
import { residentLabel } from "../scene/label.mjs";
import { Sphere, Vector3 } from "three";
import { actionsFor, targets, nearestTarget, confirmAction } from "./action-map.mjs";
import { inspect, dismissObjects } from "./object-bar.mjs";
import { dismissTouchChoices } from "./touch-bar.mjs";
import { placeDOM } from "./place-bar.mjs";
import { tripCommands } from "./places.mjs";
import { bookInput } from "./reading.mjs";

const symbols = {
  compass:"M12 2a10 10 0 1 0 .001 0M16 8l-2.3 5.7L8 16l2.3-5.7Z",
  walk:"M3 6l6-3 6 3 6-3v15l-6 3-6-3-6 3zM9 3v15m6-12v15",
  bag:"M4 8h16l1 12H3zM8 9V6a4 4 0 1 1 8 0v3",
  stand:"M12 17V3m-6 6 6-6 6 6M4 18v3h16v-3",
  sofa:"M5 11V7q0-3 3-3h8q3 0 3 3v4M6 14h12v-2a2 2 0 1 1 4 0v6H2v-6a2 2 0 1 1 4 0zM5 18v2m14-2v2",
  desk:"M4 4h16v11H4zM2 19h20m-12-4v4m4-4v4",
  bed:"M3 4v16m18 0v-9q0-3-3-3h-7v7M3 15h18M6 8a2 2 0 1 0 .01 0",
  book:"M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14",
  tv:"M3 6h18v13H3zM8 2l4 4 4-4M8 21h8",
  game:"M7 7h10c3 0 5 6 5 10s-5 0-6-1H8c-1 1-6 5-6 1S4 7 7 7ZM6 12h4M8 10v4m6-3h.5m2 2h.5",
  wash:"M4 20V6c0-5 8-5 9 0M9 10a4 4 0 0 1 8 0ZM10 13l-1 2m5-2v2m4-2 1 2m-7 3-1 2",
  moon:"M20 15A9 9 0 0 1 9 4a9 9 0 1 0 11 11ZM17 2v6m-3-3h6",
  lamp:"M4 13 7 4h10l3 9Zm8 0v7m-4 0h8m1-7v3",
  disc:"M12 2a10 10 0 1 0 .01 0M12 9a3 3 0 1 0 .01 0M6 10q1-3 4-4",
  cup:"M4 9h13v4q0 6-6 6h-1q-6 0-6-6zM17 10h2a3 3 0 0 1 0 6h-2M8 3v3m5-3v3M3 21h16",
  meal:"M3 11h18q-1 8-9 8t-9-8M9 20h6m-6-9 9-8M12 11l9-5",
  note:"M4 3h16v12l-6 6H4zM14 21v-6h6M8 8h8m-8 4h4",
  plant:"M12 21V9q0-6 9-6 0 8-9 8M12 15Q3 15 3 7q9 0 9 8m-5 6h10",
  shirt:"M8 3q4 6 8 0l6 4-3 5-2-2v11H7V10l-2 2-3-5z",
  glass:"M5 3h14l-1.7 17H6.7Zm1 7q3-1.7 6 0t6 0",
  wind:"M3 8h10a3 3 0 1 0-3-3m-6 7h15a2 2 0 1 0-2-2M3 16h10a3 3 0 1 1-3 3",
  sun:"M12 7a5 5 0 1 0 .01 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5",
};
const icon = id => '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+symbols[id]+'"/></svg>';
const $ = q => document.querySelector(q);
let activeMenu;

// Picking never triggers an action. Clip hidden first-person rigs and props
// between the eye and a candidate; raycast only on release, not every frame.
export function pickVisitor(ray, actors, room) {
  if (!activeMenu || !$("#panel").hidden || $("#dock").hidden ||
      globalThis[Symbol.for("HD0.objects.view")]) return false;
  const hits = visitorHits(ray,actors);
  if (!hits.length) return false;
  const obstacle = ray.intersectObject(room,true).find(({object:o})=>
    o.isMesh && o.visible && !o.material?.transparent);
  const target = nearestTarget(hits,obstacle?.distance);
  if (!target) return false;
  activeMenu.open(target);
  return true;
}
export function revealCompass(target) {
  activeMenu?.open(target);
}
export function visitorHits(ray, actors) {
  const hits = [];
  for (const [i,actor] of actors.entries()) {
    if (!actor.base.visible) continue;
    const head = actor.B.Head.getWorldPosition(new Vector3());
    const hips = actor.B.Hips.getWorldPosition(new Vector3());
    const mid = hips.clone().lerp(head,.5);
    for (const [center,r] of [[head,.162],[mid,.125],[hips,.117]]) {
      const pt = ray.ray.intersectSphere(new Sphere(center,r),new Vector3());
      const distance = pt?.distanceTo(ray.ray.origin);
      if (distance >= ray.near && distance <= ray.far) hits.push({target:i ? "fish":"me",distance});
    }
  }
  return hits;
}

export function installCompass(bar, opts) {
  if (!document.documentElement.hasAttribute("data-together")) return () => {};
  const dock = bar.parentNode, hub = document.createElement("button");
  const sheet = document.createElement("section");
  hub.id = "compassButton";
  hub.setAttribute("aria-controls","compass");
  hub.innerHTML = icon("compass")+"行动";
  hub.title = "选择人物、一起做的事或房间物件";
  sheet.id = "compass";
  sheet.setAttribute("aria-label","房间行动");
  sheet.innerHTML = '<div class="cmpHead"><div role="group" aria-label="选择对象"></div><button aria-label="收起行动" class="cmpClose">×</button></div>'+
    '<div class="cmpPath" hidden><button>‹　房间</button><strong></strong></div>'+
    '<div class="cmpGrid"></div><div class="cmpTouch"></div><div class="cmpFoot"></div>';
  const tabs = sheet.querySelector(".cmpHead div"), grid = sheet.querySelector(".cmpGrid");
  const path = sheet.querySelector(".cmpPath"), touch = sheet.querySelector(".cmpTouch");
  const note = sheet.querySelector(".cmpFoot");
  const social = $("#touchBar"), choices = $("#patChoices");
  const tag = $("#tag");
  // Don't put the menu over a centrally framed character on wide screens.
  const position = () => {
    const rect = tag.getBoundingClientRect();
    const x = rect.width ? rect.x + rect.width / 2 : 0;
    sheet.dataset.side = x && Math.abs(x-innerWidth/2) < 228 ?
      (x > innerWidth/2 ? "left" : "right") : "";
  };
  let current = "pair";
  const ports = {
    panel: inspect,
    walk: who => placeDOM.showFor(who),
    reading: () => { if (ordinaryUI()) tripCommands.push("read"); else bookInput.value = "toggleBook"; },
    trip: cue => tripCommands.push(cue),
    more: name => open(name),
  };
  function close() {
    sheet.hidden = true;
    hub.setAttribute("aria-expanded","false");
    if (sheet.contains(document.activeElement) || document.activeElement === hub)
      $("#room").focus({preventScroll:true});
    if (touch.contains(social)) {
      bar.insertBefore(social,hub);
      dock.prepend(choices);
      dismissTouchChoices();
    }
  }
  function changeTarget(target) {
    if (!actionsFor(target).length) return;
    current = target;
    for (const el of tabs.children)
      el.setAttribute("aria-pressed",String(el.dataset.target === (Object.hasOwn(targets,target)?target:"room")));
    path.hidden = Object.hasOwn(targets,target);
    path.querySelector("strong").textContent = target === "chores" ? "日常家务" : "居住环境";
    grid.replaceChildren();
    for (const item of actionsFor(target)) {
      const b = document.createElement("button");
      b.dataset.choice = item.id;
      b.innerHTML = icon(item.icon)+"<span></span>";
      b.querySelector("span").textContent = item.title;
      if (item.kind === "more") b.dataset.more = "";
      if (item.kind === "reading") {
        b.disabled = $("#readControl").disabled;
        b.querySelector("span").textContent = $("#readControl span").textContent;
      }
      if (item.id === "up")
        b.disabled = !!placeDOM.menu.querySelector('[data-trip="'+item.cue+'"]')?.disabled;
      const offer = ordinaryUI() && (target === "pair" || target === "fish");
      if (offer) {
        b.disabled = false;
        b.querySelector("span").textContent = "邀请 · " + item.title;
      }
      b.onclick = () => {
        if (current !== target || sheet.hidden || b.disabled) return;
        if (item.kind !== "more") close();
        if (offer) return tripCommands.push("invite:" + item.id);
        if (ordinaryUI() && target === "chores" && ["tea","meal","plant","laundry"].includes(item.id))
          return tripCommands.push("orbit:"+item.id);
        if (ordinaryUI() && target === "space" && item.id==="climate")
          return tripCommands.push("orbit:climate");
        confirmAction(target,item.id,ports);
      };
      grid.append(b);
    }
    touch.hidden = ordinaryUI() || target !== "fish";
    if (!touch.hidden) touch.append(social,choices);
    note.textContent = ordinaryUI() && (target === "fish" || target === "pair") ? "邀请由你发出，是否参加由她决定" : target === "fish" ? `动作仅在本机演练 · 说话和呼唤会传给${residentLabel}` :
      target === "pair" ? "双人动作在本机演练" :
      target === "me" ? "只操作自己的角色" : "点物件查看 · 选「看近些」切到特写";
  }
  function open(target) {
    dismissObjects();
    placeDOM.toggle();
    close();
    changeTarget(target);
    position();
    sheet.hidden = false;
    sheet.scrollTop = 0;
    hub.setAttribute("aria-expanded","true");
  }
  for (const [id,name] of Object.entries(targets)) {
    const tab = document.createElement("button");
    tab.dataset.target = id;
    tab.textContent = name;
    tab.onclick = () => open(id);
    tabs.append(tab);
  }
  path.querySelector("button").onclick = () => open("room");
  sheet.querySelector(".cmpClose").onclick = close;
  hub.onclick = () => sheet.hidden ? open(current) : close();
  document.addEventListener("pointerdown",e=>{
    if (!sheet.hidden && !sheet.contains(e.target) && !hub.contains(e.target)) close();
  },opts);
  window.addEventListener("keydown",e=>{
    if (sheet.hidden || e.isComposing || e.target.closest?.("input,textarea,[contenteditable]")) return;
    if (e.key === "Escape") {
      e.stopImmediatePropagation();
      e.preventDefault();
      if (!path.hidden) open("room"); else close();
      hub.focus({preventScroll:true});
    } else if (!["Tab","Shift","Control","Alt"].includes(e.key) &&
       !(e.target.closest("button") && ["Enter"," "].includes(e.key))) close();
  },{...opts,capture:true});
  tag.title = `查看${residentLabel}的行动`;
  tag.addEventListener("click",()=>{if (dock.hidden || !$("#panel").hidden) return;open("fish");},opts);
  bar.insertBefore(hub,$("#talk"));
  bar.append(sheet);
  dock.dataset.compass = "";
  document.documentElement.dataset.compass = "";
  activeMenu = {open};
  close();
  return () => {
    activeMenu = null;
    close();
    delete dock.dataset.compass;
    delete document.documentElement.dataset.compass;
    tag.removeAttribute("title");
    sheet.remove(); hub.remove();
  };
}
