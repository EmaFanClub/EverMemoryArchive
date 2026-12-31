import { test } from "node:test";
import { Group, Vector3, Quaternion, BufferGeometry, Float32BufferAttribute } from "three";
import { gripProfile, gripTarget } from "../rig/grip.ts";
import { createBook } from "../rig/book.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { editions } from "../scene/editions.mjs";
import {
  initial,
  perform,
  step,
  lifecycleSnapshot,
  expandRain,
  chooseRain,
  liveStage,
  residentPose,
  mergeHome,
} from "../scene/entry.mjs";
import { rainOptions, fingerprint } from "../scene/rain-policy.ts";
import { place, library } from "../scene/library.mjs";
import { topBook } from "../scene/loan.mjs";
import { handoff } from "../scene/book-contact.mjs";

// Purely synthetic bind pose. Float sums a hair above 1 are normal in skin
// data. An empty skin or a palm without both bases must use the coarse rig.
test("opposed pads follow both hinges on a moving, scaled prop, without any character data", () => {
  const wrist = new Vector3(0.3, 0.2, 0.1),
    axis = new Vector3(1, 0, 0);
  const pad = (x, z) => new Vector3(-x, 0, z).applyAxisAngle(axis, 0.56).add(wrist);
  const basis = { HandR: wrist, ThumbProximalR: pad(0, 0.012), IndexProximalR: pad(0, -0.006) };
  const finger = [pad(0.04, 0.012), pad(0.05, -0.006)];
  const geometry = new BufferGeometry();
  const mesh = {
    geometry,
    matrixWorld: new Group().matrixWorld,
    skeleton: { bones: [{ name: "ThumbProximalR" }, { name: "IndexProximalR" }] },
    getVertexPosition: (i, v) => v.copy(finger[i]),
  };
  const profile = () => gripProfile("R", [mesh], (name) => basis[name]?.clone(), new Quaternion());
  assert.equal(profile(), undefined);
  geometry.setAttribute("position", new Float32BufferAttribute([...finger[0], ...finger[1]], 3));
  geometry.setAttribute("skinIndex", new Float32BufferAttribute([0, 0, 0, 0, 1, 1, 1, 1], 4));
  geometry.setAttribute(
    "skinWeight",
    new Float32BufferAttribute([0.7, 0.3, 0, 0, 0.6, 0.4, 0, 0], 4),
  );
  const solve = profile();
  const { group, show, contact } = createBook({ stage: new Group() }).makeBook("fixture");
  group.scale.setScalar(0.79);
  group.quaternion.setFromAxisAngle(axis, -0.6);
  const arm = { p: new Vector3(), dir: new Vector3(), n: new Vector3() };
  for (const dir of [-1, 1])
    for (const fold of [0.21, 0.5, 0.79]) {
      show({ dir, fold, open: 1, page: 1, next: 1 + dir, lines: [[], []], newLines: [[], []] });
      group.updateMatrixWorld(true);
      const frame = contact(dir, true, 0.078);
      const front = group.children[2].children[dir > 0 ? 1 : 0];
      const point = new Vector3((0.078 - 0.066) * -dir, -0.187 / 2, 0).applyMatrix4(
        front.matrixWorld,
      );
      assert(frame.edge.distanceTo(point) < 1e-7);
      assert(gripTarget(arm, solve, dir, frame.edge, frame.q, frame.thickness));
      assert.equal(arm.grip, 1);
      assert(Number.isFinite(arm.p.length()));
      assert(Math.abs(arm.dir.dot(arm.n)) < 1e-7);
    }
  delete basis.IndexProximalR;
  assert.equal(profile(), undefined);
});
const cfg = JSON.parse(readFileSync(new URL("../client/tuning.json", import.meta.url)));
function run(j = 0, hz = 30) {
  const s = initial();
  const tick = (input = { x: 0, z: 0 }) => step(s, input, cfg, 1 / hz);
  const wait = (match) => {
    for (let frame = 0; frame < 65 * hz; frame++) {
      tick();
      if (match()) return;
    }
    assert.fail(
      [s.activities.note, s.activities.flow?.phase, s.activities.flow?.contact?.state].join("/"),
    );
  };
  const doIt = (op, param = "") => perform(s, "activity:" + op + ":" + j + param);
  const actor = () => s.activities.actors[j],
    flow = () => s.activities.flow;
  const opened = () => !flow() && actor().book?.open === 1;
  const advance = (n) => {
    for (let i = 0; i < Math.round(n * hz); i++) tick();
  };
  advance(0.3);
  doIt("go", ":sofa");
  advance(21);
  return { s, tick, wait, advance, doIt, actor, flow, opened };
}

