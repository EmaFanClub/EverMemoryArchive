// Washstand in HD0, in logical metres. The two steps extend towards -X.
// The clock is local to the person, not a schedule or a wall-clock alarm.
export const vanity = { x: 0.952, z: 5, yaw: -Math.PI / 2 };
export const routine = (kind) => kind === "morning" || kind === "bedtime";
export const washstand = { place: "洗手台", track: "groom" };
export const stages = [
  ["take", "拿牙刷和漱口杯", 1.65],
  ["fill", "接水", 2.25],
  ["brush", "刷牙", 6.4],
  ["rinse", "漱口", 3.35],
  ["put", "放回牙刷和杯子", 1.65],
  ["face", "捧水洗脸", 4.85],
  ["dry", "擦干脸", 3.85],
  ["tidy", "挂回毛巾", 1.25],
];
// Shared by the simulation, prop trajectories and observation panels.
let end = 0;
export const timing = Object.fromEntries(
  stages.map(([step, label, duration]) => {
    const start = end;
    end += duration;
    return [step, { start, end, duration, label }];
  }),
);
export const duration = end;
export function advanceGroom(a, dt) {
  const g = a.groom;
  a.time = Math.min(duration, a.time + dt);
  const key = stages.find(([id]) => timing[id].end > a.time)?.[0] ?? "tidy";
  g.step = key;
  const t = a.time - timing[key].start;
  g.flow =
    (key === "fill" && t >= 0.81 && t < 1.45) ||
    (key === "face" && ((t > 0.53 && t < 1.04) || (t > 2.54 && t < 3.05)));
  return a.time >= duration;
}
export function groomLabel(a) {
  if (a.phase === "waiting") return "等洗手台";
  if (a.phase === "going") return "去洗手台";
  if (a.phase === "settling") return "踩上脚凳";
  if (a.phase === "leaving") return "收好，下脚凳";
  if (a.phase === "out") return "离开洗手台";
  return (
    (a.groom.kind === "morning" ? "早起 · " : "睡前 · ") + (timing[a.groom.step]?.label ?? "洗漱")
  );
}
