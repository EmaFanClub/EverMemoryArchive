import test from "node:test";
import assert from "node:assert/strict";
import * as T from "three";
import { pointOfView, protectActors, truck } from "../client/camera.mjs";
import { orbitRoom, restoreRoom } from "../client/dollhouse.mjs";
import { boxes } from "../scene/floor.mjs";

const vector = (...v) => new T.Vector3(...v);
function fixture(aspect = 16 / 9) {
  const room = new T.Group();
  room.name = "HD0";
  const scene = new T.Scene();
  scene.add(room);
  const cam = new T.PerspectiveCamera(49, aspect, 0.013, 130);
  const view = { mode: 0, stable: true, manual: true, room, pos: vector(1, 0.7, -3), fov: 74, pan: vector() };
  const focus = vector(5.04, 0.59, -3.62);
  function frame(zoom, yaw = Math.PI, pitch = 0.68, first = true) {
    pointOfView(cam, view, focus.clone(), yaw, pitch, zoom, 1 / 60, first, () => 100);
    return cam.position.clone();
  }
  return { cam, view, room, scene, frame, focus };
}
function mesh(room, name, values) {
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.Float32BufferAttribute(values, 3));
  const m = new T.Mesh(g, new T.MeshBasicMaterial({ side: T.DoubleSide }));
  m.material.name = name;
  room.add(m);
  return m;
}

test("a close roof and two walls peel independently of floor and rear, even in a shared batch", () => {
  const { cam, view, room, frame, scene } = fixture(2559 / 824);
  const m = mesh(
    room,
    "M_Concrete",
    [
      0, 2.55, 0, 6, 2.55, 0, 3, 2.55, -6.8, 0, -0.15, 0, 6, -0.15, 0, 3, -0.15, -6.8, 0, 0, 0, 0, 2.55, 0, 0,
      0, -6.8, 0, 0, -6.8, 5, 0, -6.8, 0, 2.55, -6.8, 5.6, 0, -6.8, 5.6, 0, -4.4, 5.6, 2.55, -4.4,
    ],
  );
  const hall = new T.Mesh(new T.BoxGeometry());
  hall.position.set(5, 1, -8.55);
  scene.add(hall);
  const p = m.geometry.attributes.position.array.slice();
  frame(3.42);
  assert.equal(hall.visible, false);
  const idx = m.geometry.index;
  assert.deepEqual([...idx.array], [0, 0, 0, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]);
  const revision = idx.version;
  frame(3.43);
  assert.equal(idx.version, revision);
  frame(6.8, 0.8);
  assert.equal(m.geometry.index, idx);
  assert.deepEqual([...idx.array], [0, 0, 0, 3, 4, 5, 6, 6, 6, 9, 9, 9, 12, 13, 14]);
  assert.equal(cam.near, 0.013);
  for (const mode of [1, 2]) {
    view.mode = mode;
    frame(6.8);
    assert.equal(m.geometry.index, null);
    assert.equal(hall.visible, true);
    assert.equal(scene.getObjectByName("HD0.orbit.matte"), undefined);
    assert.deepEqual(m.geometry.attributes.position.array, p);
    if (mode === 2) assert.deepEqual(cam.position, view.pos);
    view.mode = 0;
    frame(6.8);
  }
});

test("hot remount: retain detached faces, index order, material circuits and draw range", () => {
  const { frame, room, scene } = fixture();
  const led = mesh(
    room,
    "M_LED",
    [1, 2.42, -2, 1, 2.45, -2, 1.1, 2.5, -2, 1, 1, -2, 1, 1.1, -2, 1.1, 1, -2, 1, 1, -1, 1, 1, -1, 1, 1, -1],
  );
  led.material = [led.material, led.material.clone()];
  led.geometry.setIndex([3, 4, 5, 0, 1, 2]);
  led.geometry.addGroup(0, 3, 1);
  led.geometry.addGroup(3, 3, 0);
  const original = led.geometry.index,
    groups = structuredClone(led.geometry.groups);
  const stage = new T.Group();
  scene.add(stage);
  const curtain = mesh(stage, "M_Curtain", [0.3, 1, -0.1, 0.4, 1, -0.1, 0.3, 2, -0.1]);
  curtain.name = "HD0.drapery";
  frame(6.8, Math.PI);
  assert.deepEqual([...led.geometry.index.array], [3, 4, 5, 0, 0, 0]);
  assert.deepEqual([...curtain.geometry.index.array], [0, 0, 0]);
  scene.remove(stage);
  assert.equal(led.geometry.index, original);
  assert.equal(curtain.geometry.index, null);
  assert.deepEqual(led.geometry.groups, groups);
  assert.deepEqual(led.geometry.drawRange, { start: 0, count: Infinity });
  frame(1.65);
  assert.equal(led.geometry.index, original);
});

