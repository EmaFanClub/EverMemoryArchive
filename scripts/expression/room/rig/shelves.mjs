import * as T from "three";
import { createCandle } from "./candle.mjs";
import { V, Q, arm, around, blend, yaw, pitch, ease, slerp } from "./math.mjs";
import { books, mountParts } from "./shelf-parts.mjs";
import { locationOf, stack, onStand } from "../scene/book-layout.mjs";

const half = Math.PI / 2;
// From the east approach, the lower edge of a horizontal volume faces +X.
const flat = pitch(-half),
  tableFlat = yaw(half).multiply(flat),
  along = yaw(-half).multiply(flat);
const plinth = 0.456;
const smooth = (t) => ease(0, 1, t);
function block(parent, x, y, z, w, h, d, color) {
  const b = new T.Mesh(new T.BoxGeometry(w, h, d), new T.MeshLambertMaterial({ color }));
  parent.add(b);
  b.position.set(x, y, z);
  return b;
}
function label(g, w, h, x, y, z, vertical, ink) {
  if (typeof document === "undefined") return () => {};
  const c = document.createElement("canvas");
  c.width = vertical ? 92 : 384;
  c.height = vertical ? 640 : 152;
  const map = new T.CanvasTexture(c);
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 4;
  const plane = new T.Mesh(new T.PlaneGeometry(w, h), new T.MeshBasicMaterial({ map }));
  g.add(plane);
  plane.position.set(x, y, z);
  if (vertical) plane.rotation.y = half;
  let prev;
  return (text) => {
    if (prev === text) return;
    prev = text;
    const ctx = c.getContext("2d");
    ctx.fillStyle = ink;
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.strokeStyle = "#162438a8";
    ctx.lineWidth = 3;
    ctx.strokeRect(6, 6, c.width - 12, c.height - 12);
    ctx.fillStyle = "#152435";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    if (vertical) {
      ctx.font = "bold 57px SimSun, serif";
      [...text].forEach((s, i) => ctx.fillText(s, 46, 320 + (i - (text.length - 1) / 2) * 75));
    } else {
      ctx.font = "bold 51px SimSun, serif";
      ctx.fillText(text, 192, 76, 337);
    }
    map.needsUpdate = true;
  };
}
// The fabric bin was a closed, bevelled box. Keep the outer cloth, stitching
// and pull intact; only the two top faces become the sliding cover. Use an
// inner tray so the selected volume is visible, not buried in a solid mesh.
function makeBin(part) {
  const shell = part.getObjectByName("LinenGrey");
  if (!shell) return () => {};
  const geo = shell.geometry,
    closed = geo.index,
    opened = [];
  for (let j = 0; j < closed.count; j += 3) {
    const tri = [0, 1, 2].map((k) => closed.getX(j + k));
    if (!tri.every((i) => geo.attributes.position.getY(i) > 0.23997)) opened.push(...tri);
  }
  geo.setIndex(opened);
  const open = geo.index;
  const lining = 0x454c64;
  block(part, 0, 0.021, 0, 0.251, 0.01, 0.331, lining);
  for (const side of [-1, 1]) {
    block(part, side * 0.124, 0.066, 0, 0.007, 0.087, 0.333, lining);
    block(part, 0, 0.066, side * 0.163, 0.247, 0.087, 0.007, lining);
  }
  return () => {
    geo.index = part.position.x > 0.23 ? open : closed;
  };
}

function atRest(l, id) {
  const [x, y, z, w, h, d, orient] = books[id];
  const loc = locationOf(l, id);
  let k = 1,
    q = Q(),
    at = V(x, y, z);
  if (loc === "shelf") {
    if (orient) {
      q = flat;
      if (id !== 6)
        at.y =
          0.4 +
          stack(l, id)
            .filter((i) => i > id)
            .reduce((v, i) => v + books[i][5], 0) +
          d / 2;
    }
  } else if (loc === "bin") {
    q = flat;
    at = V(l.drawer ? 0.427 : 0.16, 0.156 + d / 2, -3.59);
  } else if (loc === "sofa") {
    k = Math.min(1,0.156/w,0.197/h);
    q = flat;
    at = V(2.38,0.428 + (k*d)/2,-2.104);
  } else if (loc === "night") {
    k = Math.min(1, 0.152 / w, 0.208 / h);
    q = flat;
    at = V(3.607, 0.458 + (k * d) / 2, -4.214);
  } else {
    const a = stack(l, id);
    const rise = a.slice(0, a.indexOf(id)).reduce((v, j) => v + books[j][5], 0);
    const home = id >= 8 && loc === "table";
    q = loc === "table" ? tableFlat : along;
    at =
      loc === "table"
        ? V(home ? x : 1.402, 0.374 + rise + d / 2, home ? z : -2.211)
        : V(0.475, plinth + rise + d / 2, -3.244);
  }
  return { q, at, k };
}

