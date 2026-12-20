// One-way migration for an open tab from the old local rehearsal.
// Do not restore its timer, choose another activity or touch any manual destination.
export function retireRoutine(s) {
  const h = s.routine;
  if (!h) return;
  if (h.phase === "going" && !h.manual) {
    const dest = { play: "Desk", book: "Sofa", rest: "Sofa", rain: "Balcony" }[h.activity];
    const f = s.places,
      a = f?.roles[1];
    if (dest && s.placeQueue) s.placeQueue = s.placeQueue.filter((x) => x !== "her" + dest);
    if (a && !f.after && dest && a.want?.toLowerCase() === dest.toLowerCase()) {
      if (a.phase === "walk" || a.phase === "clear") a.reroute = true;
      a.want = a.phase === "in" ? a.site : a.phase === "out" ? "" : a.seat;
    }
  }
  delete s.routine;
  delete s.soloLeaf;
}
