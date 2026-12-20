import assert from "node:assert/strict";
import test from "node:test";
import {
  Group,
  Mesh,
  MeshBasicMaterial,
  BoxGeometry,
  PerspectiveCamera,
  PlaneGeometry,
  Raycaster,
  Vector3,
} from "three";
import { roomFaces } from "../scene/rain-surface.mjs";
test("rain: broad phase matches standard raycast on positioned, rotated, reindexed and edited HD0 batches", () => {
  const room = new Group(),
    geo = new PlaneGeometry(2, 2, 46, 35);
  const body = new Mesh(geo, new MeshBasicMaterial());
  room.add(body);
  body.rotation.y = 0.23;
  body.position.x = 0.31;
  body.scale.set(1.3, 0.95, 1);
  room.updateMatrixWorld();
  const ray = new Raycaster(new Vector3(0, 0, 2), new Vector3(0, 0, -1), 0.1, 5);
  function check() {
    const original = body.geometry;
    const range = { ...original.drawRange };
    for (let i = 0; i < 17; i++) {
      ray.ray.origin.set(i * 0.198 - 1.47, Math.sin(i * 3) * 1.04, 2);
      const hits = roomFaces(ray, room, []);
      const fingerprint = (rows) => rows.map((h) => [h.faceIndex, h.distance, h.object === body]).sort();
      assert.deepEqual(fingerprint(hits), fingerprint(ray.intersectObject(room, true)));
    }
    assert.equal(body.geometry, original);
    assert.deepEqual(original.drawRange, range);
  }
  check();
  geo.translate(0.82, 0.21, 0.2);
  check();
  geo.index.array.reverse();
  geo.index.needsUpdate = true;
  check();
  body.geometry = geo.toNonIndexed();
  check();
  body.geometry.setDrawRange(252, 1008);
  check();
  body.visible = false;
  assert.deepEqual(roomFaces(ray, room, []), []);
});
import { rainOptions, fingerprint } from "../scene/rain-policy.ts";
import { pointRain, useRain } from "../scene/rain-focus.mjs";
import { initial, liveStage } from "../scene/entry.mjs";
import { tripCommands } from "../scene/places.mjs";
import { actionsFor, targets } from "../scene/action-map.mjs";
const sit = (slot) => ({ seat: "sofa", site: "sofa", slot, phase: "idle", want: "sofa" });
const empty = { seat: "", phase: "idle", want: "" };
const subject = { kind: "sofa", slot: 1 };
const actions = (hit, ctx) => rainOptions(hit, ctx).choices.map((c) => c.id);
function make() {
  const s = initial();
  liveStage(s);
  s.places = { roles: [{ ...empty }, sit(0)], active: -1 };
  const cam = new PerspectiveCamera(40, 1, 0.02, 80);
  cam.position.set(1, 0.46, -2.4);
  cam.lookAt(2.6, 0.46, -2.4);
  cam.updateMatrixWorld();
  const stage = new Group(),
    room = new Group(),
    library = new Group();
  const solid = (parent, x, name, width = 0.1) => {
    const obj = new Mesh(new BoxGeometry(width, 0.5, 0.5), new MeshBasicMaterial());
    obj.position.set(x, 0.46, -2.4);
    obj.material.name = name;
    parent.add(obj);
    obj.updateMatrixWorld();
    return obj;
  };
  solid(room, 2.47, "M_Fabric");
  const q = { cam, actors: [], stage, world: { room, library }, x: 100, y: 100, w: 200, h: 200 };
  return { s, q, solid, pick: () => pointRain(s, q) };
}
test("rain: closed action surface for every focus, every entry has four distinct verbs and no synthetic response", () => {
  for (const kind of [
    "room",
    "resident",
    "me",
    "book",
    "myBook",
    "sofa",
    "pillow",
    "home",
    "shelf",
    "light",
    "lamp",
    "deck",
    "cup",
  ]) {
    for (const reading of [false, true])
      for (const together of [false, true])
        for (const locked of [false, true]) {
          const card = rainOptions(
            { kind, slot: 1, key: "turntable" },
            { reading, together, locked, seats: [empty, sit(0)], music: "play", drink: "take" },
          );
          const verbs = new Set(card.choices.map((c) => c.id));
          assert.equal(verbs.size, 4, kind);
          assert(verbs.has(card.primary));
          assert(!verbs.has("invite") || (reading && !together));
          assert(card.choices.every((c) => c.label && !/^(both|her|life:|send|call)/.test(c.id)));
        }
  }
  assert.equal(actionsFor("pair").length, 9);
  for (const id of [...Object.keys(targets), "chores", "space"]) assert(actionsFor(id).length > 0);
});
test("rain: a moving or occupied seat is never selected behind the other visitor", () => {
  for (const seats of [
    [empty, sit(1)],
    [empty, { ...sit(1), seat: "", phase: "walk" }],
    [sit(0), empty],
  ]) {
    assert.equal(rainOptions(subject, { seats }).primary, "sofa");
  }
  assert.equal(rainOptions(subject, { seats: [sit(1), sit(0)] }).primary, "rise");
  assert.equal(rainOptions(subject, { seats: [empty, sit(0)] }).primary, "beside");
  assert.equal(rainOptions(subject, { seats: [empty, empty] }).primary, "sit");
  assert.equal(rainOptions(subject, { locked: true }).primary, "sofa");
});
test("rain: cast the actual cushion; reject a stale click and never substitute a joint gesture", () => {
  const { s, pick } = make(),
    calls = [];
  const before = structuredClone(s),
    cmds = tripCommands.length;
  const a = pick();
  assert.equal(a.hit.slot, 1);
  assert.equal(a.primary, "beside");
  assert.deepEqual(s, before);
  assert.equal(useRain(s, a, "hug", { perform: (c) => calls.push(c) }), false);
  assert(useRain(s, a, "beside", { perform: (c) => calls.push(c) }));
  s.places.roles[1] = sit(1);
  assert(!useRain(s, a, "beside", { perform: (c) => calls.push(c) }));
  assert.deepEqual(calls, ["mySofa1"]);
  assert.equal(tripCommands.length, cmds);
});
test("rain: only front-facing physical book exposes metadata, invite stays a draft", () => {
  const { s, q, solid, pick } = make();
  const book = new Group();
  book.name = "personal.book.1";
  q.stage.add(book);
  solid(book, 1.6, "cover");
  s.activities = { actors: [{}, { book: { id: 0, title: "封面", lines: [["不可导出"]] } }] };
  const state = structuredClone(s),
    card = pick(),
    drafts = [];
  assert.equal(card.hit.kind, "book");
  assert.equal(card.hit.title, "封面");
  assert(!JSON.stringify(card).includes("不可导出"));
  assert.equal(card.primary, "invite");
  assert(useRain(s, card, "invite", { compose: (t) => drafts.push(t) }));
  assert.deepEqual(drafts, ["我可以和你一起看吗？"]);
  assert.deepEqual(state, s);
  const wall = solid(q.world.room, 1.35, "wall");
  assert.equal(pick(), undefined);
  wall.visible = false;
  book.visible = false;
  assert.equal(pick().hit.kind, "sofa");
  book.visible = true;
  q.cam.near = 1;
  assert.equal(pick().hit.kind, "sofa");
  assert.notEqual(
    fingerprint(card.hit, { reading: true }),
    fingerprint({ ...card.hit, key: 1 }, { reading: true }),
  );
});
test("rain: pick the visible display root, skip hidden first-person and occluded avatar", () => {
  const { q, solid, pick } = make();
  const actor = (x) => {
    const base = new Group();
    base.position.set(x, 0.46, -2.4);
    base.updateMatrixWorld();
    return { base, B: { Head: base, Hips: base } };
  };
  q.actors = [actor(1.52), actor(1.87)];
  q.actors[0].base.visible = false;
  assert.equal(pick().primary, "talk");
  q.actors[0].base.visible = true;
  assert.equal(pick().hit.kind, "me");
  solid(q.world.room, 1.2, "wall");
  assert.equal(pick(), undefined);
});
test("rain: taking a cup does not commandeer the other hand or bypass an already held book", () => {
  const { s, q, solid, pick } = make();
  q.world.cup = solid(q.stage, 1.6, "cup");
  s.objects = { owner: 1, sips: 2, lights: [], night: [] };
  assert.equal(pick().primary, "water");
  s.objects.owner = 0;
  assert.equal(pick().primary, "sip");
  assert(pick().choices.some(x=>x.id==="put"));
  s.objects.sips = 0;
  assert.equal(pick().primary, "put");
  s.objects.owner = -1;
  assert.equal(pick().primary, "take");
  s.activities = { actors: [{ book: { id: 1 } }, {}] };
  assert.equal(pick().primary, "water");
});
test("rain: mounted object handlers include both sofa props and record sleeves", () => {
  const { q, solid, pick } = make();
  q.world.sofa = new Group();
  const pillow = solid(q.world.sofa, 1.5, "cloth");
  pillow.userData.sofa = 0;
  assert.equal(pick().primary, "pillow");
  pillow.visible = false;
  q.world.deck = new Group();
  const album = solid(q.world.deck, 1.6, "wood");
  album.userData.album = 1;
  assert.equal(pick().hit.key, "sleeve:1");
  album.visible = false;
  const row = solid(q.world.library, 1.7, "wood");
  row.userData.shelf = 2;
  assert.equal(pick().hit.key, 2);
  assert.equal(pick().primary, "shelf");
});
