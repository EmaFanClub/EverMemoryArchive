import assert from "node:assert/strict";
import test from "node:test";
import * as T from "three";
import { createQuilt } from "../rig/quilt.mjs";

function bed() {
  const group = new T.Group(),
    quilt = createQuilt(group);
  const poses = [4.986, 4.406].map((x) => ({
    hip: new T.Vector3(x, 0.6, -3.44),
    feet: [{ p: new T.Vector3(x, 0.552, -3.07) }],
  }));
  const rigs = poses.map(({ hip }) => ({ pos: () => new T.Vector3(hip.x, 0.707, -3.24) }));
  const draw = (pull, scene) => quilt.drape(pull, ...poses, rigs, scene);
  return { quilt, poses, draw, pos: quilt.geometry.attributes.position };
}

test("one draped span, turned hem, no face-high ridges; reversible pull", () => {
  const { quilt, pos, poses, draw } = bed();
  const peak = (at) => {
    let y = -Infinity;
    for (let i = 0; i < pos.count; i++)
      if (at(pos.getX(i), -pos.getZ(i))) y = Math.max(y, pos.getY(i));
    assert.ok(Number.isFinite(y));
    return y;
  };
  draw(0);
  assert.ok(peak(() => true) < 0.59);
  for (const k of [0.2, 0.55, 0.8, 1]) {
    draw(k);
    assert.ok(pos.array.every(Number.isFinite));
    assert.ok(quilt.geometry.attributes.normal.array.every(Number.isFinite));
  }
  const high = peak(() => true);
  const centre = peak((x, d) => Math.abs(x - 4.696) < 0.02 && Math.abs(d - 3.32) < 0.025);
  assert.ok(high < 0.84 && high > 0.79);
  assert.ok(high - centre < 0.125 && high - centre > 0.03);
  assert.ok(peak((x, d) => d > 3.46) < 0.78);
  assert.ok(peak((x) => x < 4.05) < 0.57);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i),
      d = -pos.getZ(i);
    if (x > 4.745 && x < 5.32 && d > 2.53 && d < 3.034)
      assert.ok(pos.getY(i) > 0.54, "clear HD0 throw");
  }
  const full = pos.array.slice(),
    version = pos.version;
  draw(1);
  assert.equal(pos.version, version, "stationary poses must not rebuild the cloth");
  poses[0].hip.y += 0.004;
  draw(1);
  assert.ok(pos.version > version);
  poses[0].hip.y -= 0.004;
  draw(0.5);
  draw(1);
  assert.deepEqual(pos.array, full);
});

test("HD0 linen and knit can load after a detached hot-swap; share original maps", (t) => {
  const sources = [];
  const c = new Proxy(
    {
      createLinearGradient() {
        return { addColorStop() {} };
      },
    },
    { get: (o, k) => o[k] ?? (() => {}) },
  );
  const old = globalThis.document;
  t.after(() => {
    if (old === undefined) delete globalThis.document;
    else globalThis.document = old;
  });
  globalThis.document = { createElement: () => ({ getContext: () => c }) };
  const { quilt, draw } = bed(),
    scene = new T.Scene(),
    room = new T.Group();
  room.name = "HD0";
  scene.add(room);
  draw(1);
  draw(1, scene);
  assert.ok(quilt.material.map);
  for (const name of ["M_Linen", "M_Knit"]) {
    const obj = new T.Mesh(),
      image = { width: 512, height: 512 };
    obj.material.name = name;
    obj.material.map = new T.Texture(image);
    room.add(obj);
    draw(1, scene);
    sources.push(obj.material.map);
  }
  const shader = { uniforms: {}, fragmentShader: T.ShaderLib.lambert.fragmentShader };
  quilt.material.onBeforeCompile(shader);
  assert.equal(shader.uniforms.bedLinen.value, sources[0]);
  assert.equal(shader.uniforms.bedKnit.value, sources[1]);
  assert.match(shader.fragmentShader, /texture2D\(bedKnit/);
  const map = quilt.material.map;
  draw(0.8, scene);
  assert.equal(quilt.material.map, map);
});
