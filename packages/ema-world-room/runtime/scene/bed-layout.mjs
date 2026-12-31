// HD0 mattress, in scene coordinates (m). The same body keeps the same
// side when it sits, reclines, checks the phone or gets up. Only the
// sleeping pose moves inward; sitting is never a paired contact.
export const bedCenter = 4.696;
export const berths = [1, -1].map(side => {
  const seatX = bedCenter + side * .344;
  const x = bedCenter + side * .125, z = 3.44;
  return {
    seat: { gate: [seatX, 3.28], pos: [seatX, 3.62], face: 0, start: 0, span: 2.04 },
    hip: [x, z],
    // Reuse the walk solver's expanded obstacle convention. This includes
    // feet and head, not just the point on the pillow used by an idle seat.
    body: [x - .35, z - .73, x + .35, z + .86, "睡着的人"],
  };
});


// A live update can put someone inside the new margin. Lead them out
// on their own side first. Never route across the sleeper to a nearer goal.
export function exitBerth([x, z], berth) {
  const [cx, cz] = berth.hip;
  const side = x < cx ? -1 : 1;
  const lateral = [cx + side * .422, z];
  const foot = [x, berth.body[1] - .024];
  return z < cz && z - foot[1] < Math.abs(lateral[0] - x) ? foot : lateral;
}
