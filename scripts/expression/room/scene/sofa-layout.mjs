// Metres in room coordinates; the rig looks down the negative Z axis.
// Walk-up gates never slide. Only seated people move towards the centre.
export const seatZ = [1.755, 2.373];
export const sofaClaimed = (r) => !!r && (
  r.want === "sofa" || r.seat === "sofa" || (r.site === "sofa" && r.phase !== "idle")
);
const closeGap = 0.264;
const travel = (seatZ[1] - seatZ[0] - closeGap) / 2;
export const seatedZ = (slot, near) => seatZ[slot] + (slot ? -travel : travel) * near;
