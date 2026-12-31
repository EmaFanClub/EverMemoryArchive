import * as T from "three";

// The supplied Curtains mesh batches three gathered panels into a single
// interleaved material. Use only a private working copy of the positions,
// normals and UVs. All other HD0 surfaces sharing the source buffer stay intact.
export function curtainMesh(source) {
  const original = source.geometry,
    geometry = new T.BufferGeometry();
  const count = original.attributes.position.count;
  const cache = {};
  for (const key of ["position", "normal", "uv"]) {
    const a = original.attributes[key],
      size = a.itemSize;
    const values = new Float32Array(count * size);
    for (let i = 0; i < count; i++) {
      values[i * size] = a.getX(i);
      values[i * size + 1] = a.getY(i);
      if (size === 3) values[i * 3 + 2] = a.getZ(i);
    }
    cache[key] = values;
    geometry.setAttribute(
      key,
      new T.BufferAttribute(values.slice(), size).setUsage(T.DynamicDrawUsage),
    );
  }
  if (original.index) geometry.setIndex(original.index.clone());
  const mat = source.material.clone();
  const mesh = new T.Mesh(geometry, mat);
  mesh.name = "HD0.drapery";
  mesh.frustumCulled = false;
  const { position, normal, uv } = geometry.attributes;
  const n = new T.Vector3();
  let last = "";
  function draw(v) {
    const { rail, hem } = v;
    const key = Math.round(rail * 1200) + ":" + Math.round(hem * 1200);
    if (key === last) return;
    last = key;
    for (let i = 0; i < count; i++) {
      const j = i * 3,
        x = cache.position[j],
        y = cache.position[j + 1],
        z = cache.position[j + 2];
      const east = z < -0.27,
        left = x < 2.8,
        axis = east ? 2 : 0;
      const h = Math.min(1, Math.max(0, (y - 0.02) / 2.36));
      const close = 1 - (hem + (rail - hem) * h * h);
      // Single balcony runner from behind the bed to the far jamb. The
      // two desk panels have separate tracks, meeting at the centre.
      const anchor = east ? -4.34 : left ? 0.045 : 5.55;
      // HD0's gathers are asymmetric: 600 mm beside the bed, 550/500
      // mm behind the desk. Allow a 15 mm overlap on the offset tracks.
      const span = east ? 0.6 : left ? 0.55 : 0.5,
        direction = east || left ? 1 : -1;
      const u = Math.max(0, Math.min(1, (((east ? z : x) - anchor) * direction) / span));
      const travel = east ? 3.61 : left ? 2.212 : 2.258;
      const extension = travel * close;
      const across = (east ? z : x) + direction * extension * u;
      const folds = 1 - 0.51 * close;
      const depth = east
        ? 5.517 + (x - 5.517) * folds + 0.041 * close
        : -0.12 + (z + 0.12) * folds + (left ? 0.01 : -0.005) * close;
      const drop = 0.009 * close * (1 - h) * Math.cos(u * 12 * Math.PI);
      position.setXYZ(i, east ? depth : across, y + drop, east ? across : depth);
      // Inverse transpose of the anisotropic unfold. Retain the original
      // seam normals instead of flattening the pleats with face normals.
      n.fromArray(cache.normal, j);
      n.setComponent(axis, (n.getComponent(axis) * folds) / (1 + extension / span));
      n.normalize();
      normal.setXYZ(i, n.x, n.y, n.z);
      uv.setXY(i, cache.uv[i * 2] + (direction * extension * u) / 0.3, cache.uv[i * 2 + 1]);
    }
    position.needsUpdate = normal.needsUpdate = uv.needsUpdate = true;
    geometry.computeBoundingSphere();
  }
  return {
    mesh,
    draw,
    dispose() {
      geometry.dispose();
      mat.dispose();
    },
  };
}
