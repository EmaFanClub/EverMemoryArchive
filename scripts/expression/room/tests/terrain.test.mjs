import { initial, perform, step, description, placeRequest } from "../scene/entry.mjs";
import {
  deckAt,
  hdHeight,
  hdZone,
  grid,
  clear,
  boxes,
  obstruction,
  distance,
  pickNode,
} from "../scene/floor.mjs";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
const c = JSON.parse(readFileSync(new URL("../client/tuning.json", import.meta.url))),
  g = grid(0),
  ob = g.obstacles,
  pt = (w) => [w.x, w.z],
  z = { x: 0, z: 0 },
  dt = 1 / 60;
const commands = {
  Shower: [
    [0.368, 6.454],
    [0.731, 5.993],
  ],
  Bath: [
    [0.742, 4.944],
    [1.323, 5.129],
  ],
  Balcony: [
    [6.72, 2.91],
    [6.65, 2.22],
  ],
  Bed: [
    [4.992, 3.387],
    [4.348, 3.166],
  ],
  Entry: [
    [4.826, 6.512],
    [4.952, 5.812],
  ],
  Lounge: [
    [0.924, 2.957],
    [1.564, 3.215],
  ],
};
const places = Object.keys(commands),
  xy = (s) => [pt(s.p), pt(s.a)],
  fmt = (s) =>
    xy(s)
      .flat()
      .map((v) => Math.round(v * 1000))
      .join("/");
assert.equal(g.groups.length, 1);
const okCalls = {
  我去淋浴间: "myShower",
  你去浴室: "herBath",
  我们一起去阳台: "togetherBalcony",
  一起到床上: "togetherBed",
  你去客厅: "herLounge",
  你不要去淋浴间: "",
  "我说你去淋浴间了？": "",
  我们回玄关: "togetherEntry",
};
for (const [q, k] of Object.entries(okCalls)) assert.equal(placeRequest(q), k);
console.log("HD0", g.groups[0].length, "connected cells, parsing", Object.keys(okCalls).length);
const stats = { count: 0, steps: 0, lifts: 0, fail: 0 },
  failed = [];
const rows = [
  ["bath", 2.955, 5.14, 1.115, 5.14, true],
  ["threshold", 0.759, 5.1, 0.759, 6.47, true],
  ["sliding", 5.16, 1.124, 6.9, 1.124, true],
  ["back", 3.51, 2, 2.41, 2],
  ["partition", 2.89, 5.84, 1.21, 5.84],
  ["north", 0.86, 5.13, 0.87, 3.42],
  ["pane", 0.34, 5.586, 0.34, 6.34],
  ["side", 0.35, 6.1, 1.295, 6.1],
  ["rail", 6.55, 2.34, 7.36, 2.34],
  ["window", 5.09, 3.16, 6.15, 3.16],
  ["bedwall", 4.657, 3.68, 4.657, 5.1],
  ["desk", 3.74, 1.21, 3.74, 0.4],
  ["tea", 0.95, 1.86, 1.49, 1.86],
  ["closet", 0.987, 3.15, 0.987, 4],
  ["tv", 0.87, 2, 0.17, 2],
  ["kitchen", 3.57, 5.66, 3.57, 6.4],
  ["bed", 3.46, 3.17, 4.72, 3.17, true],
  ["sofa", 1.939, 2.51, 2.37, 2.51, true],
];
for (const [name, x, y, X, Y, expect = false] of rows)
  assert.equal(clear([x, y], [X, Y], ob), expect, name);
console.log("sweeps", rows.length);
const run = (s, cmd, tag, goal, ticks = 2900) => {
  stats.count++;
  perform(s, cmd);
  let open = false;
  for (let i = 0; i < ticks; i++) {
    const from = xy(s),
      prev = [!!s.p.lift, !!s.a.lift],
      ph = s.places?.roles.map((r) => r.phase);
    step(s, z, c, dt);
    stats.steps++;
    for (const [j, w] of [s.p, s.a].entries()) {
      const r = s.places?.roles[j];
      const free =
        !r?.seat &&
        !r?.down &&
        !["in", "out"].includes(ph?.[j]) &&
        (j === 0 || !["rise", "sit", "notice", "wait", "game"].includes(s.mode));
      if (w.lift && !prev[j]) stats.lifts++;
      if (free && !obstruction(from[j], ob) && !clear(from[j], pt(w), ob))
        throw Error(tag + " crossed wall " + from[j] + " > " + pt(w));
      if (free && distance(from[j], pt(w)) > 0.036)
        throw Error(tag + " jump " + distance(from[j], pt(w)));
    }
    if (s.places || s.mode !== "game") open = true;
    if (open && i > 5 && !s.p.lift && !s.a.lift && goal(s)) return;
  }
  stats.fail++;
  failed.push([tag, fmt(s), description(s), s.places?.roles.map((x) => [x.want, x.phase])]);
};
const idle = (s) =>
  !s.placeQueue?.length &&
  (!s.places || (s.places.active < 0 && s.places.roles.every((r) => r.seat === r.want)));
function trip(s, to, tag, j = 2) {
  const at = commands[to];
  run(
    s,
    ["my", "her", "together"][j] + to,
    tag,
    (t) => idle(t) && xy(t).every((v, k) => (j !== 2 && j !== k) || distance(v, at[k]) < 0.019),
  );
}
for (const to of places) {
  for (let j = 0; j < 3; j++) {
    const s = initial();
    trip(s, to, "start " + j + " " + to, j);
    if (!j) {
      const p = pt(s.p);
      run(
        s,
        "come",
        "E " + to,
        (t) =>
          t.mode === "talk" &&
          !t.places &&
          hdZone(p) === hdZone(pt(t.a)) &&
          deckAt(...p) === deckAt(t.a.x, t.a.z) &&
          distance(p, pt(t.a)) < 0.94,
      );
      assert(distance(p, pt(s.p)) < 0.00001);
      run(s, "home", "home " + to, (t) => t.mode === "game");
    }
  }
  for (const target of places)
    if (to !== target) {
      const s = initial();
      s.mode = "talk";
      [s.p, s.a].forEach((w, j) => {
        [w.x, w.z] = commands[to][j];
      });
      trip(s, target, to + " -> " + target);
    }
}
for (const from of ["togetherSofa", "togetherDesk"]) {
  const s = initial();
  run(s, from, from + " arrive", (t) => idle(t) && t.places?.roles.every((r) => r.seat));
  trip(s, "Shower", from + " -> shower");
  run(s, from, "shower -> " + from, (t) => idle(t) && t.places?.roles.every((r) => r.seat));
}
console.log(JSON.stringify(stats), JSON.stringify(failed.slice(0, 9)));
assert.equal(stats.fail, 0);
