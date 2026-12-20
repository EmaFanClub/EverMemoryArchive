// The HD0 cabinet and the bottom shelf both contain fixed record stacks.
// A stack opens the catalogue; only a movable jacket has a real album id.
export function recordStack(hit) {
  const {object, point:{x,y,z}} = hit;
  const mat = Array.isArray(object.material) ? object.material[hit.face?.materialIndex] : object.material;
  if (mat?.name === "M_Records") return true;
  if (mat?.name !== "M_Paper" || x < 0 || x > .391) return false;
  return (y >= .019 && y <= .336 && z >= -3.35 && z <= -3.02) ||
    (y >= .101 && y <= .418 && z >= -2.286 && z <= -1.702) ||
    (y >= .449 && y <= .46 && z >= -2.499 && z <= -2.163);
}