test("all eight corners fit portrait, desktop and ultrawide without steering or orbit breathing", () => {
  for (const aspect of [360 / 800, 768 / 768, 16 / 9, 2559 / 824]) {
    const { cam, frame, focus } = fixture(aspect);
    for (const pitch of [0, 0.19, 0.46, 0.68, 0.94, 1.27, 1.52]) {
      let radius;
      for (let i = 0; i < 32; i++) {
        const yaw = (i * Math.PI) / 16;
        frame(6.8, yaw, pitch);
        const dir = vector(
          Math.sin(yaw) * Math.cos(pitch),
          -Math.sin(pitch),
          Math.cos(yaw) * Math.cos(pitch),
        );
        assert(cam.getWorldDirection(vector()).distanceTo(dir) < 1e-10);
        const r = cam.position.distanceTo(vector(3.55, 0.62, -3.425));
        assert(Math.abs(r - (radius ??= r)) < 1e-9);
        for (const x of [-0.2, 7.3])
          for (const y of [-0.45, 2.55])
            for (const z of [-7, 0.15]) {
              const projected = vector(x, y, z).project(cam);
              assert(Math.max(Math.abs(projected.x), Math.abs(projected.y)) < 0.911);
              assert(Math.abs(projected.z) < 1);
            }
      }
    }
    const before = frame(6.8);
    focus.set(0.6, 0.59, -6.28);
    assert.deepEqual(frame(6.8, Math.PI, 0.68, false), before);
  }
});

test("wheel ease monotonically settles; overview pan, inserts and floor never steal the close orbit", (t) => {
  const { cam, view, frame, scene } = fixture();
  const width = globalThis.innerWidth,
    height = globalThis.innerHeight;
  globalThis.innerWidth = 1280;
  globalThis.innerHeight = 720;
  const insert = Symbol.for("HD0.objects.view");
  t.after(() => {
    globalThis.innerWidth = width;
    globalThis.innerHeight = height;
    delete globalThis[insert];
  });
  view.pan.set(0.1, 0.12, -0.09);
  const start = frame(2),
    q = cam.quaternion.clone();
  let last = start.y;
  const easing = (d) => frame(d, Math.PI, 0.68, false);
  for (let i = 0; i < 95; i++) {
    const pt = easing(6.8);
    assert(pt.y >= last - 1e-10);
    assert(cam.quaternion.angleTo(q) < 1e-6);
    last = pt.y;
  }
  const wide = easing(6.8);
  truck(view, cam, 23, 17, 6.8);
  assert(wide.distanceTo(easing(6.8)) > 0.01);
  assert.deepEqual(view.pan, vector(0.1, 0.12, -0.09));
  for (let i = 0; i < 95; i++) easing(2);
  assert(start.distanceTo(cam.position) < 1e-9);
  globalThis[insert] = "shelf:sofa";
  frame(6.8);
  assert.equal(scene.getObjectByName("HD0.orbit.matte"), undefined);
  globalThis[insert] = false;
  assert(frame(4, 1, -0.69).y >= 0.08999);
});

