import { companionLabel } from "./visitor-name.mjs";
import { installReality } from "./real-world-bar.mjs";
import { installClimate } from "./climate-bar.mjs";
import { installLaundry } from "./laundry-bar.mjs";
import { installPlants } from "./plant-bar.mjs";
import { plots } from "./plant-layout.mjs";
import { installMeal } from "./meal-bar.mjs";
import { installTea } from "./tea-bar.mjs";
import { Raycaster, Vector3 } from "three";
import { home, visibleHousehold, readMemo, cleanMemo, zones, memoPoints } from "./home.mjs";
import { requestMemo, objectLabel } from "./objects.mjs";
import { tripCommands } from "./places.mjs";

const shots = {
  floor: "readingLamp",
  entry: "entryLights",
  kitchen: "entryLights",
  counter: "counterLight",
  balcony: "balconyLight",
  bath: "bathLight",
};
const markers = [
  ...memoPoints.map(([x, y, z], i) => ["memo:" + i, x, y, z, 0.071]),
  ["memo", 2.795, 1, -6.18, 0.25],
  ["floor", 2.75, 1.39, -0.55, 0.2],
  ["counter", 3.47, 1.496, -6.5, 0.085],
  ["entry", 5.586, 1.134, -5.38, 0.015],
  ["kitchen", 5.586, 1.1, -5.38, 0.015],
  ["floor", 5.586, 1.066, -5.38, 0.015],
  ["bath", 2.414, 1.15, -5.68, 0.024],
  ["balcony", 6.3, 2.48, -2, 0.065],
];
// Small projected switches need closest-hit ordering. Ignore taps through
// partitions and a hidden, removed sheet; the fridge itself is still usable.
export function pickHome(cam, scene, x, y, width, height, front) {
  if (!cam || !scene?.room || !width || !height) return null;
  // Use the actually hit polygon, not a large screen hotspot through a wall.
  const rayPlant = new Raycaster();
  rayPlant.setFromCamera({ x: (x * 2) / width - 1, y: 1 - (y * 2) / height }, cam);
  rayPlant.near = cam.near;
  rayPlant.far = 5.5;
  // The orbit camera may stand well outside the cutaway. A front hit has
  // already passed depth, visibility and occlusion checks in rain-focus.
  const into = front !== undefined ? front : rayPlant
    .intersectObjects(
      [
        scene.room,
        globalThis[Symbol.for("HD0.plants.mesh")],
        globalThis[Symbol.for("HD0.laundry.mesh")],
        globalThis[Symbol.for("HD0.climate.mesh")],
      ].filter(Boolean),
      true,
    )
    .find((h) => {
      if (h.object.material?.transparent) return false;
      for (let q = h.object; q; q = q.parent) if (!q.visible) return false;
      return true;
    });
  if (into) {
    for (let part = into.object; part; part = part.parent)
      if (part.userData?.climate) return "climate:" + part.userData.climate;
      else if (part.userData?.linen) return "laundry:" + part.userData.linen;
    if (
      into.object.material?.name === "M_Stainless" &&
      Math.abs(into.point.x - 6.78) < 0.019 &&
      Math.abs(into.point.y - 2.075) < 0.019
    )
      return "laundry:line";
    const v = into.point,
      name = into.object.material?.name;
    if (
      v.x >= -0.01 &&
      v.x <= 0.263 &&
      v.y >= 2.218 &&
      v.y <= 2.513 &&
      v.z >= -3.801 &&
      v.z <= -2.999 &&
      ["M_PlasticGrey", "M_PlasticWhite", "M_BlackGlass", "M_LEDGreen"].includes(name)
    )
      return "climate:unit";
    for (const p of plots) {
      const [cx, cy, cz] = p.soil;
      const r = Math.hypot(v.x - cx, v.z - cz);
      if (
        name === (p.wand ? "M_Ceramic" : "M_ConcreteDark") &&
        r < p.radius + 0.021 &&
        v.y >= cy - (p.wand ? 0.098 : 0.4) &&
        v.y <= cy + 0.033
      )
        return "plant:" + p.id;
      if (
        /^M_(Monstera|Pothos|Succulent|Soil|Stem)$/.test(name) &&
        r < (p.wand ? 0.31 : 0.95) &&
        v.y > cy - (p.id === "shelf" ? 0.42 : 0.05)
      )
        return "plant:" + p.id;
    }
    if (name === "M_Galvanized" && Math.hypot(v.x - 6.45, v.z + 0.36) < 0.27 && v.y < 0.14)
      return "plant:balcony";
  }
  const hits = [];
  for (const [id, a, b, c, r] of markers) {
    const p = new Vector3(a, b, c),
      v = p.clone().project(cam);
    const distance = p.distanceTo(cam.position);
    if (v.z < -1 || v.z > 1 || distance > 5.5) continue;
    const diff = Math.hypot((v.x + 1) * width * 0.5 - x, (1 - v.y) * height * 0.5 - y);
    const radius = Math.max(7, (r * height * cam.projectionMatrix.elements[5] * 0.5) / distance);
    if (diff > radius) continue;
    const ray = new Raycaster(
      cam.position,
      p.sub(cam.position).normalize(),
      cam.near,
      distance - r * 0.9,
    );
    if (
      ray
        .intersectObject(scene.room, true)
        .some(
          (hit) =>
            hit.object.visible &&
            !(
              Array.isArray(hit.object.material)
                ? hit.object.material[hit.face.materialIndex]
                : hit.object.material
            )?.transparent,
        )
    )
      continue;
    hits.push({ id, diff: diff / radius });
  }
  return hits.sort((p, q) => p.diff - q.diff)[0]?.id ?? null;
}
const people = ["我", companionLabel];
const colors = ["红磁贴", "蓝磁贴"];
function mark(button, on) {
  const value = String(on);
  if (button.getAttribute("aria-pressed") !== value) button.setAttribute("aria-pressed", value);
}
function write(el, t) {
  if (el.textContent !== t) el.textContent = t;
}
export function installHome(panel, opts, near) {
  const section = document.createElement("section");
  section.id = "houseThings";
  section.innerHTML =
    '<div class="homeMode"><button data-mode="memo">冰箱留言</button><button data-mode="tea">泡茶</button><button data-mode="meal">做饭</button><button data-mode="plant">植物</button><button data-mode="laundry">晾晒与家务</button><button data-mode="climate">空调</button><button data-mode="lights">分区灯光</button><button data-mode="reality">现实世界</button></div>' +
    '<section class="notes"><div class="slips">' +
    colors
      .map(
        (label, i) =>
          '<button data-paper="' +
          i +
          '" aria-label="' +
          label +
          '"><i></i><span></span><small></small></button>',
      )
      .join("") +
    '</div><div class="byline"><span>谁去冰箱</span><button data-hand="0">我</button><button data-hand="1">' + companionLabel + '</button></div>' +
    '<textarea rows="2" maxlength="64" aria-label="冰箱留言内容" placeholder="给回家的人留句话…"></textarea>' +
    '<div class="postActions"><span></span><button data-note="post">贴上去</button><button data-note="done">勾掉</button><button data-note="open">取消勾选</button><button data-note="remove">取下</button><button data-note="cancel">停下</button></div>' +
    '<small class="houseStatus" role="status"></small><small class="houseHint">两张纸分别保存到本机，不发聊天。取下会移除这张留言。</small></section>' +
    '<section class="zones">' +
    Object.entries(zones)
      .map(
        ([key, [name, low, high]]) =>
          '<div><button title="看近些" data-look="' +
          key +
          '">' +
          name +
          "</button>" +
          ["关", low, high]
            .map(
              (n, i) =>
                '<button data-zone="' +
                key +
                '" data-level="' +
                i +
                '" aria-label="' +
                name +
                " · " +
                n +
                '">' +
                n +
                "</button>",
            )
            .join("") +
          "</div>",
      )
      .join("") +
    "<small>点灯名看近景。台面灯和厨房顶灯分开控制。玄关三键从上到下是玄关、厨房、落地灯，卫浴门外另有一键。床头灯仍在「床头」。</small></section>";
  const reality = installReality(section, opts, (name) => {
    if (name && mode === "reality") {
      target = name;
      near(true, undefined, true);
    }
    return target;
  });
  const air = installClimate(section, opts, near);
  const laundry = installLaundry(section, opts, near);
  const plants = installPlants(section, opts, near);
  const meal = installMeal(section, opts, near);
  const tea = installTea(section, opts, near);
  panel.append(section);
  const $ = (q) => section.querySelector(q),
    all = (q) => Array.from(section.querySelectorAll(q));
  const input = $("textarea"),
    info = $(".houseStatus");
  let slot = 0,
    actor = 0,
    mode = "memo",
    current,
    target = "fridge",
    error = "";
  const drafts = new WeakMap();
  let active;
  function update(s) {
    current = s;
    const h = home(s);
    if (!drafts.has(h)) drafts.set(h, ["", ""]);
    const draft = drafts.get(h);
    if (active !== draft) {
      active = draft;
      error = "";
      input.value = draft[slot];
    }
    for (const b of all("[data-mode]")) mark(b, b.dataset.mode === mode);
    const food = $('[data-mode="meal"]');
    const mealTab =
      s.meal?.phase === "done" && s.meal?.cleanup?.phase !== "clean" ? "餐后清理" : "做饭";
    if (food.textContent !== mealTab) food.textContent = mealTab;
    reality(s, mode === "reality");
    air.update(s, mode === "climate");
    laundry.update(s, mode === "laundry");
    plants.update(s, mode === "plant");
    meal(s, mode === "meal");
    tea(s, mode === "tea");
    $(".notes").hidden = mode !== "memo";
    $(".zones").hidden = mode !== "lights";
    const { levels } = visibleHousehold(s).household;
    for (const b of all("[data-zone]")) {
      const { zone, level } = b.dataset;
      mark(b, levels[zone] === Number(level));
    }
    const pending = s.objects?.job?.kind === "memo" ? s.objects.job : null;
    for (const [i, b] of all("[data-paper]").entries()) {
      const m = h.memos[i];
      mark(b, i === slot);
      b.disabled = !!pending;
      b.classList.toggle("checked", !!m?.done);
      write(b.querySelector("span"), m ? m.text : "＋ 留一句话");
      write(
        b.querySelector("small"),
        m ? (m.done ? "✓ " + people[m.checkedBy] + " 已勾选" : people[m.by] + " 贴的") : colors[i],
      );
      if (m) draft[i] = "";
    }
    for (const [i, b] of all("[data-hand]").entries()) {
      mark(b, i === actor);
      b.disabled = !!pending;
    }
    const picked = h.memos[slot];
    input.hidden = !!picked;
    input.disabled = !!pending;
    if (input !== document.activeElement && input.value !== draft[slot]) input.value = draft[slot];
    for (const b of all("[data-note]")) {
      const op = b.dataset.note;
      b.hidden = pending
        ? op !== "cancel" || pending.committed
        : op === "cancel" ||
          (op === "post" && !!picked) ||
          (op === "remove" && !picked) ||
          (op === "done" && (!picked || picked.done)) ||
          (op === "open" && !picked?.done);
      b.disabled = op === "post" && !cleanMemo(input.value);
    }
    write($(".postActions span"), picked ? colors[slot] : Array.from(input.value).length + " / 32");
    write(
      info,
      error ||
        (h.volatile
          ? "本次修改仅在当前页面有效"
          : pending || s.objects?.until > s.now
            ? objectLabel(s)
            : s.rehearsal
              ? "演练副本 · 退出后还原"
              : ""),
    );
  }
  function select(id) {
    if (id === "reality") {
      mode = "reality";
      target = "interior";
    } else if (id === "climate" || id.startsWith("climate:")) {
      mode = "climate";
      air.select(id.split(":")[1]);
    } else if (id === "laundry" || id.startsWith("laundry:")) {
      mode = "laundry";
      laundry.select(id.split(":")[1]);
    } else if (id === "plant" || id.startsWith("plant:")) {
      mode = "plant";
      plants.select(id.split(":")[1]);
    } else if (id === "meal") {
      mode = "meal";
      target = "mealBench";
    } else if (id === "tea") {
      mode = "tea";
      target = "teaBench";
    } else if (id === "memo" || id.startsWith("memo:")) {
      mode = "memo";
      target = "fridge";
      if (id.includes(":")) slot = Number(id.at(-1));
      if (active) input.value = active[slot];
    } else {
      mode = "lights";
      target = shots[id] ?? "readingLamp";
    }
    error = "";
    if (current) update(current);
  }
  input.addEventListener(
    "input",
    () => {
      if (!current) return;
      active[slot] = input.value;
      error = Array.from(input.value).length > 32 ? "每张最多写 32 个字" : "";
      update(current);
    },
    opts,
  );
  section.addEventListener(
    "click",
    (e) => {
      const el = e.target.closest("button");
      if (!el || !current) return;
      const { mode: m, paper, hand, note, look, zone, level } = el.dataset;
      error = "";
      if (m || look) {
        select(m || look);
        near(
          m === "climate"
            ? !current.climate?.job
            : m === "laundry"
              ? !current.laundry?.job
              : m === "plant"
                ? !current.plants?.job
                : m !== "meal" || !current.meal,
          undefined, !!look,
        );
      }
      if (paper != null) {
        select("memo:" + paper);
        near(true);
      }
      if (hand != null) actor = Number(hand);
      if (zone) tripCommands.push("home:light:" + zone + ":" + level);
      if (note === "cancel") tripCommands.push("prop:cancel");
      else if (note) {
        const ok = requestMemo(current, { actor, slot, op: note, text: input.value });
        if (ok) near(false);
        else error = "先腾出手，等走稳后再试。";
      }
      update(current);
    },
    opts,
  );
  return {
    section,
    update,
    select,
    target: () =>
      mode === "climate"
        ? air.target()
        : mode === "laundry"
          ? laundry.target()
          : mode === "plant"
            ? plants.target()
            : mode === "meal" && ["sit", "eat", "done"].includes(current?.meal?.phase)
              ? "sofa"
              : mode === "memo" && current?.household?.memos[slot]
                ? "fridge" + slot
                : target,
  };
}
