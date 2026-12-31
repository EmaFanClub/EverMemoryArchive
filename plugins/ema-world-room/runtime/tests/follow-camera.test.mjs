import test from "node:test";
import assert from "node:assert/strict";
import { Group, PerspectiveCamera, Vector3 } from "three";
import { fly, pointOfView, resetPlayerView, truck } from "../client/camera.mjs";

const v = (...args) => new Vector3(...args);
const dt = 1 / 60;

function visit(t, width = 1191, height = 971) {
  const keys = ["innerWidth", "innerHeight", ...[
    "HD0.seats.camera", "HD0.seats.heading", "HD0.terrain.heading", "HD0.objects.camera",
  ].map(Symbol.for)];
  const saved = keys.map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]);
  t.after(() => {
    for (const [k, desc] of saved) {
      if (desc) Object.defineProperty(globalThis, k, desc);
      else delete globalThis[k];
    }
  });
  globalThis.innerWidth = width;
  globalThis.innerHeight = height;
  const cam = new PerspectiveCamera(49, width / height, .013, 130);
  const room = new Group();
  room.name = "HD0"; // Include the actual cutaway, floor stop and scroll easing.
  const player = v(2, .59, -3);
  const view = { stable: true, room, fov: 72, pos: v(5, 1.23, -1), pan: v() };
  const lens = resetPlayerView(view);
  const render = (first = false) =>
    pointOfView(cam, view, player.clone(), lens.yaw, lens.tilt, lens.zoom, dt, first, () => 100);
  const settle = () => { for (let i = 0; i < 90; ++i) render(); };
  const drag = () => {
    view.manual = true;
    truck(view, cam, 382, 265, lens.zoom);
    render();
  };
  const check = (radius = 1e-5) => {
    const p = player.clone().project(cam);
    assert(Math.hypot(p.x, p.y) < radius && Math.abs(p.z) < 1, "player NDC: " + p.toArray());
  };
  render(true);
  return { view, cam, player, lens, render, settle, drag, check };
}

test("arrival and F return directly to the current visitor from all three camera modes", t => {
  const { view, cam, player, lens, render, check } = visit(t);
  check();
  const direction = cam.getWorldDirection(v());
  for (const mode of [0, 1, 2]) {
    view.mode = mode;
    view.manual = true;
    view.pan.set(.3, -.12, .2);
    Object.assign(lens, { yaw: -.28, tilt: .11, zoom: 6.8 });
    render(true);
    view.arrival = { origin: player.clone(), weight: 1, offset: v(-.53, .03, .65) };
    player.x += .75;
    Object.assign(lens, resetPlayerView(view));
    render(true);
    assert.equal(view.mode, 0);
    assert.equal(view.manual, false);
    assert.equal(view.pan.length(), 0);
    assert.equal(view.arrival, null);
    assert(Math.abs(cam.position.distanceTo(player) - 2.42) < 1e-6);
    assert(cam.getWorldDirection(v()).distanceTo(direction) < 1e-6);
    check();
  }
});

test("first person follows the visitor while free flight remains independent", t => {
  const { view, cam, player, render, settle } = visit(t);
  view.mode = 1;
  player.y = .78;
  render(true);
  player.x += 1;
  settle();
  assert(cam.position.distanceTo(player) < 1e-5);
  assert.equal(cam.fov, 72);
  view.mode = 2;
  render(true);
  const eye = cam.position.clone();
  player.x -= 1;
  settle();
  assert(cam.position.equals(eye));
  fly(view, new Set(["KeyW"]), cam, dt);
  render();
  assert(cam.position.distanceTo(eye) > .01);
});

test("zoom retires a legacy arrival offset even without a step or a change in aim", t => {
  const { view, cam, player, render, lens, settle, check } = visit(t);
  view.welcome = true;
  view.arrival = { origin: player.clone(), offset: v(-.53, .03, .65), weight: 1 };
  Object.assign(lens, { yaw: .48, tilt: 1.26, zoom: 2.86 });
  render(true);
  const direction = cam.getWorldDirection(v());
  view.manual = true;
  lens.zoom = .91;
  settle();
  check();
  assert(cam.getWorldDirection(v()).distanceTo(direction) < 1e-6);
});

test("pan holds when idle; walking recentres without undoing manual rotation", t => {
  const { player, lens, cam, render, drag, settle, check } = visit(t, 390, 844);
  Object.assign(lens, { yaw: -.31, tilt: .71, zoom: .91 });
  settle();
  const direction = cam.getWorldDirection(v());
  drag();
  const panned = cam.position.clone();
  settle();
  assert(cam.position.distanceTo(panned) < 1e-6);
  assert(Math.abs(player.clone().project(cam).x) > .15);
  check(.65);
  for (let i = 0; i < 35; i++) {
    player.x += .02;
    render();
  }
  settle();
  check(.03);
  assert(cam.getWorldDirection(v()).distanceTo(direction) < 1e-6);
});

test("rotating up to the floor stop does not let a previous or new pan lose the player", t => {
  const { lens, cam, drag, render, settle, check } = visit(t);
  drag();
  lens.tilt = -1.45;
  render();
  check(.7);
  drag();
  settle();
  check(.7);
  assert(cam.position.y >= .08999);
});

test("an abrupt slider zoom and panning during zoom-out respect the visible framing", t => {
  const { drag, lens, render, settle, check } = visit(t, 1920, 1080);
  drag();
  lens.zoom = .26;
  settle();
  check(.7);
  lens.zoom = 2.42;
  drag();
  check(.7);
  for (let i = 0; i < 10; ++i) { render(); check(.7); }
});
