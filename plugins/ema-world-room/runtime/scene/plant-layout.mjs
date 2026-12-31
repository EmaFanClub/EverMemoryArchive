// Logical metres (x,z) for walking. Geometry contacts use Three's (x,y,-z).
// One entry per measured soil disc, including the two above floor level.
export const plots = [
  {
    id: "living",
    where: "客厅",
    name: "龟背竹",
    mark: "LeafWindow",
    stand: [0.965, 0.593],
    exit: [1.52, 0.86],
    aim: -Math.PI / 2,
    soil: [0.5, 0.39, -0.48],
    radius: 0.213,
    water: [0.658, 0.39, -0.511],
    leaf: [0.883, 0.858, -0.728],
    hand: 1,
    dose: 180,
    hours: 26,
  },
  {
    id: "balcony",
    where: "阳台",
    name: "龟背竹",
    mark: "LeafOutside",
    stand: [6.816, 0.926],
    exit: [6.75, 1.48],
    aim: 0,
    soil: [6.8, 0.24, -0.35],
    radius: 0.213,
    water: [6.806, 0.24, -0.516],
    leaf: [6.697, 0.735, -0.881],
    hand: 1,
    dose: 150,
    hours: 18,
  },
  {
    id: "desk",
    where: "书桌",
    name: "多肉",
    mark: "LeafDesk",
    stand: [3.308, 0.942],
    exit: [3.36, 1.956],
    aim: 0,
    soil: [3.4, 0.778, -0.42],
    radius: 0.044,
    water: [3.426, 0.778, -0.44],
    leaf: [3.383, 0.801, -0.462],
    hand: 0,
    dose: 22,
    hours: 82,
    wand: true,
  },
  {
    id: "shelf",
    where: "书架",
    name: "绿萝",
    mark: "LeafShelf",
    stand: [0.704, 3.496],
    exit: [1.45, 3.165],
    aim: -Math.PI / 2,
    soil: [0.17, 1.638, -3.6],
    radius: 0.053,
    water: [0.196, 1.638, -3.62],
    leaf: [0.332, 1.44, -3.575],
    hand: 1,
    dose: 45,
    hours: 32,
    wand: true,
  },
];
export const potFor = (id) => plots.find((p) => p.id === id);
const mark = (label, at) => ({ label, internal: true, p: [at, at] });
export const plantMarks = {
  CanStand: mark("阳台水壶", [6.44, 0.749]),
  CanAway: mark("阳台过道", [6.43, 1.946]),
  PlantTap: mark("浇水壶接水", [3.38, 5.68]),
};
for (const p of plots) {
  plantMarks[p.mark] = mark(p.where + p.name, p.stand);
  plantMarks[p.mark + "Out"] = mark(p.where + "盆栽旁", p.exit);
}
export const spans = { test: 3.2, wipe: 4.4, lift: 2.15, fill: 4.42, pour: 4.68, park: 2.15 };
export const capacity = 420;
export const moistureAt = 0.45;
export const cycle = { tapOn: 1.18, tapOff: 3.27, spoutOn: 1.41, spoutOff: 3.22 };
