// Render projection; keep edition and storage dependencies out of the rig.
export function deskGaming(s, j) {
  const r = s.places?.roles[j];
  const a = s.activities?.actors[j];
  return (
    r?.seat === "desk" &&
    !a?.book &&
    !(s.activities?.shared?.day && s.activities.shared.away === j) &&
    (s.daily?.id === "game" || a?.task === "game" || !!a?.playOnArrival)
  );
}
