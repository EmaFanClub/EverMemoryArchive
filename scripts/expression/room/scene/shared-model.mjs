// A session outlives individual visits. All persistent references are room-local
// identifiers, never a second book, audio transport, video track or game save.
export const companyKinds = {
  read: { label: "共读", places: ["sofa", "bed"], join: "加入共读", link: "一起看这本" },
  game: { label: "一起玩游戏", places: ["desk"], join: "加入游戏", link: "一起玩游戏" },
  window: { label: "一起看窗外", places: ["sofa"], join: "一起看窗外", link: "一起看窗外" },
  listen: {
    label: "一起听歌",
    places: ["sofa", "bed", "desk"],
    join: "一起听歌",
    link: "一起听歌",
  },
  tv: { label: "一起看电视", places: ["sofa"], day: true },
  web: { label: "一起上网", places: ["desk"], day: true },
};
export function openDay(day) {
  return (
    day &&
    (day.lounge || ["tv", "web", "game"].includes(day.id)) &&
    ["doing", "waiting"].includes(day.phase)
  );
}
export function member(c, j) {
  return !!c?.members.includes(j);
}
export function pair(c) {
  return c?.members.length === 2;
}
export function readSource(s, j) {
  const c = s.activities?.shared;
  return c?.id === "read" && member(c, j) ? c.owner : j;
}
export function currentBook(s, j) {
  return s.activities?.actors[readSource(s, j)]?.book;
}
export function sharedSnapshot(s) {
  const c = s.activities?.shared;
  if (!c) return null;
  const b = c.id === "read" ? currentBook(s, c.owner) : null;
  const job = c.job;
  const target = b
    ? { volume: b.id, spread: b.page, turning: !!b.newLines }
    : c.id === "game"
      ? { world: s.atlas?.index ?? 0 }
      : c.id === "listen"
        ? { disc: s.vinyl?.selected ?? null }
        : {};
  return {
    id: c.id,
    serial: c.serial,
    owner: c.owner,
    place: c.place,
    members: [...c.members],
    away: c.away,
    phase: job?.phase ?? (pair(c) ? "together" : "solo"),
    actor: job?.actor ?? null,
    participants: [0, 1].map((j) => ({
      actor: j,
      state: member(c, j)
        ? "present"
        : job?.actor === j && job.phase === "joining"
          ? "joining"
          : "away",
    })),
    ...target,
  };
}

// Keep the dock label and B shortcut in sync, including after a hot reload.
export function sharedBookKey(s) {
  const c = s.activities?.shared;
  if (c?.id !== "read") return null;
  if (c.job) return { label: "停下", cmd: "activity:cancel:" + c.job.actor };
  if (c.away != null)
    return { label: c.away ? "请她回来" : "重新加入", cmd: "activity:rejoin:" + c.away };
  return { label: "暂离", cmd: "activity:leave:0" };
}
