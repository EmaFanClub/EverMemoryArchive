import { actors } from "./activity-model.mjs";
import { interact, switchInteractionMode, stopInteraction } from "./touch.mjs";

const patName = (j) => (j ? "patHer" : "patMe");
const pat = (s) => s.touches?.pat ?? s.pat;
export function requestPillow(s, guest) {
  const f = s.sofa;
  f.requested = false;
  if (f.pillow) f.pillow.next = guest;
  else f.pillow = { guest, next: guest, k: 0, prepared: false };
}
export function sitUp(f) {
  if (f.pillow) f.pillow.next = -1;
}
export function patPillow(s, guest, mode) {
  const p = s.sofa.pillow;
  if (!p || p.guest !== guest || p.next !== guest || p.k !== 1) return false;
  const cmd = patName(guest);
  if (mode === "stop") return stopInteraction(s, cmd);
  if (!["once", "stay", "still"].includes(mode)) return false;
  const h = pat(s);
  if (h && !h.cancelled && h.command === cmd) {
    if (mode === "once") return stopInteraction(s, cmd);
    return switchInteractionMode(s, mode, cmd);
  }
  return interact(s, cmd, mode);
}

// Always release in reverse: palm -> head -> hips -> walking gate. Swapping
// occupations is a return and a second approach, never a mirrored jump.
export function tickPillow(s, dt, both, move) {
  const f = s.sofa,
    p = f.pillow;
  if (!p) return;
  const queued = s.placeQueue?.includes("togetherSofa");
  if (s.daily || s.reading || (!queued && !s.places?.roles.every((r) => r.want === "sofa")))
    sitUp(f);
  const guest = actors(s)[p.guest],
    host = actors(s)[1 - p.guest];
  if (p.next !== p.guest) {
    const h = pat(s);
    if (h?.context === "pillow") {
      if (!h.cancelled) stopInteraction(s, h.command);
      return;
    }
    if (p.prepared && guest.task === "nap") guest.task = "idle";
    p.k = Math.max(0, p.k - dt / 2.06);
    if (!p.k) {
      f.pillow = null;
      if (p.next >= 0) requestPillow(s, p.next);
    }
    return;
  }
  if (!both || f.near || f.lean || (s.pat && !p.k)) return;
  if (!p.prepared) {
    if (f.pads.some((item) => item.t < 1) || guest.book?.newLines) return;
    // A book that was in the guest's hands returns to the table with its
    // place saved; the seated reader's book is never put down.
    guest.task = "idle";
    guest.listening = false;
    if (host.task === "nap") host.task = "idle";
    for (const item of f.pads)
      if (item.who === p.guest || item.at === "lap") move(item, -1, "home");
    p.prepared = true;
  }
  if (guest.book || f.pads.some((item) => item.t < 1)) return;
  p.k = Math.min(1, p.k + dt / 2.84);
  if (p.k > 0.67) guest.task = "nap";
}
