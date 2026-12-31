type Clock = { debugClock?: { rate: number; pinned?: boolean } };
type Take = { status: "running" | "manual" | "blocked" | "done"; advancing?: boolean };

export const rates = Object.freeze([1, 2, 4, 8]);
export function roomRate(s: Clock) {
  const rate = s.debugClock?.rate;
  return rate !== undefined && rates.includes(rate) ? rate : 1;
}

export function setRoomRate(s: Clock, rate: number) {
  if (!rates.includes(rate)) return false;
  s.debugClock = { rate, pinned: rate !== 1 || !!s.debugClock?.pinned };
  return true;
}

// A scripted beat uses the same actions as a person. It must not interrupt itself.
export function takeOver(s: Clock & { rehearsal?: Take }) {
  const t = s.rehearsal;
  if (!t || t.advancing || t.status !== "running") return;
  t.status = "manual";
  setRoomRate(s, 1);
}
