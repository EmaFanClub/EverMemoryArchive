import { companionLabel } from "./visitor-name.mjs";
import { installHome, pickHome } from "./home-bar.mjs";
import { installPersonal } from "./personal-bar.mjs";
import { installSofa } from "./sofa-bar.mjs";
import { installShelf, pickShelf } from "./library-bar.mjs";
import { installPlayer, pickDeck } from "./vinyl-bar.mjs";
import { Raycaster, Vector3 } from "three";
import { objectSnapshot, objectLabel } from "./objects.mjs";
import { capacity, lamps } from "./prop-layout.mjs";
import { tripCommands } from "./places.mjs";

const camera = Symbol.for("HD0.objects.camera"),
  closeUp = Symbol.for("HD0.objects.view"),
  world = Symbol.for("HD0.objects.scene");
let ui;
// Project using the last rendered camera, including the real near plane, not
// guessed screen rectangles. Cast only for a short click near a target.
export function pickObject(cam, scene, x, y, w, h) {
  if (!cam || !scene?.cup || !w || !h) return "";
  const targets = [
    scene.cup.getWorldPosition(new Vector3()),
    ...lamps.map((p) => new Vector3(...p)),
  ];
  const hits = [];
  targets.forEach((p, i) => {
    const screen = p.clone().project(cam);
    if (screen.z < -1 || screen.z > 1) return;
    const dist = cam.position.distanceTo(p);
    const dx = (screen.x + 1) * 0.5 * w - x,
      dy = (1 - screen.y) * 0.5 * h - y;
    const err = Math.hypot(dx, dy);
    const r = Math.max(
      12,
      ((i ? 0.091 : 0.05) * h * cam.projectionMatrix.elements[5] * 0.5) / dist,
    );
    if (err > r || dist > 6) return;
    if (scene.room) {
      const ray = new Raycaster(
        cam.position,
        p.clone().sub(cam.position).normalize(),
        cam.near,
        dist - (i ? 0.114 : 0.046),
      );
      if (
        ray
          .intersectObject(scene.room, true)
          .some((hit) => hit.object.visible && !hit.object.material?.transparent)
      )
        return;
    }
    hits.push({ err, id: i ? "lamp:" + (i - 1) : "glass" });
  });
  return hits.sort((a, b) => a.err - b.err)[0]?.id ?? "";
}
const icons = {
  box: '<path d="m12 3 9 4.8v9L12 22l-9-5.2v-9L12 3Zm0 9.8L3 7.8m9 5 9-5m-9 5V22M7.5 5.4l9 5"/>',
  lamp: '<path d="M4 13 7 4h10l3 9Zm8 0v7m-4 0h8m1-7v3"/>',
  cup: '<path d="M5 3h14l-1.7 17H6.7Zm1 7q3-1.7 6 0t6 0"/>',
};
const icon = (id) => '<svg viewBox="0 0 24 24" aria-hidden="true">' + icons[id] + "</svg>";
const key = () => document.querySelector("#room");
const focus = () => key()?.focus({ preventScroll: true });
export function installObjects(opts) {
  const btn = document.createElement("button");
  btn.id = "objectsButton";
  btn.setAttribute("aria-controls", "roomThings");
  btn.title = "房间物件 · O";
  btn.innerHTML = icon("box") + "物件<kbd>O</kbd>";
  document.querySelector("#view")?.before(btn);
  const panel = document.createElement("section");
  panel.id = "roomThings";
  panel.hidden = true;
  panel.setAttribute("aria-label", "房间物件");
  panel.innerHTML =
    '<div class="thingTitle"><div class="thingTabs"><button data-item="personal">随身</button><button data-item="home">家里</button><button data-item="sofa">沙发</button><button data-item="vinyl">唱机</button><button data-item="library">书架</button><button data-item="nightstand">床头</button></div><button data-item="focus">看近些</button><button data-item="close" aria-label="关闭物件">×</button></div><section id="bedsideThings" aria-label="床头物件">' +
    '<div class="lampRow">' +
    ["左灯", "右灯"]
      .map(
        (name, i) =>
          '<div class="lampSwitch"><button data-item="lamp:' +
          i +
          '">' +
          icon("lamp") +
          name +
          '<span></span></button><button class="night" data-item="night:' +
          i +
          '" aria-label="' +
          name +
          '夜灯" title="切换夜灯亮度"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 15a8.1 8.1 0 0 1-10-10A8.3 8.3 0 1 0 19 15Z"/></svg></button></div>',
      )
      .join("") +
    "</div>" +
    '<div class="cupTitle">' +
    icon("cup") +
    '水杯<span class="holder"></span><span class="level"></span></div><div class="propActions"></div><div class="propState" role="status"></div></section>';
  document.body.append(panel);
  const $ = (q) => panel.querySelector(q);
  const personal = installPersonal(panel, opts);
  const home = installHome(panel, opts, near);
  const sofa = installSofa(panel, opts, (j) => {
    personal.select(j);
    tab("personal");
  });
  const player = installPlayer(panel, opts);
  const shelf = installShelf(panel, opts, {
    close() {
      toggle(false);
      focus();
    },
    focus(to, explicit) {
      near(true, to, explicit);
    },
    vinyl() {
      tab("vinyl");
      player.select(1);
      near(true);
    },
  });
  const fault = document.createElement("p");
  fault.hidden = true;
  fault.setAttribute("role", "status");
  fault.textContent = "这个面板暂时打不开。可以换一栏，或再点一次重试。";
  panel.append(fault);
  const state = (ui = {
    fault,
    home,
    shelf,
    personal,
    sofa,
    player,
    btn,
    panel,
    actions: $(".propActions"),
    label: $(".propState"),
    level: $(".level"),
    holder: $(".holder"),
    lamps: [$('[data-item="lamp:0"]'), $('[data-item="lamp:1"]')],
  });
  // Tab changes, picking and prop status are not camera commands.
  function near(on, to, explicit = false) {
    if (on && document.documentElement.hasAttribute("data-together") &&
        (!explicit || globalThis[Symbol.for("HD0.seats.camera")])) return;
    globalThis[closeUp] = !on
      ? false
      : state.tab === "home"
        ? "shelf:" + home.target()
        : state.tab === "sofa"
          ? "shelf:sofa"
          : state.tab === "library"
            ? "shelf:" + (to || shelf.target())
            : state.tab === "vinyl"
              ? "vinyl"
              : true;
    panel.toggleAttribute("data-detail", !!on);
    $("[data-item=focus]").textContent = on ? "回原视角" : "看近些";
    $("[data-item=focus]").setAttribute("aria-pressed", String(on));
  }
  function tab(name) {
    if (name !== state.tab && document.documentElement.hasAttribute("data-together")) near(false);
    fault.hidden = true;
    state.tab = name;
    if (name !== "personal") delete globalThis[Symbol.for("HD0.personal.view")];
    panel.dataset.tab = name;
    player.section.hidden = name !== "vinyl";
    home.section.hidden = name !== "home";
    personal.section.hidden = name !== "personal";
    $("[data-item=focus]").hidden = name === "personal";
    if (name === "personal") near(false);
    sofa.section.hidden = name !== "sofa";
    shelf.section.hidden = name !== "library";
    $("#bedsideThings").hidden = name !== "nightstand";
    for (const t of ["personal", "home", "sofa", "vinyl", "library", "nightstand"])
      $("[data-item=" + t + "]").setAttribute("aria-pressed", String(name === t));
    if (globalThis[closeUp]) near(true);
    if (state.s) showObjects(state.s);
  }
  tab("library");
  function toggle(on) {
    if (!on) {
      delete globalThis[Symbol.for("HD0.personal.view")];
      near(false);
    }
    if (on && document.documentElement.hasAttribute("data-together")) {
      const tag = document.querySelector("#tag")?.getBoundingClientRect();
      panel.toggleAttribute("data-left", !!tag?.width && tag.right > innerWidth - 452);
    }
    if (on && panel.hidden && !fault.hidden) tab(state.tab);
    panel.hidden = !on;
    btn.setAttribute("aria-expanded", String(on));
    if (on && state.s) showObjects(state.s);
  }
  toggle(false);
  const send = (id) => {
    if (id.startsWith("water:")) near(false);
    tripCommands.push("prop:" + id);
    focus();
  };
  function openSofa(id) {
    tab("sofa");
    sofa.select(id);
    toggle(true);
    near(true);
  }
  // Internal command sink shared by pointer and accessible menu input.
  state.inspect = (name, value) => {
    if (name === "sofa") return openSofa(value);
    if (name === "personal") personal.select(value);
    if (name === "home") home.select(value);
    tab(name);
    toggle(true);
    if (name === "library" && value != null) shelf.select(value);
    if (name === "vinyl" && value?.startsWith("sleeve:")) player.select(value.slice(7));
  };
  state.dismiss = () => toggle(false);
  window.addEventListener("hd0:sofa", () => openSofa(), opts);
  btn.addEventListener(
    "click",
    () => {
      if (panel.hidden && state.tab === "sofa") return openSofa();
      toggle(panel.hidden);
    },
    opts,
  );
  panel.addEventListener(
    "click",
    (e) => {
      const id = e.target.closest("button")?.dataset.item;
      if (!id) return;
      if (id === "home") {
        tab(id);
        near(true);
        return;
      }
      if (id === "sofa") {
        openSofa();
        return;
      }
      if (id === "personal" || id === "vinyl" || id === "nightstand" || id === "library") {
        tab(id);
        return;
      }
      if (id === "close") {
        toggle(false);
        focus();
      } else if (id === "focus") {
        near(!globalThis[closeUp], undefined, true);
        focus();
      } else send(id);
    },
    opts,
  );
  const canvas = key();
  let down;
  canvas.addEventListener(
    "pointerdown",
    (e) => {
      down =
        e.button === 0 && e.isPrimary && !e.shiftKey ? [e.clientX, e.clientY, e.pointerId] : null;
    },
    opts,
  );
  canvas.addEventListener("pointercancel", () => (down = null), opts);
  canvas.addEventListener(
    "pointermove",
    (e) => {
      if (down && Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 4) {
        down = null;
        if (globalThis[closeUp]) near(false);
      }
    },
    opts,
  );
  canvas.addEventListener(
    "pointerup",
    (e) => {
      const q = down;
      down = null;
      if (!q || e.pointerId !== q[2] || Math.hypot(e.clientX - q[0], e.clientY - q[1]) > 4) return;
      const box = canvas.getBoundingClientRect();
      const houseHit = pickHome(
        globalThis[camera],
        globalThis[world],
        e.clientX - box.left,
        e.clientY - box.top,
        box.width,
        box.height,
      );
      if (houseHit) {
        if (
          houseHit.startsWith("memo") ||
          houseHit.startsWith("plant:") ||
          houseHit.startsWith("climate:") ||
          houseHit.startsWith("laundry:")
        ) {
          tab("home");
          toggle(true);
          home.select(houseHit);
          near(true);
        } else tripCommands.push("home:light:" + houseHit + ":toggle");
        return;
      }
      const item = pickShelf(
        globalThis[camera],
        globalThis[world],
        e.clientX - box.left,
        e.clientY - box.top,
        box.width,
        box.height,
      );
      if (item?.sofa != null) {
        openSofa(item.sofa);
        return;
      }
      if (item !== null) {
        tab("library");
        toggle(true);
        shelf.select(item);
        return;
      }
      const id = pickObject(
        globalThis[camera],
        globalThis[world],
        e.clientX - box.left,
        e.clientY - box.top,
        box.width,
        box.height,
      );
      if (id === "glass") {
        tab("nightstand");
        toggle(true);
      } else if (id) send(id);
      else {
        const hit = pickDeck(
          globalThis[camera],
          globalThis[world],
          e.clientX - box.left,
          e.clientY - box.top,
          box.width,
          box.height,
        );
        if (hit) {
          tab("vinyl");
          toggle(true);
          if (hit.startsWith("sleeve:")) player.select(hit.slice(7));
        }
      }
    },
    opts,
  );
  window.addEventListener(
    "keydown",
    (e) => {
      if (
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        e.isComposing ||
        e.target.closest("input,textarea,[contenteditable]") ||
        document.querySelector("dialog[open]")
      )
        return;
      if (e.code === "KeyO" || (!panel.hidden && e.code === "Escape")) {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (!e.repeat) {
          toggle(panel.hidden);
          focus();
        }
      } else if (
        !panel.hidden &&
        ["KeyG", "KeyB", "KeyC", "KeyV", "KeyF", "Enter"].includes(e.code)
      )
        toggle(false);
      else if (globalThis[closeUp] && ["KeyW", "KeyA", "KeyS", "KeyD"].includes(e.code))
        near(false);
    },
    { ...opts, capture: true },
  );
  document.addEventListener(
    "pointerdown",
    (e) => {
      if (panel.hidden || panel.contains(e.target) || btn.contains(e.target) || e.target === canvas)
        return;
      toggle(false);
    },
    opts,
  );
  return () => {
    toggle(false);
    player.dispose();
    btn.remove();
    panel.remove();
    if (ui === state) ui = null;
  };
}
export const inspect = (name, value) => ui?.inspect(name, value);
export const dismissObjects = () => ui?.dismiss();
export function showObjects(s) {
  if (!ui) return;
  ui.s = s;
  if (!ui.fault.hidden) return;
  try {
    renderObjects(s);
  } catch (error) {
    // These views are also refreshed inside the simulation loop. Quarantine
    // the failed pane, not the room; retry only on explicit tab selection.
    ui.fault.hidden = false;
    for (const body of ui.panel.querySelectorAll(":scope > section")) body.hidden = true;
    delete globalThis[Symbol.for("HD0.personal.view")];
    console.warn("HD0: object pane unavailable", ui.tab, error?.name);
  }
}
function renderObjects(s) {
  if (!ui.panel.hidden && document.documentElement.hasAttribute("data-together")) {
    const unavailable = !!globalThis[Symbol.for("HD0.seats.camera")];
    const look = ui.panel.querySelector("[data-item=focus]");
    look.disabled = unavailable;
    look.title = unavailable ? "环绕视角可看特写" : "";
    if (unavailable && globalThis[closeUp]) ui.dismiss();
  }
  const playing = s.vinyl?.phase === "playing";
  if (ui.playing !== playing) {
    ui.playing = playing;
    ui.btn.classList.toggle("recordPlaying", playing);
  }
  ui.player.update(s, !ui.panel.hidden && ui.tab === "vinyl");
  if (ui.panel.hidden || ui.tab === "vinyl") return;
  if (ui.tab === "home") return ui.home.update(s);
  if (ui.tab === "personal") return ui.personal.update(s);
  if (ui.tab === "sofa") return ui.sofa.update(s);
  if (ui.tab === "library") return ui.shelf.update(s);
  const x = objectSnapshot(s);
  const { lights, night, owner, sips, actions, phase } = x;
  const cupCommands = actions.filter((a) => !/^prop:(lamp|night):/.test(a));
  const labels = {
    "take:0": "我拿杯子",
    "take:1": "请 " + companionLabel + " 拿",
    sip: "喝一口",
    "water:0": sips === capacity ? "我喝一口再倒满" : "我去倒水",
    "water:1": sips === capacity ? companionLabel + " 喝一口再倒满" : companionLabel + " 去倒水",
    give: owner ? "走近递给我" : "走近递给 " + companionLabel,
    put: "放回床头",
    accept: owner ? "我接过" : "让 " + companionLabel + " 接过",
    decline: "收回",
    cancel: "取消",
  };
  const status =
    objectLabel(s) ||
    (!cupCommands.length
      ? "手里还有事，结束后再拿杯子"
      : owner === -1
        ? "点房间里的灯可以直接开关"
        : !sips
          ? "杯子空了"
          : "递出以后，接过才换手");
  const hint = status + (s.objects.volatile ? " · 此次未保存" : "");
  if (ui.label.textContent !== hint) ui.label.textContent = hint;
  const id = JSON.stringify(x);
  if (ui.id === id) return;
  ui.id = id;
  ui.lamps.forEach((m, i) => {
    m.setAttribute("aria-pressed", String(lights[i]));
    m.querySelector("span").textContent = lights[i] ? (night[i] ? "微光" : "亮") : "灭";
    m.nextElementSibling.setAttribute("aria-pressed", String(lights[i] && night[i]));
  });
  ui.holder.textContent = ["在床头柜上", "在我手里", "在 " + companionLabel + " 手里"][owner + 1];
  ui.level.textContent = sips ? sips + " / " + capacity + " 口" : "空杯";
  ui.level.style.setProperty("--fill", (100 * sips) / capacity + "%");
  ui.actions.replaceChildren(
    ...cupCommands.map((key) => {
      const b = document.createElement("button"),
        cmd = key.slice(5);
      b.dataset.item = cmd;
      b.textContent = labels[cmd];
      return b;
    }),
  );
  ui.panel.dataset.phase = phase;
}
