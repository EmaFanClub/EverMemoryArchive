import * as T from "three";

// The wick and wax surface are opaque parts of HD0. The stock static pass
// omits their glass shell; reunite it with the two pieces before moving them.
export function createCandle(holder, geometry) {
  const glass = new T.MeshPhongMaterial({
    color: 0xdbe6ff,
    opacity: 0.17,
    transparent: true,
    depthWrite: false,
    shininess: 84,
    specular: 0xffffff,
    side: T.DoubleSide,
  });
  const add = (shape, material, y = 0) => {
    const item = new T.Mesh(shape, material);
    item.position.y = y;
    item.renderOrder = material.transparent ? 3 : 0;
    holder.add(item);
    return item;
  };
  if (geometry) add(geometry, glass);
  const rim = glass.clone();
  rim.opacity = 0.62;
  for (const h of [-0.038, 0.04]) {
    const ring = add(new T.TorusGeometry(0.0331, 0.00086, 6, 32), rim, h);
    ring.rotation.x = Math.PI / 2;
  }
  add(
    new T.CylinderGeometry(0.0314, 0.0314, 0.047, 32),
    new T.MeshLambertMaterial({ color: 0xf8e5c3 }),
    -0.009,
  );
  const flame = add(
    new T.LatheGeometry(
      [
        [0, -0.009],
        [0.004, -0.007],
        [0.005, -0.003],
        [0.004, 0.002],
        [0.001, 0.009],
        [0, 0.015],
      ].map(([x, y]) => new T.Vector2(x, y)),
      14,
    ),
    new T.MeshBasicMaterial({ color: 0xffdf89 }),
    0.034,
  );
  const core = add(
    new T.SphereGeometry(0.0037, 12, 8),
    new T.MeshBasicMaterial({ color: 0xfff8d5 }),
    0.032,
  );
  const light = new T.PointLight(0xffab53, 0, 0.52, 2);
  holder.add(light);
  light.position.set(0, 0.069, 0);
  let halo;
  if (typeof document !== "undefined") {
    const c = document.createElement("canvas");
    c.width = c.height = 96;
    const ctx = c.getContext("2d"),
      g = ctx.createRadialGradient(48, 48, 0, 48, 48, 48);
    g.addColorStop(0, "#ffefd5");
    g.addColorStop(0.17, "#ffb14782");
    g.addColorStop(0.58, "#ff842118");
    g.addColorStop(1, "#ff601400");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 96, 96);
    halo = new T.Sprite(
      new T.SpriteMaterial({
        map: new T.CanvasTexture(c),
        transparent: true,
        opacity: 0.67,
        depthWrite: false,
        blending: T.AdditiveBlending,
      }),
    );
    halo.position.y = 0.036;
    halo.renderOrder = 4;
    holder.add(halo);
  }
  return (lit, t) => {
    flame.visible = core.visible = !!lit;
    if (halo) halo.visible = !!lit;
    if (!lit) {
      light.intensity = 0;
      return;
    }
    const flutter = 1 + 0.052 * Math.sin(t * 7.5) + 0.032 * Math.sin(t * 11.8);
    light.intensity = 0.029 * flutter;
    flame.scale.y = flutter;
    flame.rotation.z = 0.09 * Math.sin(t * 6.4) + 0.05 * Math.sin(t * 3.9);
    if (halo) halo.scale.setScalar(0.148 * flutter);
  };
}
