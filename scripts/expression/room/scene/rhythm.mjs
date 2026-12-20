import { mealObservation } from "./meal.mjs";
import { teaBusy, teaLabels } from "./tea.mjs";
import { nightRole, nightLabel } from "./night-model.mjs";

// Room seconds, not wall time. This is a read model, not an agenda runner.
// All retained records are small enums and relative times, never content.
import { climateStep } from "./climate-model.mjs";
import { laundryStep } from "./laundry-model.mjs";
import { plantStep } from "./plant-state.mjs";
const labels = {
  climate: "调空调",
  laundry: "晾晒与家务",
  plant: "照顾植物",
  sleep: "睡觉",
  wash: "洗澡",
  groom: "洗漱",
  morning: "起床洗漱",
  bedtime: "睡前洗漱",
  water: "倒水",
  memo: "冰箱留言",
  tea: "泡茶",
  cook: "做饭",
  meal: "吃饭",
  dishes: "餐后清理",
  read: "读书",
  listen: "听歌",
  game: "玩游戏",
  tv: "看电视",
  web: "上网",
  window: "看窗外",
  nap: "小憩",
  idle: "休息",
  move: "走动",
  hug: "拥抱",
  carry: "带着书",
  pause: "放下物品",
  resume: "取回物品",
};
const washSteps = {
  change: "准备洗澡",
  test: "试水温",
  lather: "洗澡",
  shampoo: "洗头",
  rinse: "冲洗",
  dry: "擦干",
  dress: "收拾",
  turn: "换位置",
  helpMe: "一起洗澡",
  helpAstra: "一起洗澡",
};
const cupSteps = { take: "取杯子", sip: "喝水", pour: "接水", put: "放回杯子", give: "递水" };
const optionIds = new Set([
  "sleep",
  "wash",
  "groom",
  "plant",
  "climate",
  "laundry",
  "water",
  "read",
  "listen",
  "game",
  "tv",
  "web",
  "window",
  "nap",
  "idle",
]);
const historyLimit = 8;
const clock = (s) => Math.round(s.now * 1000) / 1000;
const init = (s) =>
  (s.rhythm ??= { actors: [0, 1].map(() => ({ current: null, recent: [], hint: null })) });
const goal = (id, snug = false) => ({ id, label: snug ? "抱着睡" : labels[id], kind: "requested" });

// Only an explicit producer can supply a tentative window. Replacing,
// expiring or reaching it does not perform, interrupt or resume a task.
export function setRhythmIntent(s, j, intent) {
  if (j !== 0 && j !== 1) return false;
  if (intent === null) {
    init(s).actors[j].hint = null;
    return true;
  }
  const { id, earliestIn = 0, latestIn = null } = intent ?? {};
  if (
    !optionIds.has(id) ||
    !Number.isFinite(earliestIn) ||
    earliestIn < 0 ||
    (latestIn !== null && (!Number.isFinite(latestIn) || latestIn <= earliestIn))
  )
    return false;
  init(s).actors[j].hint = {
    id,
    label: labels[id],
    kind: "tentative",
    from: s.now + earliestIn,
    until: latestIn === null ? null : s.now + latestIn,
  };
  return true;
}

