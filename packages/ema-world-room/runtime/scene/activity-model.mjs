import { nightRole, nightSnapshot } from "./night-model.mjs";
import { readSource, sharedSnapshot } from "./shared-model.mjs";
export { deskGaming } from "./desk.mjs";
import { loadPaused } from "./paused-store.mjs";
import { appendSofa, pillowView, seatAllows } from "./sofa-activities.mjs";
import { deckAt } from "./floor.mjs";
// The catalogue describes what an activity occupies. The view is a projection,
// not a second state machine. Never put book text, media paths or rig refs in it.
export const categories = {
  rest: "休息",
  game: "游戏",
  reading: "阅读",
  music: "音乐",
  company: "陪伴",
  furnishing: "用品",
};
const spec = (category, label, layer, roles, channels) => ({
  category,
  label,
  layer,
  roles,
  channels,
});
const focus = (group, label, channels = []) =>
  spec(group, label, "focus", ["actor"], ["focus", ...channels]);
export const activityDefinitions = {
  sleep: spec("rest", "睡觉", "private", ["actor"], ["body", "eyes"]),
  groom: spec("rest", "洗漱", "private", ["actor"], ["body", "innerHand", "outerHand"]),
  wash: spec("rest", "洗澡", "private", ["actor"], ["body", "innerHand", "outerHand"]),
  idle: focus("rest", "放松"),
  game: focus("game", "玩游戏", ["gaze", "innerHand", "outerHand"]),
  read: focus("reading", "读书", ["gaze", "book", "outerHand"]),
  readAlong: spec("reading", "共读", "participation", ["actor"], ["focus", "gaze", "innerHand"]),
  carry: spec("reading", "带着书", "prop", ["actor"], ["book", "outerHand"]),
  listen: spec("music", "听歌", "attention", ["actor"], ["hearing"]),
  window: focus("rest", "看窗外", ["gaze"]),
  nap: focus("rest", "小憩", ["eyes"]),
  lean: spec("company", "靠在一起", "posture", ["left", "right"], ["distance", "spine"]),
  pillow: spec("company", "膝枕", "posture", ["host", "guest"], ["host.lap", "guest.body"]),
  stroke: spec("company", "摸摸头", "gesture", ["host", "guest"], ["host.innerHand", "guest.hair"]),
  record: spec("music", "唱机", "sound", [], ["room.turntable"]),
  cushion: spec("furnishing", "抱枕", "prop", ["actor"], ["cushion", "lap"]),
  support: spec("furnishing", "垫背", "prop", ["actor"], ["cushion", "back"]),
  throw: spec("furnishing", "搭毯", "cover", ["occupants"], ["throw"]),
};
export const tasks = Object.fromEntries(
  Object.entries(activityDefinitions)
    .filter(([, v]) => v.layer === "focus")
    .map(([id, v]) => [id, v.label]),
);

