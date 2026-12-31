import { residentLabel } from "../scene/label.mjs";
import { Raycaster } from "three";
import { editions, volume } from "./editions.mjs";
import { shelfSnapshot, placeName, locationOf } from "./library.mjs";
import { tripCommands } from "./places.mjs";
import { recordStack } from "./record-surface.mjs";
import { visiting } from "./visit-actions.mjs";
import { topBook } from "./loan.mjs";

const placements=["sofa","night","table","lower","home"];

// The live gateway can move a real volume, not a rehearsal drawer or
// a stack in one click. Personal reading always takes the top table book.
export function shelfControls(s,view){
  if(!visiting(s))return view.actions;
  return view.actions.filter(cmd=>{
    if(["bin","label","vase","unstack","returnPin","pin","close"].includes(cmd))return false;
    if(placements.includes(cmd))return globalThis[Symbol.for("HD0.shared.books")]?.writable(s);
    if(cmd==="read")return topBook(s.library)===view.id;
    return true;
  });
}

export function pickShelf(cam, scene, x, y, w, h, front) {
  if (!cam || !scene?.library || !scene.room || !w || !h) return null;
  const ray = new Raycaster();
  ray.setFromCamera({ x: (2 * x) / w - 1, y: 1 - (2 * y) / h }, cam);
  ray.near = cam.near;
  ray.far = 6;
  const roots = [scene.room, scene.library, scene.deck, scene.sofa].filter(Boolean);
  const hit = front !== undefined ? front : ray.intersectObjects(roots, true).find(({ object }) => {
    for (let p = object; p; p = p.parent) if (!p.visible) return false;
    return object.isMesh && !object.material?.transparent;
  });
  if (!hit) return null;
  for (let o = hit.object; o; o = o.parent) {
    if (o.userData.album !== undefined) return null;
    if (o.userData.sofa !== undefined) return { sofa: o.userData.sofa };
    if (o.userData.shelf !== undefined) return o.userData.shelf;
  }
  if (recordStack(hit)) return null;
  const p = hit.point;
  if (
    p.x >= 2.155 &&
    p.x < 3.06 &&
    p.y > 0.11 &&
    p.y < 0.813 &&
    p.z >= -2.97 &&
    p.z <= -1.03 &&
    hit.object.material?.name === "M_Fabric"
  )
    return { sofa: p.z < -2 ? 1 : 0 };
  if (p.x < 0.333 && p.x >= 0 && p.z >= -3.8 && p.z <= -3 && p.y >= 0.01 && p.y <= 1.92)
    return p.y > 1.17 ? "still" : "case";
  return null;
}

