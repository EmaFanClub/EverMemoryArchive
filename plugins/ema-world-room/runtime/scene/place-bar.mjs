import { residentLabel } from "../scene/label.mjs";
import { deskGaming } from "./activity-model.mjs";
import { walks, WALK_KEYS } from "./goals.mjs";
import { nightLabel } from "./night-model.mjs";
import { worldKeys, tripCommands, spotsName, worldNames, PLACE_ACTIONS } from "./places.mjs";

let placeDOM;
function installPlaces(dock, opts) {
  const box = dock.parentNode;
  const btn = document.createElement("button");
  btn.id = "placesButton";
  btn.title = "去哪里 · G";
  btn.setAttribute("aria-controls", "placesMenu");
  btn.setAttribute("aria-expanded", "false");
  btn.innerHTML =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9.5"/><path d="M16 8l-2.25 5.75L8 16l2.25-5.75Z"/></svg><span>去哪里</span><kbd>G</kbd>';
  dock.insertBefore(btn, document.querySelector("#talk"));
  const root = document.createElement("section");
  root.id = "itinerary";
  root.hidden = true;
  const row = (who, sofa, play, up) =>
    '<div class="placeRow"><strong>' +
    who +
    "</strong>" +
    [
      [sofa, "去沙发"],
      [play, "玩游戏"],
      [up, "起身"],
    ]
      .map(
        ([name, title]) =>
          '<button aria-label="' +
          who +
          title +
          '" data-trip="' +
          name +
          '">' +
          title +
          "</button>",
      )
      .join("") +
    "</div>";
  root.innerHTML =
    '<section id="placesMenu" aria-label="去哪里" hidden><div class="placeTitle">去哪里<span>选一个人，或一起去</span><button data-trip="hide" aria-label="关闭">×</button></div>' +
    row("我", "mySofa", "myDesk", "walkOut") +
    row(document.documentElement.hasAttribute("data-together")?residentLabel:"Astra", "herSofa", "herDesk", "herUp") +
    row("一起", "togetherSofa", "togetherDesk", "bothUp") +
    '<div class="walkFilter" aria-label="谁去" role="group"><strong>走到</strong>' +
    ["我", document.documentElement.hasAttribute("data-together")?residentLabel:"Astra", "一起"]
      .map(
        (name, i) => '<button data-who="' + i + '" aria-pressed="' + !i + '">' + name + "</button>",
      )
      .join("") +
    "</div>" +
    '<div class="walkList">' +
    Object.entries(walks)
      .filter(
        ([key]) =>
          !walks[key].library && !walks[key].internal && !["Nightstand", "Pass"].includes(key),
      )
      .map(([key, dest]) => '<button data-go="' + key + '">' + dest.label + "</button>")
      .join("") +
    "</div>" +
    "<footer>移动接管自己的路线 · <kbd>Esc</kbd> 停下 · <kbd>E</kbd> 叫她过来</footer></section>" +
    '<section id="tripWorld" aria-label="房间里的电脑" hidden><canvas id="tripCanvas" width="800" height="440"></canvas></section>' +
    '<div id="placeStatus" hidden><span id="placeWho"></span><button data-sofa hidden>沙发</button><span id="atlasTools" hidden><button data-trip="magnify"><span>看屏幕</span><kbd>M</kbd></button><button data-trip="nextWorld">换世界<kbd>N</kbd></button></span><button data-trip="walkOut">起身<kbd>X</kbd></button></div>';
  if(document.documentElement.hasAttribute('data-together'))
    root.querySelector('footer').lastChild.textContent=` 叫${residentLabel}`;
  box.prepend(root);
  const $ = (q) => root.querySelector(q);
  const menu = $("#placesMenu"),
    atlas = $("#tripWorld"),
    status = $("#placeStatus"),
    tools = $("#atlasTools");
  const closer = $("[data-trip=magnify] span"),
    who = $("#placeWho");
  const focus = () => document.querySelector("#room")?.focus({ preventScroll: true });
  const toggle = (what = "", on = true) => {
    menu.hidden = !(what === "menu" && on);
    atlas.hidden = !(what === "atlas" && on);
    btn.setAttribute("aria-expanded", String(!menu.hidden));
    closer.textContent = atlas.hidden ? "看屏幕" : "收起";
    root.hidden = menu.hidden && atlas.hidden && status.hidden;
    worldKeys.clear();
  };
  const ui = (placeDOM = {
    root,
    btn,
    box,
    menu,
    atlas,
    status,
    who,
    tools,
    toggle,
    player: false,
    desk: false,
    playing: false,
    sofa: $("#placeStatus [data-sofa]"),
    rise: $("#placeStatus [data-trip=walkOut]"),
    nav: [...menu.querySelectorAll(".placeRow button")],
  });
  ui.sofa.onclick = () => {
    toggle();
    window.dispatchEvent(new Event("hd0:sofa"));
  };
  btn.onclick = () => {
    toggle("menu", menu.hidden);
    focus();
  };
  function choose(k) {
    if (k === "magnify") toggle("atlas", atlas.hidden);
    else if (k === "nextWorld") tripCommands.push(k);
    else {
      toggle();
      if (k !== "hide") tripCommands.push(k);
    }
    focus();
  }
  let walker = 0;
  const members = menu.querySelectorAll("[data-who]");
  function selectWalker(index) {
    walker = index;
    for (const other of members) other.setAttribute("aria-pressed", String(Number(other.dataset.who) === index));
  }
  ui.showFor = index => { selectWalker(index); toggle("menu"); };
  for (const b of members) b.onclick = () => selectWalker(Number(b.dataset.who));
  for (const b of menu.querySelectorAll("[data-go]"))
    b.onclick = () => choose(WALK_KEYS[walker] + b.dataset.go);
  for (const button of root.querySelectorAll("[data-trip]"))
    button.onclick = () => choose(button.dataset.trip);
  const typing = () =>
    !!document.querySelector("dialog[open],#conversation:not([hidden]),#panel:not([hidden])");
  window.addEventListener(
    "keydown",
    (e) => {
      if (
        e.isComposing ||
        e.keyCode === 229 ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        e.target.closest("input,textarea,[contenteditable]") ||
        typing()
      )
        return;
      const k = e.code;
      const walk =
        ui.playing &&
        menu.hidden &&
        globalThis[Symbol.for("HD0.seats.camera")] !== 2 &&
        /^(Key[WASD]|Arrow(Up|Down|Left|Right))$/.test(k);
      if (
        k === "KeyG" ||
        (k === "Escape" && (!menu.hidden || !atlas.hidden)) ||
        (k === "KeyX" && ui.player) ||
        (ui.desk && (k === "KeyN" || k === "KeyM")) ||
        walk
      ) {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (e.repeat) return;
        if (walk) worldKeys.add(k);
        else if (k === "KeyG") btn.click();
        else choose({ KeyN: "nextWorld", KeyM: "magnify", KeyX: "walkOut" }[k] || "hide");
      } else if (["Enter", "KeyH", "KeyE", "KeyB", "KeyC", "KeyR", "KeyV"].includes(k)) toggle();
    },
    { ...opts, capture: true },
  );
  window.addEventListener("keyup", (e) => worldKeys.delete(e.code), opts);
  window.addEventListener("blur", () => worldKeys.clear(), opts);
  document.addEventListener("visibilitychange", () => worldKeys.clear(), opts);
  document.addEventListener(
    "pointerdown",
    (e) => {
      if (
        !btn.contains(e.target) &&
        !root.contains(e.target) &&
        !e.target.closest("[data-d=gameView]")
      )
        toggle();
    },
    opts,
  );
  return () => {
    root.remove();
    btn.remove();
    worldKeys.clear();
    box.classList.remove("atPlace", "tripActive");
    placeDOM = null;
  };
}
function showPlaces(s) {
  const u = placeDOM;
  if (!u) return;
  const f = s.places,
    p = f?.roles[0],
    a = f?.roles[1],
    initialGame = !f && s.mode === "game";
  const spot = (r) => (r?.phase === "idle" ? r.seat || "stand" : r?.phase || "stand");
  const status = (r, j) =>
    r && r.phase !== "idle"
      ? r.phase === "out" || r.phase === "clear"
        ? "起身"
        : "去" + spotsName[r.site]
      : spotsName[r?.seat || (j && initialGame ? "desk" : "stand")];
  u.player = !!(p?.want || p?.seat);
  u.playing = s.daily?.id !== "web" && deskGaming(s, 0) && p.phase === "idle";
  const walkLabel = walks[p?.want] ? "停下" : "起身";
  if (u.rise.firstChild.nodeValue !== walkLabel) u.rise.firstChild.nodeValue = walkLabel;
  u.desk = s.daily?.id !== "web" && !!(s.atlas && f?.roles.some((_, j) => deskGaming(s, j)));
  if (!u.playing || u.box.hidden || !document.querySelector("#panel").hidden) worldKeys.clear();
  if (!u.desk && !u.atlas.hidden) u.toggle();
  u.box.classList.toggle("atPlace", u.player);
  u.box.classList.toggle("tripActive", !!f);
  u.status.classList.toggle(
    "atMonitor",
    u.desk && f.active === -1 && (f.focus === 1 ? a : p)?.seat === "desk",
  );
  u.status.hidden = !f || !!s.daily || !!s.night?.slots.every(Boolean);
  u.tools.hidden = !u.desk;
  u.sofa.hidden = !f?.roles.some((q) => q.seat === "sofa" || q.want === "sofa");
  u.rise.hidden = !u.player;
  u.root.hidden = u.status.hidden && u.menu.hidden && u.atlas.hidden;
  const detail = (r, j) => {
    const actor = s.activities?.actors[j];
    if (s.night?.slots[j]) return nightLabel(s.night.slots[j]);
    if (actor?.book?.phase === "carry") return "带书 · " + status(r, j);
    if (r && r.phase !== "idle") return status(r, j);
    if (s.sofa?.pillow?.guest === j && s.sofa.pillow.k === 1) return "枕膝小憩";
    const t = actor?.task,
      music = actor?.listening && s.vinyl?.phase === "playing";
    if (t === "read")
      return (r?.seat === "desk" ? "书桌前" : status(r, j)) + "读书" + (music ? " · 听歌" : "");
    if (r?.seat === "desk" && !deskGaming(s, j)) return music ? "书桌前听歌" : "书桌";
    if (music) return "听歌";
    if (r?.seat === "sofa" && s.sofa?.pads.some((p) => p.at === "lap" && p.who === j))
      return "抱枕头";
    return { nap: "小憩", window: "看窗外" }[t] || status(r, j);
  };
  u.partner = detail(a, 1);
  const label = "我 · " + detail(p, 0) + (s.house?`　${residentLabel} · `:"　Astra · ") + u.partner;
  let caption = label;
  if (u.desk) {
    const n = s.atlas.tokens[s.atlas.index].toString(2).split("1").length - 1;
    const game = worldNames[s.atlas.index] + "  " + n + "/5";
    caption = !u.atlas.hidden
      ? game + (u.playing ? "  ·  WASD 移动" : "  ·  旁观")
      : label + (u.playing ? "  ·  WASD 逛世界" : "");
    u.status.dataset.world = String(s.atlas.index);
    u.status.dataset.score = String(n);
  }
  if (f?.attend === 2 && u.atlas.hidden) caption = s.house ? `${residentLabel}在你身边 · 本机演练` : "Astra 在听你说　·　Enter 聊天";
  if (f?.blocked > s.now) caption = "过道有点挤，挪一步再试";
  if (u.who.textContent !== caption) u.who.textContent = caption;
  u.status.dataset.state = spot(p) + "+" + spot(a);
  u.status.dataset.attend = f?.attend || 0;
  for (const b of u.nav) {
    const [j, t] = PLACE_ACTIONS[b.dataset.trip];
    const match =
      (!j || j === 2 ? (p?.want || "") === t : true) &&
      (j ? (a?.want ?? (initialGame ? "desk" : "")) === t : true);
    b.disabled = !t && match;
    b.setAttribute("aria-pressed", String(!!t && match));
  }
}

export { placeDOM, installPlaces, showPlaces };