// Give planners concrete resource keys, not action-specific boolean flags.
// A seated reader can yield one hand; elsewhere an open book uses both.
function reservations(id, roles, fields, p) {
  const keys = [];
  for (const key of activityDefinitions[id].channels) {
    const [role, part] = key.split(".");
    if (role === "room" || key === "throw") keys.push(key === "throw" ? "room.throw" : key);
    else if (key === "book") keys.push("book:" + fields.volume);
    else if (key === "cushion") keys.push("cushion:" + fields.item);
    else if (part) keys.push("actor:" + roles[role] + "." + part);
    else for (const actor of Object.values(roles)) keys.push("actor:" + actor + "." + key);
  }
  if (id === "read" && p?.host !== roles.actor) keys.push("actor:" + roles.actor + ".innerHand");
  if (id === "groom" && fields.phase !== "waiting") keys.push("room.vanity");
  return keys;
}
// Retain the checkpoint internally until arrival. Once the actor reacquires
// it, neither the planner nor the UI should also report a second paused copy.
export function isSuspended(s, actor, entry) {
  const flow = s.activities?.flow;
  return !(
    flow?.actor === actor &&
    flow.memo.id === entry.id &&
    ["lifting", "returning"].includes(flow.phase)
  );
}
export function activeActivities(s) {
  const active = [],
    suspended = [],
    p = pillowView(s);
  function add(id, roles, fields = {}) {
    const { category, layer } = activityDefinitions[id];
    const resources = reservations(id, roles, fields, p);
    if (
      id === "read" &&
      s.activities?.shared?.id === "read" &&
      s.activities.shared.members.length === 2
    ) {
      const i = resources.indexOf("actor:" + roles.actor + ".outerHand");
      if (i >= 0) resources.splice(i, 1);
    }
    active.push({
      id,
      category,
      layer,
      roles,
      resources,
      ...fields,
    });
  }

  const locations = [0, 1].map((j) => placeOf(s, j));
  const night = nightSnapshot(s);
  appendSofa(s, add);
  for (const actor of [0, 1]) {
    const occupant = night?.people[actor];
    if (occupant && occupant.phase !== "water") {
      const { id, phase, elapsed } = occupant;
      const here = night.bed.includes(actor)
        ? "bed"
        : night.shower.includes(actor)
          ? "shower"
          : locations[actor];
      add(
        id,
        { actor },
        {
          place: here,
          phase,
          elapsed,
          ...(id === "groom"
            ? { step: occupant.step, routine: occupant.routine, flow: occupant.flow }
            : {}),
        },
      );
      continue;
    }
    const a = s.activities?.actors[actor] ?? s.sofa?.people[actor];
    if (!a) continue;
    const place = locations[actor],
      b = a.book;
    const support = actor === 1 && (s.house?.affection?.rest ?? a.bookRest);
    if (b && support?.k === 1) {
      // The original loan stays in the scene, not in her hands. Project
      // one pause, without persisting a second restorable copy of the book.
      suspended.push({ actor, id: "read", place: support.seat, since: support.since,
        volume: b.id, spread: b.page, resources: [] });
    } else if (b) {
      const carry = b.phase === "carry";
      add(
        carry ? "carry" : "read",
        { actor },
        { place, volume: b.id, spread: b.page, turning: !!b.newLines, phase: b.phase },
      );
    } else if (readSource(s, actor) !== actor) {
      add("readAlong", { actor }, { place, holder: readSource(s, actor) });
    } else if (a.task !== "idle" || s.places?.roles[actor]?.seat) add(a.task, { actor }, { place });
    if (a.listening && s.vinyl?.phase === "playing" && a.task !== "nap")
      add("listen", { actor }, { place });
  }
  const v = s.vinyl;
  if (v?.request || v?.phase === "playing")
    add("record", {}, { disc: v.selected, side: v.side, phase: v.phase });

  for (const actor of [0, 1])
    for (const entry of s.activities?.actors[actor]?.paused ?? [])
      if (isSuspended(s, actor, entry) &&
          !suspended.some(a => a.actor === actor && a.id === "read" &&
            entry.id === a.id && entry.summary.volume === a.volume))
        suspended.push({
          actor,
          id: entry.id,
          place: entry.anchor.seat || "floor",
          since: entry.since,
          resources: [],
          ...entry.summary,
        });
  const job = s.activities?.flow;
  const visit = s.activities?.shared?.job;
  const transition = job
    ? {
        actor: job.actor,
        id: job.memo.id,
        phase: job.phase,
        interlude: job.interlude || null,
        returning: job.auto || job.phase === "returning",
      }
    : visit
      ? {
          id: s.activities.shared.id,
          actor: visit.actor,
          phase: visit.phase,
          interlude: visit.phase === "interlude" ? visit.interlude : null,
          returning: visit.phase === "joining",
        }
      : null;
  return {
    version: 2,
    locations,
    active,
    suspended,
    transition,
    shared: sharedSnapshot(s),
    ...(night ? { night } : {}),
  };
}

// Locations supply capabilities. Activity lifetime and item identity belong
// to an actor, even between destinations or when there is no active route.
export const placeLabels = {
  sofa: "沙发",
  desk: "书桌",
  bed: "床上",
  shower: "淋浴间",
  vanity: "洗手台",
  moving: "路上",
  floor: "房间",
  balcony: "阳台",
};
export function placeOf(s, j) {
  const r = s.places?.roles[j],
    w = j ? s.a : s.p;
  if (w.lift || (r && (r.phase !== "idle" || r.want !== r.seat))) return "moving";
  if (r?.seat) return r.seat;
  const role = nightRole(s, j);
  if (role?.groom && role.k > 0) return "vanity";
  if (role?.id === "wash" && role.k > 0) return "shower";
  if (!r && j === 1 && ["game", "wait", "notice"].includes(s.mode)) return "desk";
  if (w.speed > 0.035 || (j === 1 && ["rise", "sit", "return", "approach"].includes(s.mode)))
    return "moving";
  if (deckAt(w.x, w.z) === 0) return "bed";
  return w.x > 5.79 && w.z < 4.5 ? "balcony" : "floor";
}
// A support can enable extra activities, but it never chooses one for us.
const supportedFocus = { sofa: ["window", "nap"], desk: ["game"] };
export function canFocus(s, j, task) {
  if (!Object.hasOwn(tasks, task)) return false;
  const place = placeOf(s, j);
  if (place === "moving") return task === "idle";
  if (!["idle", "read"].includes(task) && !supportedFocus[place]?.includes(task)) return false;
  if (task === "game" && s.activities?.actors[j]?.book) return false;
  return place !== "sofa" || seatAllows(s.sofa, j, task);
}

export function actors(s) {
  if (!s.activities) {
    // Migrate a live tab once. Do not copy the book, seek, or re-borrow it.
    const paused = s.rehearsal ? [[], []] : loadPaused();
    const people = [0, 1].map((j) => {
      const old = s.sofa?.people[j];
      const item = {
        task:
          !paused[j].length && placeOf(s, j) === "desk" && !old?.book
            ? "game"
            : (old?.task ?? "idle"),
        listening: !!old?.listening,
        book: old?.book ?? null,
        still: 1,
        paused: paused[j],
      };
      if (old) {
        delete old.book;
        delete old.listening;
        delete old.task;
      }
      return item;
    });
    s.activities = { actors: people, note: "", until: 0 };
  }
  for (const a of s.activities.actors) a.paused ??= [];
  return s.activities.actors;
}
