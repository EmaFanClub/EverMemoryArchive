// The ray has already stopped on the visible triangle. Coordinates match
// floor.mjs (+depth = -world.z). Never project an invisible screen hotspot.
export type Station =
  | "desk"
  | "screen"
  | "bed"
  | "bedside"
  | "television"
  | "table"
  | "kitchen"
  | "fridge"
  | "basin"
  | "shower"
  | "window"
  | "balcony"
  | "linen";
type Surface = { x: number; y: number; z: number };
export function stationAt(p: Surface, material = ""): Station | undefined {
  const { x, y } = p,
    z = -p.z;
  const box = (l: number, t: number, r: number, b: number, lo: number, hi: number) =>
    x >= l && x <= r && z >= t && z <= b && y >= lo && y <= hi;
  if (!Number.isFinite(x + y + z) || /wall|plaster|ceiling/i.test(material)) return;
  if (box(3.96, 2.29, 5.59, 4.355, 0.12, 0.99)) return "bed";
  if (box(3.47, 3.93, 3.89, 4.355, 0.06, 0.59)) return "bedside";
  if (box(3.27, 0.135, 4.96, 0.807, 0.09, 1.39)) return y > 0.755 ? "screen" : "desk";
  if (box(3.65, 0.808, 5.09, 1.62, 0.165, 1.17)) return "desk";
  if (box(0.025, 1.09, 0.46, 2.91, 0.15, 1.53)) return "television";
  if (box(1.17, 1.53, 1.73, 2.47, 0.14, 0.63)) return "table";
  if (box(2.445, 6.05, 4.51, 6.799, 0.09, 2.17)) return x < 3.086 ? "fridge" : "kitchen";
  if (box(0.005, 4.57, 0.5, 5.43, 0.19, 1.94)) return "basin";
  if (box(-0.005, 5.674, 0.99, 6.816, -0.006, 2.13)) return "shower";
  // The wardrobe is storage, not a laundry station. Only the garment,
  // linen and balcony rail meshes (pickHome) provide laundry targets.
  if (box(5.82, 0, 7.15, 4.46, -0.2, 0.013)) return "balcony";
  if (
    box(0.02, -0.025, 5.56, 0.129, 0.19, 2.41) ||
    (box(5.455, 0.08, 5.81, 4.34, 0.15, 2.37) && (x > 5.59 || /curtain|blind/i.test(material)))
  )
    return "window";
  return undefined;
}
// Transparent balcony panes may not supply a normal opaque triangle. Only
// resolve real glass/curtain triangles *in front* of the first opaque surface.
export function paneAt(p: Surface, material: string) {
  return /glass|curtain|window|blind/i.test(material) && stationAt(p, material) === "window";
}
