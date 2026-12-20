// This adapter owns local supports, not a person's book, music or focus.
export function pillowView(s) {
  const p = s.sofa?.pillow;
  if (!p) return null;
  const h = s.touches?.pat ?? s.pat;
  const phase =
    p.next !== p.guest ? "rising" : p.k === 1 ? "resting" : p.k > 0 ? "lowering" : "waiting";
  return {
    guest: p.guest,
    host: 1 - p.guest,
    next: p.next,
    phase,
    stroke: h?.context === "pillow" && !h.cancelled ? h.mode : null,
  };
}

// Both the UI and command dispatch use these guards. In particular a reader
// needs only the *outside* hand here; the other hand is available for a pat.
export function seatAllows(f, j, task) {
  if (!f) return true;
  const p = f.pillow;
  if (p?.guest === j) return false;
  if (p && task === "nap") return false;
  if (task === "read" && f.pads.some((a) => a.who === j && a.at === "lap")) return false;
  return true;
}

export function appendSofa(s, add) {
  const f = s.sofa;
  if (!f) return;
  const p = pillowView(s);
  if (p) add("pillow", { host: p.host, guest: p.guest }, { phase: p.phase, next: p.next });
  else if (f?.requested || f?.near) {
    const [left, right] = s.places?.roles[0]?.slot === 1 ? [1, 0] : [0, 1];
    add(
      "lean",
      { left, right },
      { phase: f.lean === 1 ? "resting" : f.requested ? "approach" : "apart" },
    );
  }
  const covered = [];
  for (const actor of [0, 1]) {
    if (s.places?.roles[actor].seat !== "sofa") continue;
    const a = f.people[actor];
    const pad = f.pads.find((c) => c.who === actor);
    if (pad) add(pad.at === "lap" ? "cushion" : "support", { actor }, { item: pad.id });
    if (f.pillow?.k > 0 ? p.guest === actor : a.cover) covered.push(actor);
  }
  if (covered.length) add("throw", { occupants: covered });
  if (p?.stroke) add("stroke", { host: p.host, guest: p.guest }, { mode: p.stroke });
}