const send = (cmd) => tripCommands.push("folio:" + cmd);
export function installShelf(panel, opts, { close, focus, vinyl }) {
  const section = document.createElement("section");
  section.id = "roomLibrary";
  section.setAttribute("aria-label", "书架与茶几");
  section.innerHTML =
    '<div class="shelfSpines"></div>' +
    '<div class="shelfEntry"><div><strong></strong><p></p></div><span></span></div>' +
    '<div class="shelfCommands"></div><p class="shelfNote" role="status"></p>' +
    '<details class="shelfTools"><summary>架上的小物</summary>' +
    '<div class="shelfProps"><button data-lib="frame"></button><button data-lib="vase"></button><button data-lib="drawer"></button><button data-lib="album">海边夜行 · 去唱机</button><button data-lib="candle"></button><button data-lib="light"></button></div>' +
    '<form><input maxlength="12" aria-label="收纳盒标签"><button>改标签</button></form>' +
    '<div class="detailsShots"><button data-lib="box">看木匣</button><button data-lib="jar">看玻璃烛杯</button><button data-lib="case">看全架</button></div></details>';
  panel.append(section);
  const $ = (q) => section.querySelector(q);
  const row = $(".shelfSpines"),
    actions = $(".shelfCommands"),
    details = $("details"),
    name = $("input");
  const tabs = editions.map(({ id, title, color }) => {
    const b = document.createElement("button");
    b.setAttribute("aria-label", title);
    b.dataset.lib = "select:" + id;
    b.style.setProperty("--cover", color);
    b.style.setProperty("--size", [0, 8, 3, 13, 5, 10, 0, 11, 3, 8, 0][id] + "px");
    const span = document.createElement("span");
    span.textContent = title;
    b.append(span);
    row.append(b);
    return b;
  });
  const labels = {
    read: "取书去共读",
    home: "放回原位",
    night: "留在床头",
    sofa: "放在沙发",
    table: "放到茶几",
    lower: "用取书托降下来",
    unstack: "挪开上面的书",
    bin: "放入盒中",
    close: "合上书",
    pin: "夹书签",
    returnPin: "从书签读",
    cancel: "取消取书",
  };
  let prev = "",
    current,
    target = "case";
  const look = (to, explicit = false) => {
    target = to;
    focus(to, explicit);
  };
  const select = (id) => {
    if (Number.isInteger(id) && id < editions.length) {
      send("select:" + id);
      target = "case";
    } else {
      if (id !== "case") details.open = true;
      if (id === 14) look(current?.library?.candle ? "lit" : "jar");
      else if (id === 12) look("frame");
      else if (id === 13) look("drawer");
      else if (id === 11) look("pile");
      else look(id === "still" ? "box" : "case");
    }
  };
  function onClick(cmd) {
    if (!cmd) return;
    if(visiting(current) && ["bin","label","vase","unstack","read","returnPin","pin","close"].includes(cmd)
        && !shelfControls(current,shelfSnapshot(current)).includes(cmd))return;
    if(current?.house && placements.includes(cmd)){
      const place=globalThis[Symbol.for("HD0.shared.books")];
      const i=current.library.selected;
      const target={home:"shelf",lower:"tray"}[cmd]??cmd;
      place?.(i,locationOf(current.library,i),target);
      look({sofa:"sofaBooks",night:"bedBooks",table:"tableBooks"}[target]??"case");
      return;
    }
    if (cmd.startsWith("select:")) {
      const i = Number(cmd.split(":")[1]);
      select(i);
      const pos = current && locationOf(current.library, i);
      look({ sofa: "sofaBooks", night: "bedBooks", table: "tableBooks", tray: "case", bin: "drawer" }[pos] || "case");
    } else if (["read", "returnPin"].includes(cmd)) {
      send(cmd);
      close();
    } else if (cmd === "album") {
      vinyl();
      return;
    } else if (["jar", "box", "case"].includes(cmd))
      look(cmd === "jar" && current?.library?.candle ? "lit" : cmd, true);
    else {
      send(cmd);
      if (cmd === "candle") look(current?.library?.candle ? "jar" : "lit");
      if (cmd === "light") look("lit");
      if (cmd === "frame") look("frame");
      if (cmd === "drawer") look("drawer");
      if (cmd === "vase") look(current?.library?.vase ? "pile" : "tableBooks");
      if (cmd === "night") look("bedBooks");
      if (cmd === "table") look("tableBooks");
      if (["home", "lower", "unstack"].includes(cmd)) look("case");
      if (cmd === "bin") look("drawer");
    }
  }
  section.addEventListener(
    "click",
    (e) => onClick(e.target.closest("[data-lib]")?.dataset.lib),
    opts,
  );
  $("form").addEventListener(
    "submit",
    (e) => {
      e.preventDefault();
      if(!visiting(current))send("label:" + name.value);
      name.blur();
    },
    opts,
  );
  function update(s) {
    current = s;
    const view = shelfSnapshot(s),
      l = s.library,
      { id, reason } = view,
      live = visiting(s),
      cmds = shelfControls(s,view);
    const sign = JSON.stringify([
      view,live,cmds,
      l.change,
      l.loans?.map((i) => (i === null ? null : placeName(l, i, s))),
      l.drawer,
      l.lit,
      l.candle,
      l.label,
      l.bins,
      l.marks,
      l.volatile,
      s.vinyl?.where,
      s.vinyl?.selected,
      !!s.vinyl?.move,
    ]);
    if (sign === prev) return;
    prev = sign;
    const active = cmds.includes("select");
    $("form").hidden = live;
    labels.read = live ? "拿起这本书" : "取书去共读";
    tabs.forEach((t, i) => {
      t.disabled = !active;
      t.setAttribute("aria-pressed", String(i === id));
      t.title = volume(i).title + " · " + placeName(l, i, s);
      t.classList.toggle("marked", l.marks[i].pin !== null);
    });
    $(".shelfEntry").hidden = id===null;
    $(".shelfEntry strong").textContent = view.title ?? "";
    $(".shelfEntry p").textContent = volume(id)?.blurb ?? "";
    $(".shelfEntry span").textContent = id===null ? "" :
      (s.reading && !s.reading.quit ? "共读中" : l.job?.phase === "carry" ? "手中" : view.place) +
      " · " +
      (2 * view.page + 1) +
      " / " +
      view.total +
      " 页";
    labels.read = view.page ? "从第 " + (2 * view.page + 1) + " 页共读" : "取书去共读";
    labels.pin = view.pin === s.reading?.page ? "取下书签" : "夹书签";
    labels.unstack = "先挪开上面 " + view.shift + " 本";
    const commands = [
      "read",
      "returnPin",
      "cancel",
      "close",
      "pin",
      "lower",
      "unstack",
      "night",
      "sofa",
      "table",
      "home",
      "bin",
    ].filter((c) => cmds.includes(c));
    if (active && view.location === "bin" && !l.drawer) commands.push("drawer");
    if (!live && active && view.location === "shelf" && id >= 3 && id <= 5 && !l.vase) commands.push("vase");

    labels.vase = "先把花瓶移到茶几";
    labels.drawer = "拉开收纳盒";
    actions.replaceChildren(
      ...commands.map((cmd) => {
        const b = document.createElement("button");
        b.dataset.lib = cmd;
        const publishes=s.house&&placements.includes(cmd);
        b.textContent = labels[cmd]+(publishes?" · 共享":"");
        if(publishes)b.title=`更改同住房间里的实际书位，不会叫醒${residentLabel}`;
        return b;
      }),
    );
    const hint =
      live && view.actions.includes("read") && !cmds.includes("read") && cmds.includes("table")
        ? "先把这本书放到茶几，再拿起来读。"
        : reason ||
      (view.pin != null
        ? "书签 · 第 " + (2 * view.pin + 1) + " 页"
        : "选一本书，或直接点房间里的书脊");
    $(".shelfNote").textContent = (s.house?"只有标为「共享」的放书操作会改变线上书位。":"") + hint + (l.volatile ? " · 此次未保存" : "");
    for (const [cmd, label] of Object.entries({
      candle: l.candle ? (l.lit ? "熄灭后可放回" : "烛杯放回书架") : "烛杯移到茶几",
      light: l.lit ? "吹灭蜡烛" : "点亮桌上蜡烛",
      vase: l.vase ? "花瓶放回书上" : "花瓶移去茶几",
      frame: l.frame ? "相框放回去" : "把相框摆正",
      drawer: (l.drawer ? "推回" : "拉开") + " · " + l.label + " (" + l.bins.bin.length + ")",
    })) {
      const b = $('.shelfProps [data-lib="' + cmd + '"]');
      b.textContent = label;
      b.hidden = live && cmd === "vase";
      b.disabled = !cmds.includes(cmd);
    }
    if (document.activeElement !== name) name.value = l.label;
    name.disabled = live || !active;
    $("form button").disabled = live || !active;
    const occupied = s.vinyl?.where !== "shelf" && s.vinyl?.selected !== 1;
    $(".shelfProps [data-lib=album]").disabled = occupied || !!s.vinyl?.move;
  }
  return { section, select, update, target: () => target, look };
}