function observation(s, j) {
  const air = s.climate?.job;
  if (air?.maker === j) return { id: "climate", phase: air.phase, label: climateStep(air) };
  const clothing = s.laundry?.job;
  if (clothing?.maker === j)
    return { id: "laundry", phase: clothing.phase, label: laundryStep(clothing) };
  const jobPlant = s.plants?.job;
  if (jobPlant?.maker === j)
    return { id: "plant", phase: jobPlant.phase, label: plantStep(jobPlant) };
  const dinner = mealObservation(s, j);
  if (dinner) return dinner;
  if (teaBusy(s)) {
    const v = s.tea;
    if (v.phase === "sip" && v.drink.includes(j)) return { id: "tea", phase: "sip", label: "喝茶" };
    if (v.phase !== "sip" && v.maker === j)
      return { id: "tea", phase: v.phase, label: v.stopped ? "停下泡茶" : teaLabels[v.phase] };
    if (v.phase === "offer" && v.guest === j) return { id: "tea", phase: "receive", label: "接茶" };
    if (v.phase === "sit" && v.guest === j) return { id: "tea", phase: "hold", label: "捧着茶" };
  }
  const night = nightRole(s, j),
    mate = nightRole(s, 1 - j),
    cup = s.objects?.job;
  const shared = s.activities?.shared,
    f = s.activities?.flow;
  const job = shared?.job?.actor === j ? shared.job : null;
  const owner = f?.actor === j ? f : null;
  const resumeId = job?.phase === "interlude" ? shared.id : owner?.auto ? owner.memo?.id : null;
  const snug =
    !!night?.snug &&
    night.snug === mate?.serial &&
    mate?.id === "sleep" &&
    !["leaving", "out", "water"].includes(mate.phase);
  if (cup?.actor === j && cup.kind === "memo")
    return { id: "memo", phase: cup.phase, label: cup.phase === "walk" ? "去冰箱" : "冰箱留言" };
  if (cup?.actor === j) {
    const label =
      cup.phase === "walk"
        ? { take: "去床头取杯", pour: "去厨房", put: "送回杯子" }[cup.kind]
        : null;
    const next = night?.phase === "water" ? goal("sleep", snug) : resumeId ? goal(resumeId) : null;
    return {
      id: "water",
      phase: cup.kind + ":" + cup.phase,
      label: label || cupSteps[cup.kind] || "倒水",
      next,
      serial: cup.serial,
    };
  }
  if (night) {
    const { id, phase, serial } = night;
    const current = phase === "doing";
    let label = nightLabel(night);
    if (id === "wash" && current) label = washSteps[night.wash?.step] || "洗澡";
    const hug = id === "sleep" && current && s.daily?.embrace?.phase === "hold";
    if (hug) label = "相拥入睡";
    const next =
      night.after && labels[night.after]
        ? goal(night.after, snug && night.after === "sleep")
        : phase === "water" || (snug && !current)
          ? goal("sleep", snug)
          : null;
    return {
      id,
      serial,
      phase: hug
        ? "embrace"
        : current && night.groom
          ? night.groom.step
          : current && night.wash
            ? night.wash.step
            : phase,
      label,
      next,
      elapsed: current ? night.time : null,
    };
  }
  if (owner) {
    const resume = ["fetching", "lifting", "returning"].includes(owner.phase);
    return {
      id: resume ? "resume" : "pause",
      phase: owner.phase,
      label: resume ? "取回物品" : "暂时放下",
      next: owner.auto && !resume ? goal("water") : resume ? goal(owner.memo.id) : null,
    };
  }
  if (job) {
    const joining = job.phase === "joining",
      water = job.kind === "break";
    return {
      id: "move",
      phase: job.phase,
      label: joining ? "去加入对方" : job.phase === "offering" ? "交接" : "暂时离开",
      next: joining ? goal(shared.id) : water ? goal("water") : null,
    };
  }
  const together = shared?.members.includes(j);
  const day = !shared?.day || together ? s.daily : null;
  if (day && !day.night) {
    const label = { going: "前往", settling: "准备", waiting: "等待投屏", leaving: "结束" }[
      day.phase
    ];
    return {
      id: day.id,
      serial: day.serial,
      phase: day.phase,
      label: day.phase === "waiting" ? label : (label ?? "") + labels[day.id],
      elapsed: day.phase === "doing" ? day.time : null,
    };
  }
  if (s.reading) return { id: "read", phase: s.reading.phase, label: "共读" };
  if (s.hug || s.nearPair) return { id: "hug", phase: "contact", label: "拥抱" };
  const actor = s.activities?.actors[j],
    seat = s.places?.roles[j],
    w = j ? s.a : s.p;
  const moving = !!(
    w.lift ||
    w.speed > 0.035 ||
    (seat && (seat.phase !== "idle" || seat.want !== seat.seat))
  );
  if (moving)
    return {
      id: actor?.book ? "carry" : "move",
      phase: "moving",
      label: actor?.book ? "带着书走动" : "走动",
      next: actor?.book ? goal("read") : null,
    };
  const id = together
    ? shared.id
    : actor?.task && actor.task !== "idle"
      ? actor.task
      : actor?.listening
        ? "listen"
        : j && !s.places && s.mode === "game"
          ? "game"
          : "idle";
  return {
    id,
    phase: "doing",
    label:
      id === "read" && together && shared.members.length === 2
        ? "共读"
        : id === "listen" && s.vinyl?.phase !== "playing"
          ? "等音乐"
          : (labels[id] ?? "休息"),
  };
}
function match(a, b) {
  return a && a.id === b.id && a.serial === b.serial;
}
export function observeRhythm(s) {
  const people = init(s).actors;
  for (const j of [0, 1]) {
    const a = people[j],
      seen = observation(s, j),
      cur = a.current;
    if (!match(cur, seen)) {
      if (cur && s.now - cur.since >= 0.25) {
        a.recent.push({ id: cur.id, label: labels[cur.id], from: cur.since, to: clock(s) });
        if (a.recent.length > historyLimit) a.recent.shift();
      }
      // On hot reload a sleep or other long session may predate this observer.
      const since = Math.max(0, s.now - (seen.elapsed ?? 0));
      a.current = { id: seen.id, serial: seen.serial, since: Math.round(since * 1000) / 1000 };
    }
    if (a.hint) {
      const expired = a.hint.until !== null && s.now + 1e-6 >= a.hint.until;
      const underway = seen.phase === "doing" || seen.elapsed != null || seen.id === "water";
      if (expired || (a.hint.id === seen.id && underway)) a.hint = null;
    }
  }
}
export function rhythmSnapshot(s) {
  const people = [0, 1].map((j) => {
    const a = s.rhythm?.actors[j],
      seen = observation(s, j);
    const elapsed = seen.elapsed ?? (match(a?.current, seen) ? s.now - a.current.since : 0);
    const hint = a?.hint;
    return {
      actor: j,
      id: seen.id,
      phase: seen.phase,
      label: seen.label,
      elapsed: Math.max(0, Math.floor(elapsed + 0.000001)),
      next: seen.next ?? null,
      tentative: hint && (hint.until === null || s.now < hint.until) ? { ...hint } : null,
      recent: a?.recent.map((x) => ({ ...x })) ?? [],
    };
  });
  return {
    roomSeconds: clock(s),
    speed: roomRate(s),
    manual: !!s.debugClock?.manual,
    seeking: !!s.debugClock?.seek,
    people,
  };
}

