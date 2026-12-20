// Shared by the scene and the character rig. Keep the renderer independent of
// the story contents, local storage, navigation and the turntable audio bank.
export const slots = { table: 11, tray: 3, night: 1, bin: 1 };
export const flat = (i) => i >= 3 && i <= 5;
export function locationOf(l, i) {
  if(l.bins.sofa?.includes(i))return "sofa";
  return Object.keys(slots).find((k) => l.bins[k].includes(i)) ?? "shelf";
}
export function stack(l, i) {
  const zone = locationOf(l, i);
  return zone === "shelf"
    ? flat(i)
      ? [5, 4, 3].filter((j) => (!l.spines || l.spines[j]) && locationOf(l, j) === "shelf")
      : [i]
    : zone === "table" && l.loans
      ? l.bins.table.filter((n) => !l.loans.includes(n))
      : l.bins[zone];
}

export const onStand = (r) =>
  !!r && (r.phase === "settle" ? r.time >= 1.12 : !["walk", "leave"].includes(r.phase));
