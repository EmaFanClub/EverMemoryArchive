import { catalog, editions, spreadCount } from "./editions.mjs";

// Durable checkpoints only. No paths, in-flight trips, gestures, book text,
// player input, or implicit restart after refresh. Rebuild from a whitelist.
const legacy = "hd0.activity.pauses.v1";
const key = catalog ? "hd0.activity.pauses.print." + catalog : legacy;
function decode(record) {
  const { id, anchor, summary } = record ?? {};
  if (!["read", "window", "nap", "listen", "game"].includes(id)) return;
  if (!["", "bed", "desk", "sofa"].includes(anchor?.seat) || ![0, 1].includes(anchor.slot)) return;
  const data = { id, anchor: { seat: anchor.seat, slot: anchor.slot }, summary: {}, since: 0 };
  if (id === "read") {
    const { volume, spread, version } = summary ?? {};
    if (
      !Number.isInteger(volume) ||
      !editions[volume] ||
      editions[volume].version !== version ||
      !Number.isInteger(spread) ||
      spread < 0 ||
      spread >= spreadCount(volume)
    )
      return;
    data.summary = { volume, spread, version };
  } else if (id === "game") {
    if (
      anchor.seat !== "desk" ||
      !Number.isInteger(summary?.world) ||
      summary.world < 0 ||
      summary.world > 2
    )
      return;
    data.summary = { world: summary.world };
  } else if (id !== "listen" && anchor.seat !== "sofa") return;
  return data;
}
export function loadPaused() {
  let saved;
  try {
    saved = JSON.parse(globalThis.localStorage?.getItem(key) ?? globalThis.localStorage?.getItem(legacy) ?? "null");
  } catch {}
  return [0, 1].map((j) => {
    const items = saved?.actors?.[j],
      result = [];
    if (Array.isArray(items))
      for (const value of items.slice(0, 5)) {
        const m = decode(value);
        if (m && !result.some((item) => item.id === m.id)) result.push(m);
      }
    return result;
  });
}
export function savePaused(s) {
  if (s.rehearsal) return;
  try {
    const actors = s.activities.actors.map((a) => a.paused.map(decode).filter(Boolean));
    globalThis.localStorage?.setItem(key, JSON.stringify({ actors }));
  } catch {
    s.activities.volatile = true;
  }
}
