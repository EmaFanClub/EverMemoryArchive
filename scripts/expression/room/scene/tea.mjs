// A single requested round. No clock, presence change or incoming message
// can start one. State is data only: it survives live pose/logic reloads.
import { actors } from "./activity-model.mjs";
import { walks } from "./goals.mjs";
import {
  teaBusy,
  seat,
  seated,
  readerBusy,
  seatGuest,
  startRound,
  settleGuest,
  next,
  person,
  blocked,
  route,
  cancelTrip,
  arrived,
} from "./service.mjs";
export { teaBusy };
import { personalIntent } from "./personal.mjs";

export const teaNames = ["我", "Astra"];
export const teaLabels = {
  seat: "等另一位在沙发坐好",
  kitchen: "去厨房取壶",
  fill: "壶里接水",
  heat: "等水烧开",
  bench: "移到茶杯旁",
  leaves: "放进两包茶叶",
  first: "冲第一杯",
  second: "冲第二杯",
  steep: "等茶叶舒展",
  lift: "端起两杯茶",
  carry: "把茶端到沙发",
  offer: "把一杯递到手里",
  sit: "坐到旁边",
  sip: "一起喝茶",
  served: "茶杯在沙发旁",
};
const portion = 150,
  sipSize = 50;
const progress = (v, start, end) => Math.min(1, Math.max(0, (v - start) / (end - start)));
const phaseLabel = (v) =>
  v.phase === "sip" && v.drink.length === 1 ? teaNames[v.drink[0]] + "喝茶" : teaLabels[v.phase];
