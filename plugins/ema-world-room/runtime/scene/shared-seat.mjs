import { sockets } from "./places.mjs";
import { pair } from "./shared-model.mjs";

// Use the same easing for the spacing of the seated readers and the book.
// The approach gates stay fixed; both bodies return to the individual socket
// before the leaver stands up. No overlap with the resting pillow layer.
export function nudge(s, c, dt) {
  if (c.id !== "read") return;
  const together = pair(c);
  c.blend = together ? Math.min(1, c.blend + dt / 1.32) : Math.max(0, c.blend - dt / 1.18);
  if (
    c.place !== "bed" ||
    !s.places ||
    s.places.roles.some((r) => r.seat !== "bed" || r.phase !== "idle")
  )
    return;
  const d = 0.167 * c.blend * c.blend * (3 - 2 * c.blend);
  s.p.x = sockets.bed[0].pos[0] + d;
  s.a.x = sockets.bed[1].pos[0] - d;
}