test("swept lens: graze a cabinet missed by centre ray, release gradually and protect both actors", () => {
  const { cam, view } = fixture();
  const floor = { boxes: [[0.05, 3, 1, 3.2, "测试柜", 0, 1.6]] };
  function at(x, first = false) {
    cam.position.set(x, 0.65, -1);
    assert(orbitRoom(cam, view, floor, vector(0, 0, -1), 3, 1 / 60, first));
    cam.lookAt(x, 0.65, -1);
    return cam.near;
  }
  const clipped = at(0, true);
  assert(clipped > 1 && clipped < 1.3);
  assert.deepEqual(cam.position.toArray(), [0, 0.65, -4]);
  const relaxed = at(-0.6);
  assert(relaxed > 0.013 && relaxed < clipped);
  for (let i = 0; i < 90; i++) at(-0.6);
  assert.equal(cam.near, 0.013);
  at(0);
  const actors = [0.91, 0.63].map((z) => ({
    B: { Head: { matrixWorld: new T.Matrix4().makeTranslation(0.12, 0.71, -4 + z) } },
  }));
  protectActors(cam, actors);
  assert(cam.near <= 0.351);
  assert.deepEqual(cam.position.toArray(), [0, 0.65, -4]);
  restoreRoom(view);
});

test("no wall flutter around a seam; an intervening wardrobe will not force a yaw change", () => {
  const { cam, view, room } = fixture();
  const wall = mesh(room, "M_Concrete", [0, 0, 0, 0, 2.55, 0, 0, 0, -6.8]);
  const cabinet = mesh(room, "M_PaintWhite", [1, 0, -3.8, 1, 2, -3.8, 2, 2, -3.8]);
  const floor = { boxes: boxes(0) };
  function eye(x) {
    cam.position.set(x + 2, 0.62, -2);
    orbitRoom(cam, view, floor, vector(-1, 0, 0), 2, 1 / 60, true);
    assert.equal(cam.position.x, x + 2 - 2);
    return wall.geometry.index !== null;
  }
  assert(eye(0.07));
  assert(eye(0.12));
  assert(eye(0.08));
  assert(!eye(0.24));
  cam.position.set(1, 0.63, -3.45);
  orbitRoom(cam, view, floor, vector(0, 0, -1), 2, 1 / 60, true);
  assert(cabinet.geometry.index);
  assert.equal(cam.position.z, -5.45);
});

test("orbit cutaway retains the real skyline, weather layers and authored visibility at every height", () => {
  const { scene, room, frame, view, cam } = fixture();
  const sky = mesh(room, "C_Skyline", [780, 12, -10, 780, 12, 150, 780, 105, -10]);
  const street = mesh(room, "C_Concrete", [-40, 0, 0, -40, 2, 3, -40, 0, 4]);
  const rain = new T.LineSegments(),
    snow = new T.Points(rain.geometry);
  scene.add(rain, snow);
  rain.layers.enable(3);
  snow.layers.enable(8);
  for (const mode of [1, 0, 2, 0]) {
    view.mode = mode;
    for (const [zoom, yaw, pitch] of [
      [1.55, 1.46, 0.18],
      [3.42, Math.PI, 0.68],
      [6.8, 4.05, 0.79],
      [1.41, 1.2, 0.15],
    ]) {
      snow.visible = !snow.visible;
      rain.visible = !snow.visible;
      const visible = [rain.visible, snow.visible];
      frame(zoom, yaw, pitch);
      assert.deepEqual([rain.visible, snow.visible], visible);
      assert.equal(rain.layers.mask, 9);
      assert.equal(snow.layers.mask, 257);
      assert.equal(scene.getObjectByName("HD0.orbit.matte"), undefined);
      assert(cam.far > 1100);
      assert(sky.visible && street.visible);
      assert.equal(street.geometry.index, null);
    }
  }
});

test("camera hot swap clears an already opaque old cover and restores suspended precipitation once", () => {
  const { scene, room, frame } = fixture();
  frame(3.42);
  const card = new T.Mesh(new T.PlaneGeometry(2, 2));
  card.name = "HD0.orbit.matte";
  const rain = new T.LineSegments();
  rain.layers.disable(0);
  scene.add(card, rain);
  let releases = 0;
  room[Symbol.for("HD0.orbit.shell")].matte = (alpha) => {
    assert.equal(alpha, 0);
    releases++;
    rain.layers.enable(0);
  };
  frame(6.8);
  frame(3.42);
  assert.equal(releases, 1);
  assert.equal(card.parent, null);
  assert.equal(rain.layers.mask, 1);
});