export function teaLabel(s) {
  const v = s.tea;
  if (s.teaNotice?.until > s.now) return s.teaNotice.text;
  if (!teaBusy(s)) return "";
  if (v.stopped) return "泡茶已暂停 · " + v.stopped;
  if (v.phase === "sip") return phaseLabel(v);
  return teaNames[v.maker] + " · " + phaseLabel(v);
}
export function teaSnapshot(s) {
  const v = s.tea;
  if (!v) return null;
  return {
    phase: v.phase,
    maker: v.maker,
    guest: v.guest,
    stopped: v.stopped,
    delivered: v.delivered,
    kettle: {
      ml: v.ml,
      celsius: Math.round(v.temp),
      heating: v.heating,
      flow: v.flow,
      onBase: v.onBase,
    },
    cups: v.cups.map((c) => ({ ...c, celsius: Math.round(c.celsius) })),
    label: phaseLabel(v),
  };
}
function warn(s, text) {
  s.teaNotice = { text, until: s.now + 3.5 };
  return true;
}
function start(s, maker, read) {
  if (s.tea) return warn(s, "还有一壶茶，先收起茶具");
  if (blocked(s)) return warn(s, "等走稳、放下手里的东西，再泡茶");
  const a = actors(s),
    guest = 1 - maker;
  if (a[maker].book) return warn(s, teaNames[maker] + "还拿着书，先放下再取壶");
  if (a[guest].task === "nap" || a[maker].task === "nap") return warn(s, "先等人睡醒");
  const v = (s.tea = {
    phase: "kitchen",
    t: 0,
    maker,
    guest,
    read,
    delivered: false,
    stopped: "",
    onBase: true,
    temp: 22,
    ml: 0,
    flow: false,
    heating: false,
    drink: [],
    cups: [],
    repeat: false,
  });
  s.teaNotice = null;
  v.cups = [0, 1].map((slot) => ({
    slot,
    owner: null,
    ml: 0,
    drank: 0,
    celsius: 22,
    at: "bench",
    bag: false,
  }));
  startRound(s, v, "TeaTap");
  return true;
}
function stop(s, why) {
  const v = s.tea;
  v.heating = false;
  v.flow = false;
  v.stopped = why;
  cancelTrip(s, v);
}
function clear(s) {
  // Explicit operator reset. This is not an autonomous washing action.
  if (teaBusy(s) && !s.tea.stopped) stop(s, "已关水断热");
  s.tea = null;
  s.teaNotice = null;
}
export function teaIntent(s, cmd) {
  const v = s.tea;
  if (cmd.startsWith("tea:")) {
    const m = /^tea:(brew|read):([01])$/.exec(cmd);
    if (m) return start(s, +m[2], m[1] === "read");
    if (!v) return true;
    s.teaNotice = null;
    if (cmd === "tea:clear") {
      clear(s);
      return true;
    }
    if (v.stopped && cmd === "tea:resume") {
      v.stopped = "";
      if (v.phase === "seat") startRound(s, v, "TeaTap");
      else {
        if (v.slot == null) seatGuest(s, v);
        if (["kitchen", "bench", "carry", "sit"].includes(v.phase))
          route(s, v, v.phase, v.destination);
      }
      return true;
    }
    if (cmd === "tea:pause" && teaBusy(s) && !v.stopped) {
      stop(s, "已关水断热");
      return true;
    }
    const again = /^tea:sip:(0|1|both)$/.exec(cmd);
    if (again && v.phase === "served") {
      const people = again[1] === "both" ? [0, 1] : [+again[1]];
      if (s.sofa?.near) return warn(s, "先分开坐，回到各自杯子旁");
      if (
        blocked(s) ||
        people.some((j) => !seated(s, j) || readerBusy(s, j) || actors(s)[j].task === "nap")
      )
        return warn(s, "等坐稳、翻完这一页，再端杯子");
      if (
        people.some(
          (j) => !v.cups.some((c) => c.owner === j && c.ml > 0 && seat(s, j).slot === c.slot),
        )
      )
        return warn(s, "杯子空了，或不在原来的座位旁");
      v.repeat = true;
      v.drink = people;
      next(v, "sip");
      for (const c of v.cups) if (people.includes(c.owner)) c.at = "reach";
    }
    return true;
  }
  if (!teaBusy(s)) return false;
  if (cmd === "release" || cmd === "prop:cancel") {
    if (v.phase === "sip") {
      for (const c of v.cups) {
        c.at = "rest";
        delete c.tasted;
      }
      v.drink = [];
      v.stopped = "";
      next(v, "served");
    } else if (!v.onBase || v.cups.some((c) => c.at === "maker" || c.at === "hand")) {
      if (!v.stopped) stop(s, "已停下，茶具还在手上");
    } else clear(s);
    return true;
  }
  if (/^(?:activity|sofa):(prev|next|pin|ribbon|listen):[01]$/.test(cmd)) {
    const j = +cmd.at(-1);
    if (
      (j === v.guest && !v.delivered && v.phase !== "offer") ||
      (v.phase === "sip" && !v.drink.includes(j))
    )
      return false;
    return warn(s, "手里端着热茶，先放稳再翻页");
  }
  if (/^prop:(lamp|night):[01]$/.test(cmd)) return false;
  return true;
}
export function tickTea(s, dt) {
  const v = s.tea;
  if (!v) return;
  for (const cup of v.cups)
    if (cup.ml && cup.celsius > 22) {
      // Fast demo infusion; the finished cups keep cooling while the room runs.
      const rate = v.phase === "steep" ? 0.103 : 0.0038;
      cup.celsius = 22 + (cup.celsius - 22) * Math.exp(-rate * dt);
    }
  if (!teaBusy(s) || v.stopped) return;
  const { maker: h, guest: j, phase: p } = v;
  if (p === "seat") return startRound(s, v, "TeaTap"); // Adopt an older in-flight round.
  if (p !== "sip" && settleGuest(s, v, dt, stop) && v.read && !actors(s)[j].book) {
    personalIntent(s, "activity:task:" + j + ":read", () => {});
    if (!actors(s)[j].book) {
      clear(s);
      warn(s, "没有空闲的书，先选一本或只泡茶");
      return;
    }
  }
  if (v.stopped) return;
  if (["fill", "heat", "leaves", "first", "second", "steep", "lift", "offer"].includes(p)) {
    const [x, z] = walks[v.destination].p[h],
      w = person(s, h);
    if (Math.hypot(w.x - x, w.z - z) > 0.04) return stop(s, "离开了操作位置");
  }
  v.t += dt;
  const t = v.t;
  if (p === "kitchen" || p === "bench" || p === "carry" || p === "sit") {
    if (!arrived(s, v, dt, stop)) return;
    if (p === "carry" && readerBusy(s, j)) return;
    if (p === "sit") {
      cancelTrip(s, v);
      // Delivering tea in response to chat is not permission to make
      // the visitor take a sip, turn a page, or put down their book.
      if (v.offerOnly) {
        for (const c of v.cups) c.at = "rest";
        next(v, "served");
        return;
      }
      v.drink = [j, h];
      next(v, "sip");
    } else next(v, { kitchen: "fill", bench: "leaves", carry: "offer" }[p]);
    return;
  }
  if (p === "fill") {
    v.onBase = t < 0.63 || t >= 4.04;
    v.flow = t >= 1.41 && t < 3.28;
    v.ml = Math.round(2 * portion * progress(t, 1.41, 3.28));
    if (t >= 4.62 && v.onBase && v.ml === 2 * portion) {
      next(v, "heat");
      v.heating = false;
    }
  } else if (p === "heat") {
    if (!v.onBase || v.ml <= 0) return stop(s, "请检查壶和底座");
    v.heating = t > 0.42;
    if (t > 0.42) v.temp = Math.min(100, v.temp + dt * 10);
    if (v.temp === 100) {
      v.heating = false;
      route(s, v, "bench", "TeaBench");
    }
  } else if (p === "leaves") {
    for (const c of v.cups) if (t >= 1.28 + c.slot * 0.32) c.bag = true;
    if (t >= 2.38 && v.cups.every((c) => c.bag)) next(v, "first");
  } else if (p === "first" || p === "second") {
    const i = +(p === "second"),
      c = v.cups[i];
    if (!c.bag) return stop(s, "等茶包放好");
    v.onBase = p === "first" ? t < 0.63 : t >= 3.05;
    const ml = Math.round(portion * progress(t, 1.12, 2.26));
    const delta = Math.max(0, Math.min(v.ml, ml - c.ml));
    c.ml += delta;
    v.ml -= delta;
    if (delta) c.celsius = 90;
    if (p === "first" && c.ml === portion && t >= 2.63) next(v, "second");
    else if (p === "second" && v.ml === 0 && t >= 3.7) next(v, "steep");
  } else if (p === "steep") {
    if (v.slot != null && t >= 6.6 && v.cups.every((c) => c.ml === portion && c.celsius <= 58))
      next(v, "lift");
  } else if (p === "lift") {
    if (t >= 0.76) for (const c of v.cups) c.at = "maker";
    if (t >= 1.64) route(s, v, "carry", v.slot ? "TeaAisle" : "TeaWindow");
  } else if (p === "offer") {
    if (t >= 1.43) {
      v.delivered = true;
      v.cups[v.slot].at = "hand";
    }
    if (t >= 2.72) route(s, v, "sit", "Sofa");
  } else if (p === "sip") {
    for (const c of v.cups)
      if (v.drink.includes(c.owner)) {
        const u = t - (c.owner === j ? 0.33 : 0);
        if (u >= 0.7) c.at = "hand";
        if (u >= 2.36 && !c.tasted) {
          const n = Math.min(c.ml, sipSize);
          c.ml -= n;
          c.drank += n;
          c.tasted = true;
          c.celsius = c.ml ? c.celsius : 22;
        }
        if (u >= 3.94) c.at = "rest";
      }
    if (t >= 4.98) {
      for (const c of v.cups) delete c.tasted;
      v.drink = [];
      next(v, "served");
    }
  }
}
