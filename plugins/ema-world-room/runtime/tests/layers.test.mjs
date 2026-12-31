import {
  step,
  perform,
  initial,
  holdTouch,
  interact,
  switchInteractionMode as edit,
  stopInteraction as end,
  interactionRequest,
} from "../scene/entry.mjs";
import fs from "node:fs";
import assert from "node:assert/strict";
const c = JSON.parse(fs.readFileSync(new URL("../client/tuning.json", import.meta.url)));
const cmds = ["hug", "kissMe", "patHer"];
const tick = (s, n = 1, x = 0) => {
  while (n-- > 0) step(s, { x, z: 0 }, c, 1 / 60);
};
const lane = (s, i) => (i === 0 ? s.hugIntent : s.touches?.[i === 1 ? "kiss" : "pat"]);
const base = initial();
perform(base, "come");
tick(base, 1710);
const idle = (s) =>
  !s.hug &&
  !s.nearPair &&
  !s.pat &&
  !s.hugIntent &&
  !s.wantHug &&
  !s.touches?.pat &&
  !s.touches?.kiss;
const all = (s) =>
  s.hug?.phase === "hold" &&
  s.touches?.kiss?.phase === "stroke" &&
  s.touches?.pat?.phase === "stroke";
const wait = (s) => {
  for (let i = 0; i < 2700 && !all(s); i++) tick(s);
  assert(
    all(s),
    "did not join: " + [s.mode, s.hug?.phase, s.touches?.kiss?.phase, s.touches?.pat?.phase],
  );
};
const modes = ["stay", "still"],
  perms = [
    [0, 1, 2],
    [0, 2, 1],
    [1, 0, 2],
    [1, 2, 0],
    [2, 0, 1],
    [2, 1, 0],
  ];
let total = 0;
for (const order of perms)
  for (const pause of [0, 275])
    for (let mask = 0; mask < 8; mask++) {
      const s = structuredClone(base);
      for (const i of order) {
        interact(s, cmds[i], modes[(mask >> i) & 1]);
        tick(s, pause);
      }
      wait(s);
      tick(s, 210);
      assert(all(s));
      const refs = cmds.map((_, i) => lane(s, i));
      for (const i of order) {
        const before = refs.map((h) => h.mode);
        const to = before[i] === "still" ? "stay" : "still";
        assert(edit(s, to, cmds[i]));
        tick(s, 99);
        for (let j = 0; j < 3; j++) {
          assert.strictEqual(lane(s, j), refs[j]);
          assert.equal(lane(s, j).mode, j === i ? to : before[j]);
        }
        assert(all(s));
        assert.equal(s.touches.pat.giver, 0);
        assert.equal(s.touches.kiss.giver, 1);
      }
      for (const i of order) {
        assert(end(s, cmds[i]));
        assert(!edit(s, "stay", cmds[i]));
        tick(s, 100);
        refs[i] = null;
        for (let j = 0; j < 3; j++)
          if (refs[j]) {
            assert.strictEqual(lane(s, j), refs[j]);
            assert.equal(j === 0 ? s.hug.phase : refs[j].phase, j === 0 ? "hold" : "stroke");
          }
      }
      tick(s, 330);
      assert(idle(s));
      total++;
    }
for (const order of perms) {
  const s = structuredClone(base);
  for (const i of order) holdTouch(s, cmds[i], true);
  wait(s);
  for (const i of order) {
    holdTouch(s, cmds[i], false);
    tick(s, 82);
    assert(!lane(s, i));
  }
  tick(s, 460);
  assert(idle(s));
}
for (const name of ["togetherSofa", "togetherDesk", "read", "mySofa", "come"]) {
  for (const first of ["kissMe", "patHer"]) {
    const s = initial();
    perform(s, name);
    tick(s, 1920);
    const second = first === "kissMe" ? "patHer" : "kissMe";
    interact(s, first, "still");
    interact(s, second, "stay");
    tick(s, 1450);
    assert(s.touches.pat && s.touches.kiss, name + " " + first);
    interact(s, "hug", "stay");
    wait(s);
    assert(all(s));
    interact(s, "stop");
    tick(s, 530);
    assert(idle(s));
  }
}
for (const cmd of ["kissMe", "patHer", "hug"]) {
  const s = structuredClone(base);
  for (const k of cmds) interact(s, k, k === cmd ? "once" : "stay");
  wait(s);
  tick(s, 555);
  assert(!lane(s, cmds.indexOf(cmd)));
  for (let i = 0; i < 3; i++) if (cmds[i] !== cmd) assert.equal(lane(s, i).mode, "stay");
  interact(s, "stop");
  tick(s, 480);
  assert(idle(s));
}
for (const [text, idx] of [
  ["别抱了", 0],
  ["别亲了", 1],
  ["别摸了", 2],
]) {
  const s = structuredClone(base);
  for (const k of cmds) interact(s, k, "stay");
  wait(s);
  const req = interactionRequest(text);
  interact(s, req.cmd);
  tick(s, 136);
  assert(!lane(s, idx));
  for (let i = 0; i < 3; i++) if (i !== idx) assert.equal(lane(s, i).mode, "stay");
  tick(s, 140, 1);
  tick(s, 360);
  assert(idle(s));
}
const b = structuredClone(base);
for (const k of cmds) interact(b, k, "stay");
wait(b);
const palm = b.touches.pat,
  hug = b.hug;
interact(b, "kissHer", "still");
tick(b, 212);
assert.strictEqual(b.touches.pat, palm);
assert.strictEqual(b.hug, hug);
assert.equal(b.touches.kiss.giver, 0);
assert(!edit(b, "stay", "kissMe"));
console.log(
  total +
    " triple start/mode/stop cases, 6 physical key orders, 10 room transitions, one-shots, movement, selective chat stops and stale directions OK",
);