for (const [j, hz] of [
  [0, 15],
  [1, 30],
  [0, 60],
]) {
  test(
    "physical book: hold, rewind, take, support, turn, park and retrieve (" + j + "/" + hz + " Hz)",
    () => {
      const { s, wait, advance, doIt, actor, flow, opened } = run(j, hz);
      const book = () => actor().book;
      const id = topBook(library(s));
      const held = () => s.library.loans?.[j];
      const parked = () => !flow() && !book();
      const middle = () => flow()?.contact?.progress >= 0.43;
      const unique = () =>
        assert.equal(
          Object.values(s.library.bins)
            .flat()
            .filter((x) => x === id).length,
          1,
        );
      doIt("take");
      assert(!book()); // No hand teleport before reaching the support.
      wait(middle);
      assert.equal(flow().phase, "lifting");
      doIt("hold");
      const pose = handoff(flow());
      advance(2);
      assert.deepEqual(handoff(flow()), pose);
      assert.equal(lifecycleSnapshot(s, j).contact, "held");
      doIt("cancel");
      doIt("continue");
      wait(parked);
      assert.equal(topBook(s.library), id);
      assert.equal(held(), null);
      unique();

      doIt("take");
      wait(middle);
      doIt("hold");
      advance(0.6);
      doIt("continue");
      wait(opened);
      assert.equal(held(), id);
      const b = book(),
        mark = s.library.marks[id];
      doIt("next");
      advance(0.42);
      doIt("hold");
      const fold = b.fold;
      assert(fold > 0.2 && fold < 0.75);
      doIt("next");
      advance(3);
      assert.equal(b.fold, fold);
      assert.equal(b.page, 0);
      assert.equal(mark.page, 0);
      doIt("continue");
      doIt("continue");
      wait(() => !b.newLines);
      assert.equal(b.page, 1);
      assert.equal(mark.page, 1);
      doIt("prev");
      advance(0.35);
      doIt("cancel");
      wait(() => !b.newLines);
      assert.equal(mark.page, 1);
      assert.equal(b.page, 1);
      assert.equal(b.fold, 0);

      doIt("pause", ":night");
      wait(middle);
      assert.equal(flow().phase, "lowering");
      doIt("cancel");
      wait(opened);
      assert.equal(book(), b);
      assert.equal(held(), id);
      assert.deepEqual(actor().paused, []);
      assert.deepEqual(s.library.bins.night, []);
      doIt("break", ":night");
      wait(() => flow()?.contact?.progress > 0.79);
      doIt("cancel"); // already supported; settle, do not start the water interlude.
      wait(parked);
      assert.equal(actor().paused.length, 1);
      assert.deepEqual(s.library.bins.night, [id]);
      assert(!s.objects.job);
      unique();
      doIt("resume", ":read");
      wait(middle);
      doIt("cancel");
      wait(parked);
      assert.equal(actor().paused.length, 1);
      assert.deepEqual(s.library.bins.night, [id]);
      doIt("resume", ":read");
      doIt("resume", ":read");
      wait(opened);
      assert.equal(actor().paused.length, 0);
      assert.equal(book().id, id);
      assert.equal(book().page, 1);
      doIt("put");
      wait(middle);
      doIt("hold");
      advance(2);
      assert.equal(held(), id);
      doIt("continue");
      wait(parked);
      assert.equal(held(), null);
      assert.equal(topBook(s.library), id);
      assert.equal(actor().paused.length, 0);
      unique();
    },
  );
}
test("holding paper does not pause a second reader or duplicate a spread on a soft break", () => {
  const { s, wait, advance, actor, doIt, opened } = run();
  doIt("take");
  wait(opened);
  perform(s, "activity:task:1:read");
  advance(2);
  const a = actor(),
    other = s.activities.actors[1];
  assert.notEqual(a.book.id, other.book.id);
  doIt("next");
  advance(0.36);
  doIt("hold");
  const fold = a.book.fold;
  perform(s, "activity:next:1");
  advance(1.2);
  assert.equal(a.book.fold, fold);
  assert.equal(other.book.page, 1);
  doIt("pause", ":night");
  wait(() => !s.activities.flow);
  assert.equal(a.paused.length, 1);
  assert.equal(a.paused[0].summary.spread, 1);
  assert.equal(other.book.page, 1);
  doIt("resume", ":read");
  wait(opened);
  assert.equal(a.book.page, 1);
});

test("movement unwinds first; a changed source or a newly occupied site cannot be stolen", () => {
  const { s, wait, tick, actor, doIt, flow, opened } = run();
  const id = topBook(library(s));
  doIt("take");
  place(s.library, id, "tray");
  wait(() => !flow());
  assert(!actor().book);
  assert(s.library.bins.tray.includes(id));
  place(s.library, id, "table");
  doIt("take");
  wait(() => flow()?.contact?.progress > 0.4);
  const p = [s.p.x, s.p.z];
  tick({ x: 1, z: 0 });
  assert.equal(flow().contact.state, "returning");
  wait(() => !flow());
  assert.deepEqual([s.p.x, s.p.z], p);
  assert(!actor().book);
  doIt("take");
  wait(opened);
  doIt("pause", ":night");
  wait(() => flow()?.contact?.progress > 0.4);
  const other = topBook(s.library);
  place(s.library, other, "night");
  wait(opened);
  assert.deepEqual(s.library.bins.night, [other]);
  assert.equal(actor().book.id, id);
  assert.equal(s.library.loans[0], id);
  assert.equal(actor().paused.length, 0);
});