// Predict the exact same shelf transform that will be used after contact.
// Previewing the final stack must not release the borrower's real loan.
export function landing(l, id, dest) {
  const bins = Object.fromEntries(Object.entries(l.bins).map(([k,ids])=>[k,ids.filter(i=>i!==id)]));
  if (dest !== "shelf") bins[dest] = [...bins[dest].filter((i) => i !== id), id];
  return atRest({ bins, loans: l.loans?.filter((i) => i !== id) }, id);
}
function poseBook(part, p) {
  part.position.copy(p.at);
  part.quaternion.copy(p.q);
  part.scale.setScalar(p.k);
}
function gripBook(g, p, w, progress, r) {
  const q = yaw(w.yaw),
    body = around(g.hip, q, 0, 0.115, 0.157);
  const k = ease(0.25, 0.88, progress);
  const lift = ease(0.53, 1, progress);
  const end = r?.phase === "settle" ? ease(0.36, 1.13, r.time) : 0;
  const front = p.at.clone();
  front.y += 0.028 * Math.sin(k * Math.PI);
  const at = front.lerp(body, k);
  const size = Math.min(1, 0.14 / p.width, 0.189 / p.height);
  const face = q.clone().multiply(pitch(-0.34));
  p.q = slerp(p.q, face, lift);
  p.k += (size - p.k) * lift;
  const target = V(1.614, 0.436, -1.946);
  p.at = at.lerp(target, end);
  if (end) p.q = slerp(p.q, yaw(half).multiply(pitch(-1.08)), end);
  const contact = ease(0, 0.29, progress);
  g.head = slerp(g.head, q.clone().multiply(pitch(0.24)), contact * (1 - k) * 0.9);
  for (const [i, side] of [
    [0, 1],
    [1, -1],
  ]) {
    const grab = around(p.at, p.q, side * ((p.width * p.k) / 2 - 0.012), -0.027, -0.009);
    const edge = around(g.hip, q, side * 0.06, 0.106, 0.226);
    edge.lerp(grab, lift);
    const reach = arm(
      q,
      side,
      edge,
      -side * 0.33,
      0.12,
      0.87,
      V(0.75 * side, -0.85, -0.53),
      V(side, 0.4, -0.2),
      0.56,
    );
    g.arms[i] = blend(g.arms[i], reach, contact * (1 - ease(0.04, 0.94, end)));
  }
}
export function buildShelves(stage, room, spines, jar) {
  if (!room) return null;
  const root = new T.Group();
  root.name = "HD0.shelves";
  stage.add(root);
  const parts = mountParts(root, room),
    ribbons = [];
  books.forEach((item, id) => {
    const [, , , w, h, d] = item;
    const g = parts[id],
      { title, color } = spines?.[id] ?? { title: "", color: "#ddceb1" };
    label(g, d * 0.82, h * 0.71, w / 2 + 0.0017, 0, 0, true, color)(title);
    label(g, w * 0.81, h * 0.2, 0, h * 0.115, d / 2 + 0.00055, false, color)(title);
    ribbons.push(block(g, -w * 0.29, -h / 2 - 0.006, 0, 0.011, 0.022, 0.002, 0xbc5744));
  });
  const light = createCandle(parts[14], jar);
  const cover = makeBin(parts[13]);
  const tag = label(parts[13], 0.119, 0.037, 0.133, 0.002, 0, false, "#eedebc");
  // The label faces out, not up.
  if (typeof document !== "undefined") parts[13].children.at(-1).rotation.y = half;
  const tray = new T.Group();
  root.add(tray);
  tray.name = "shelf.lift";
  block(tray, 0, -0.007, 0, 0.303, 0.014, 0.24, 0x945936);
  block(tray, 0.149, -0.004, 0, 0.004, 0.021, 0.238, 0xcc975f);
  for (const side of [-1, 1]) block(tray, 0, -0.01, side * 0.119, 0.3, 0.031, 0.005, 0xbf955c);
  const movement = new Map();
  let wasReady = false,
    lastChange = -1,
    prior = "";
  function update(s, g) {
    const l = s.library;
    if (!l) return;
    const j = l.job,
      r = s.reading;
    // Guide the orbit from the side of the case; never look through its back.
    globalThis[Symbol.for("HD0.shelf.trip")] =
      j || (r?.carried && r.phase === "walk") ? { x: s.p.x, z: s.p.z } : null;
    const selected = l.selected,
      changed = l.change !== lastChange;
    const transferring = s.activities?.actors[1]?.displayTransfer?.book.id;
    const holding = j?.phase === "take" || j?.phase === "carry" || r?.carried;
    const show = onStand(r);
    const prev = prior;
    prior = show ? "read" : holding ? "hold" : "";
    tag(l.label);
    let high = 0;
    for (const [id, part] of parts.entries()) {
      const prop = id >= books.length;
      if (!prop && (!l.spines?.[id] || l.loans?.includes(id) || id === transferring)) {
        part.visible = false;
        movement.delete(id);
        continue;
      }
      const active = !prop && (r?.volume ?? selected) === id;
      const isCarried = active && holding && (!r || ["walk", "settle"].includes(r.phase));
      const p = prop ? { at: V(), q: Q(), k: 1 } : atRest(l, id);
      if (id === 11) {
        const y = [3, 4, 5].reduce(
          (n, i) => n + (l.spines?.[i] && locationOf(l, i) === "shelf" ? books[i][5] : 0),
          0,
        );
        p.at = l.vase ? V(1.267, 0.4515, -1.698) : V(0.17, 0.4775 + y, -3.635);
      } else if (id === 12) {
        p.at = l.frame ? V(0.237, 0.88928, -3.11) : V(0.02858, 0.88928, -3.11);
        if (l.frame) p.q = pitch(0).multiply(new T.Quaternion().setFromAxisAngle(V(0, 0, 1), -0.2));
      } else if (id === 13) p.at = V(l.drawer ? 0.427 : 0.16, 0.13, -3.59);
      else if (id === 14) p.at = l.candle ? V(1.287, 0.414, -1.948) : V(0.12, 1.24, -3.74);
      if (!prop) ribbons[id].visible = l.marks[id].pin !== null;
      const bin = !prop && locationOf(l, id) === "bin";
      const materializing = !part.visible && !(active && show);
      part.visible = !(active && show);
      if (active && show) {
        movement.delete(id);
        part.position.set(1.614, 0.436, -1.946);
        part.quaternion.copy(yaw(half).multiply(pitch(-1.08)));
        part.scale.setScalar(0.78);
        continue;
      }
      // Physical transfer has its own hand trajectory. Use the same spine and
      // landing socket before and after the durable placement acknowledgment.
      const trip=s.itemTrip?.book===id?s.itemTrip:null;
      if(trip){
        movement.delete(id);
        const c=trip.claim,t=s.now-c.since;
        if(["place","commit","settle"].includes(c.phase)&&!l.bins[c.destination]?.includes(id))
          Object.assign(p,landing(l,id,c.destination));
        if(["grasp","carry","place"].includes(c.phase)){
          p.width=books[id][3];p.height=books[id][4];
          const reach=c.phase==="grasp"?t/1.36:c.phase==="place"?1-t/1.36:1;
          gripBook(g,p,s.p,Math.min(1,Math.max(0,reach)),null);
        }
      } else if (isCarried) {
        movement.delete(id);
        p.width = books[id][3];
        p.height = books[id][4];
        gripBook(g, p, s.p, j?.phase === "take" ? j.t / 1.36 : 1, r);
      } else if (
        wasReady && (prop || !s.house || s.house.local) &&
        !materializing &&
        (changed || (active && prev !== prior)) &&
        part.position.distanceTo(p.at) > 0.007
      ) {
        const from = part.position.clone(),
          tall = from.y > 1.15 || p.at.y > 1.15;
        movement.set(id, {
          from,
          q: part.quaternion.clone(),
          k: part.scale.x,
          t: s.now,
          span: tall ? 1.43 : id === 13 || (bin && Math.abs(from.y - p.at.y) < 0.001) ? 0.48 : 0.77,
          tall,
        });
      }
      const move = movement.get(id);
      if (move) {
        const t = (s.now - move.t) / move.span;
        if (t >= 1) movement.delete(id);
        else {
          const a = smooth(t);
          const sliding = bin && Math.abs(move.from.y - p.at.y) < 0.001;
          const leave =
            !sliding && move.from.x <= 0.25 && move.from.z < -3 && (id <= 11 || id === 14);
          const back = !sliding && p.at.x <= 0.25 && p.at.z < -3 && (id <= 11 || id === 14);
          const out = ease(0, 0.33, t),
            land = ease(0.67, 1, t);
          const m = ease(leave ? 0.32 : 0, back ? 0.68 : 1, t);
          const start = move.from.clone(),
            dest = p.at.clone();
          if (leave) start.x += (0.493 - start.x) * out;
          if (back) dest.x += (0.493 - dest.x) * (1 - land);
          p.at = start.lerp(dest, m);
          if (id < 12 && !move.tall && !sliding)
            p.at.y += (bin || move.from.y < 0.2 ? 0.22 : 0.076) * Math.sin(Math.PI * m);
          p.q = move.q.clone().slerp(p.q, m);
          p.k = move.k + (p.k - move.k) * a;
          if (move.tall && !prop) high = Math.max(high, p.at.y - books[id][5] / 2);
        }
      }
      poseBook(part, p);
    }
    cover();
    light(l.candle && l.lit && !movement.has(14), s.now);
    tray.visible = !!l.bins.tray.length || high > 0;
    tray.position.set(0.475, l.bins.tray.length > 1 ? plinth : Math.max(high, plinth), -3.244);
    wasReady = true;
    lastChange = l.change;
  }
  return { root, parts, update };
}