export const rates = Object.freeze([1, 2, 4, 8]);
export const roomRate = (s) => (rates.includes(s.debugClock?.rate) ? s.debugClock.rate : 1);
export function setRoomRate(s, rate) {
  if (!rates.includes(rate)) return false;
  s.debugClock = { rate, pinned: rate !== 1 || !!s.debugClock?.pinned };
  return true;
}
const marker = (s) =>
  (s.rehearsal ? s.rehearsal.status + s.rehearsal.index + ":" : "") +
  [0, 1]
    .map((j) => {
      const a = observation(s, j);
      return a.id + ":" + a.phase;
    })
    .join("/");
export function seekRhythm(s) {
  setRoomRate(s, 8);
  s.debugClock.seek = { marker: marker(s), limit: s.now + 60 };
}
export function stepsFor(s, input) {
  const manual = !!(input.x || input.z);
  if (manual && s.debugClock?.seek) setRoomRate(s, 1);
  if (s.debugClock) s.debugClock.manual = manual;
  return manual ? 1 : roomRate(s);
}
export function checkpoint(s) {
  observeRhythm(s);
  const target = s.debugClock?.seek;
  if (!target || (s.now + 1e-6 < target.limit && target.marker === marker(s))) return false;
  setRoomRate(s, 1);
  return true;
}