test("a held turn belongs to its exact loan; neither a stale spoke nor a late completion can write it", () => {
  const { s, actor, doIt, advance, wait, opened } = run();
  doIt("take");
  wait(opened);
  const hit = { kind: "desk" },
    card = { hit, ...rainOptions(hit, {}), token: fingerprint(hit, {}) };
  const menu = () => expandRain(s, card, ["pages"]);
  const press = (id, token) =>
    chooseRain(s, card, ["pages"], id, token, { perform: (cue) => perform(s, cue) });
  doIt("next");
  advance(0.35);
  const old = menu().token;
  assert(press("hold", old));
  assert(!press("cancel", old));
  assert.equal(lifecycleSnapshot(s, 0).contact, "held");
  assert(press("continue", menu().token));
  const id = actor().book.id;
  s.library.loans[0] = null;
  advance(2);
  assert(!actor().book.newLines);
  assert.equal(s.library.marks[id].page, 0);
  assert.equal(actor().book.page, 0);
});

function observe() {
  const s = initial();
  liveStage(s);
  const h = {
    v: 1,
    at: "table",
    hand: null,
    revision: 1,
    layout: 0,
    vase: false,
    bins: { table: [10, 9, 8], tray: [], night: [], sofa: [] },
    version: null,
    page: null,
  };
  const sync = () =>
    mergeHome(
      s,
      { status: "ready", activity: h.at === "desk" ? "reading" : "resting", age: 0, habitat: h },
      residentPose,
    );
  const advance = (n) => {
    for (let t = 0; t < n; t++) step(s, { x: 0, z: 0 }, cfg, 1 / 60);
  };
  assert(sync());
  return { s, h, sync, advance };
}

test("the live view projects a confirmed pickup, release and leaf only once; no authority is borrowed", () => {
  const { s, h, sync, advance } = observe();
  const a = s.activities.actors[1];
  const take = () => {
    const id = h.bins.table.pop();
    h.revision++;
    h.layout++;
    Object.assign(h, { hand: id, page: 1, version: editions[id].version });
    assert(sync());
  };
  take();
  assert.equal(a.displayTransfer?.phase, "lifting");
  advance(42);
  const half = a.displayTransfer.contact.progress;
  assert(half > 0.4 && half < 0.6);
  assert(sync());
  assert.equal(a.displayTransfer.contact.progress, half);
  advance(60);
  assert(!a.displayTransfer);
  assert.equal(s.library.loans[1], 8);
  assert.equal(a.book.id, 8);
  assert(!s.activities.flow);
  h.bins.table.push(8);
  h.revision++;
  h.layout++;
  Object.assign(h, { hand: null, page: null, version: null });
  assert(sync());
  assert.equal(a.displayTransfer?.phase, "lowering");
  assert.equal(s.library.loans[1], null);
  assert(!a.book);
  advance(95);
  assert(!a.displayTransfer);
  take();
  h.revision++;
  h.at = "desk";
  assert(sync());
  advance(120);
  assert(!a.displayTransfer);
  assert(!a.book.displayTurn);
  h.page = 3;
  assert(sync());
  assert.equal(a.book.page, 1);
  assert.equal(a.book.displayTurn?.page, 0);
  advance(27);
  assert(a.book.displayTurn.fold > 0.45 && a.book.displayTurn.fold < 0.55);
  assert(sync());
  advance(40);
  assert(!a.book.displayTurn);
  assert.equal(a.book.page, 1);
  assert.equal(s.library.marks[8].page, 0);
  h.revision += 3;
  h.page = 1;
  assert(sync());
  assert.equal(a.book.page, 0);
  assert(!a.book.displayTurn);
});

test("updating the room does not turn my held page; if she takes the book only her hands keep it", () => {
  const { s, h, sync, advance } = observe();
  h.at = "sofaInner";
  h.revision++;
  assert(sync());
  advance(60);
  perform(s, "activity:take:0");
  for (let i = 0; i < 1500 && !s.activities.flow?.contact; i++) advance(1);
  assert(s.activities.flow?.contact);
  advance(32);
  perform(s, "activity:hold:0");
  const p = s.activities.flow.contact.progress;
  h.revision++;
  assert(sync());
  assert.equal(s.house.revision, h.revision);
  advance(50);
  assert.equal(s.activities.flow.contact.progress, p);
  const id = h.bins.table.pop();
  h.revision++;
  h.layout++;
  Object.assign(h, { hand: id, page: 1, version: editions[id].version });
  assert(!sync());
  assert(!s.activities.actors[1].book);
  advance(140);
  assert(!s.activities.flow);
  assert(sync());
  // A late resume from the old hand cannot take a second copy.
  perform(s, "activity:continue:0");
  advance(140);
  assert(sync());
  assert.deepEqual(s.library.loans, [null, id]);
  assert.equal(s.activities.actors[1].book.id, id);
  assert(!s.activities.actors[0].book);
  assert.equal(s.house.local, false);
});
