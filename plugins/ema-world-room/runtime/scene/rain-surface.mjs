// The HD0 importer batches furniture by material. A single bounding sphere can
// cover the entire room. Skip runs of triangles in local space, then still use
// THREE for exact side, depth and face tests. No modification of render meshes.
import { Box3, BufferGeometry, Matrix4, Mesh, Vector3 } from "three";
const batches = new WeakMap();
function ranges(geometry) {
  const { position } = geometry.attributes,
    index = geometry.index;
  const count = index?.count ?? position?.count;
  if (
    !position ||
    count < 3072 ||
    geometry.morphAttributes.position ||
    geometry.drawRange.start !== 0 ||
    geometry.drawRange.count < count
  )
    return;
  const cache = batches.get(geometry);
  if (
    cache &&
    cache.position === position &&
    cache.pv === position.version &&
    cache.index === index &&
    cache.iv === index?.version &&
    cache.count === count
  )
    return cache;
  const parts = [],
    p = new Vector3();
  for (let first = 0; first < count; first += 192) {
    const box = new Box3();
    const end = Math.min(count, first + 192);
    for (let k = first; k < end; k++)
      box.expandByPoint(p.fromBufferAttribute(position, index ? index.getX(k) : k));
    parts.push({ first, count: end - first, box });
  }
  const view = new BufferGeometry().setAttribute("position", position).setIndex(index);
  const entry = {
    parts,
    position,
    index,
    pv: position.version,
    iv: index?.version,
    count,
    proxy: new Mesh(view, null),
  };
  batches.set(geometry, entry);
  return entry;
}
export function roomFaces(caster, room, hits) {
  const local = caster.ray.clone(),
    inv = new Matrix4();
  room.traverseVisible((o) => {
    if (!o.isMesh || !caster.layers.test(o.layers)) return;
    const batch = o.raycast === Mesh.prototype.raycast && !Array.isArray(o.material) && ranges(o.geometry);
    if (!batch) {
      o.raycast(caster, hits);
      return;
    }
    const { proxy, parts } = batch;
    local.copy(caster.ray).applyMatrix4(inv.copy(o.matrixWorld).invert());
    proxy.matrixWorld.copy(o.matrixWorld);
    proxy.material = o.material;
    const from = hits.length;
    for (const { first, count, box } of parts) {
      if (!local.intersectsBox(box)) continue;
      proxy.geometry.setDrawRange(first, count);
      proxy.raycast(caster, hits);
    }
    for (let i = from; i < hits.length; i++) hits[i].object = o;
    proxy.material = null;
  });
  return hits;
}
