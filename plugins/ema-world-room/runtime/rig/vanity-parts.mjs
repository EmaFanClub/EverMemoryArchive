import * as T from "three";
import { V, PI } from "./math.mjs";
import { add } from "./prop-parts.mjs";
import { buildStool } from "./stool.mjs";

// Match the actual porcelain rim (y=.980) and wall spout. Nothing is
// detached from the HD0 asset; the two sets live on small oak risers.
export function makeVanity(stage) {
  const root = new T.Group();
  root.name = "HD0.vanity";
  stage.add(root);
  const finish = (color, opts = {}) =>
    new T.MeshStandardMaterial({ color, roughness: 0.61, ...opts });
  const white = finish(0xfffaf2),
    wood = finish(0xbc8659),
    gold = finish(0xe6bb7a),
    water = finish(0x97deeb, { transparent: true, opacity: 0.76, depthWrite: false });
  const bar = (at, w, h, d, m = wood, p = root) => add(p, new T.BoxGeometry(w, h, d), m, at);
  const ring = (p, r, y, m) => {
    const k = add(p, new T.TorusGeometry(r, 0.0022, 6, 24), m, V(0, y, 0));
    k.rotation.x = PI / 2;
    return k;
  };
  const cyl = (p, r, h, m, y = 0) => add(p, new T.CylinderGeometry(r, r, h, 24), m, V(0, y, 0));
  function part(kind, j) {
    const x = new T.Group();
    root.add(x);
    x.name = "HD0.vanity." + kind + j;
    return x;
  }
  for (const d of [-1, 1]) {
    const z = -5 + 0.248 * d;
    bar(V(0.341, 0.929, z), 0.196, 0.013, 0.093);
    for (const x of [0.26, 0.397]) bar(V(x, 0.886, z), 0.014, 0.073, 0.072);
  }
  // A folded cotton guest towel for each person on the front rail.
  bar(V(0.466, 0.915, -5), 0.013, 0.013, 0.422, gold);
  for (const d of [-1, 1]) bar(V(0.45, 0.915, -5 + 0.21 * d), 0.04, 0.014, 0.014, gold);
  const kits = [0, 1].map((j) => {
    const tint = finish(j ? 0x50c7c1 : 0xf2988b),
      cloth = finish(j ? 0xbdece7 : 0xffd6c8);
    const cup = part("cup", j),
      brush = part("brush", j),
      towel = part("towel", j);
    const x = j ? 0.306 : 0.406;
    const mug = V(x, 0.969, -4.766),
      stand = V(j ? 0.343 : 0.394, 0.993, -5.222),
      hook = V(0.478, 0.867, -5 + (j ? -0.101 : 0.101));
    // An open lip with a visible changing water line, not a solid cylinder.
    const points = [
      [0, -0.033],
      [0.025, -0.033],
      [0.032, 0.033],
      [0.029, 0.033],
      [0.022, -0.029],
      [0, -0.029],
    ];
    add(
      cup,
      new T.LatheGeometry(
        points.map(([x, y]) => new T.Vector2(x, y)),
        28,
      ),
      white,
      V(),
    );
    ring(cup, 0.031, 0.03, tint);
    ring(cup, 0.026, -0.026, tint);
    const liquid = cyl(cup, 0.025, 0.002, water);
    const handle = add(cup, new T.TorusGeometry(0.019, 0.0046, 7, 22), tint, V(0.033, 0, 0));
    handle.scale.y = 1.16;
    const socket = cyl(root, 0.021, 0.048, white);
    socket.position.set(stand.x + 0.028, 0.96, stand.z);
    ring(socket, 0.019, 0.024, tint);
    cyl(brush, 0.007, 0.094, tint, -0.012);
    cyl(brush, 0.0045, 0.048, white, 0.055);
    bar(V(0, 0.085, 0), 0.012, 0.025, 0.01, tint, brush);
    for (let i = 0; i < 4; i++)
      bar(V(0.008, 0.076 + 0.006 * i, 0), 0.012, 0.005, 0.009, i === 0 ? tint : white, brush);
    for (let i = -5; i <= 5; i++) {
      const z = i * 0.014,
        depth = 0.0024 * Math.cos(i * 1.9);
      const strip = bar(V(depth, 0, z), 0.013, 0.113 - 0.003 * Math.abs(i), 0.0142, cloth, towel);
      strip.rotation.y = 0.16 * Math.sin(i * 1.9);
      for (const y of [-0.042, -0.035])
        bar(V(0.0065 + depth, y, z), 0.003, 0.003, 0.0143, tint, towel);
    }
    const fold = cyl(towel, 0.01, 0.152, cloth, 0.049);
    fold.rotation.x = PI / 2;
    return { cup, brush, towel, liquid, mug, stand, hook };
  });
  const stream = cyl(root, 0.006, 0.139, water);
  stream.name = "HD0.vanity.stream";
  stream.position.set(0.151, 0.9365, -5);
  const drops = Array.from({ length: 8 }, () =>
    add(root, new T.SphereGeometry(0.004, 7, 5), water, V()),
  );
  const foam = part("foam", "");
  for (let i = -2; i <= 2; i++)
    add(
      foam,
      new T.SphereGeometry(0.005 + 0.001 * Math.cos(i * 3), 9, 6),
      white,
      V(0, 0.002 * Math.cos(i * 2), i * 0.006),
    );
  const stool = buildStool(root, false);
  stool.rotation.y = PI / 2;
  stool.traverse((o) => {
    o.name = o.name.replace("HD0.meal.", "HD0.vanity.");
  });
  return { kits, stream, drops, foam, stool };
}
