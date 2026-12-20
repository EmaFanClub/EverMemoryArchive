import { washTimes } from "./dish-layout.mjs";
// A wash-up job belongs to this meal, not to the original cook. The physical
// sets stay in meal.bowls, including their owners, serving slots and bite history.
import { actors } from "./activity-model.mjs";
import { walks } from "./goals.mjs";
import { advanceStool, newStool } from "./stool.mjs";
import { blocked, teaBusy, arrived, route, next, person } from "./service.mjs";

const trays = ["DishWindow", "DishAisle"];
const names = ["我", "Astra "];
const labels = {
  collect: "去收餐具",
  take: "收好碗和勺子",
  toSink: "端到水槽",
  deploy: "拉出水槽踏步",
  dock: "把两碗搁稳",
  ascend: "空手上凳",
  scrub: "用海绵刷洗",
  rinse: "冲净、倾水",
  rack: "放上沥水架",
  down: "关水，空手下凳",
  stow: "收回踏步",
  wait: "等桌面收拾好",
  clean: "餐后清理完成",
};
const clamp = (x) => Math.min(1, Math.max(0, x));
export function cleanLabel(c) {
  if (c.stopped) return "暂停 · " + c.stopped;
  if (c.phase === "wait") return c.wipe?.phase === "wipe" ? "擦净桌面" : "回沙发边擦桌";
  const which = ["collect", "take", "scrub", "rinse", "rack"].includes(c.phase);
  return labels[c.phase] + (which ? " · " + (c.slot ? "珊瑚碗" : "青瓷碗") : "");
}
export function cleanObservation(c, j) {
  const w = c.wipe;
  if (w && j === w.maker && w.phase !== "done")
    return {
      id: "dishes",
      phase: w.phase,
      label: c.stopped ? "暂停擦桌" : w.phase === "wipe" ? "擦净餐托" : "去擦桌",
    };
  if (j === c.maker && c.phase !== "wait")
    return { id: "dishes", phase: c.phase, label: cleanLabel(c) };
  return null;
}
export function copyCleanup(c) {
  return { ...c, stool: { ...c.stool }, wiped: [...c.wiped], wipe: c.wipe && { ...c.wipe } };
}
export function beginCleanup(s, h, pair) {
  const v = s.meal;
  if (
    v?.phase !== "done" ||
    v.cleanup ||
    v.heating ||
    v.pot ||
    !v.bowls.every((b) => b.dirty && b.at === "tray" && !b.left)
  )
    return "先吃完，把两只碗放稳";
  if (teaBusy(s) || blocked(s)) return "等厨房和过道空下来再收拾";
  const other = person(s, 1 - h);
  const [sinkX, sinkZ] = walks.DishSink.p[1 - h];
  if (Math.abs(other.x - sinkX) < 0.44 && other.z > sinkZ - 0.37) return "先让出水槽前的位置";
  const a = actors(s),
    team = pair ? [h, 1 - h] : [h];
  for (const j of team)
    if (a[j].book || a[j].task === "nap")
      return names[j] + "还在" + (a[j].book ? "看书，先放好书或换一个人" : "休息");
  for (const j of team) {
    a[j].task = "idle";
    a[j].playOnArrival = false;
  }
  // Start at the window end, leave the aisle carrying one set in each hand.
  const c = (v.cleanup = {
    maker: h,
    helper: pair ? 1 - h : null,
    wiped: [false, false],
    wipe: null,
    slot: 0,
    stool: newStool(),
    drawer: 0,
    stopped: "",
    flow: false,
  });
  for (const b of v.bowls) b.spoonDirty = true;
  route(s, c, "collect", trays[0]);
  return "";
}
export function pauseCleanup(c, why) {
  c.flow = false;
  c.stopped = why;
}
export function resumeCleanup(s, c) {
  if (!c.stopped) return;
  if (c.reroute) {
    const job = c.reroute === "tray" ? c.wipe : c;
    route(s, job, job.phase, job.destination);
    c.reroute = null;
  }
  c.stopped = "";
}
function inReach(s, job, target) {
  const [x, z] = walks[target].p[job.maker];
  const at = person(s, job.maker);
  return Math.hypot(at.x - x, at.z - z) <= 0.041;
}
function reached(s, c, job, dt) {
  const fail = (_, why) => {
    pauseCleanup(c, why);
    c.reroute = job === c ? "sink" : "tray";
  };
  return arrived(s, job, dt, fail);
}
function startWipe(s, c) {
  const w = (c.wipe = { maker: c.helper ?? c.maker, slot: 1 });
  route(s, w, "toTray", trays[1]);
}
function wipe(s, c, dt) {
  const w = c.wipe;
  if (!w || w.phase === "done") return;
  w.t += dt;
  if (w.phase === "toTray") {
    if (reached(s, c, w, dt)) next(w, "wipe");
    return;
  }
  if (!inReach(s, w, trays[w.slot])) return pauseCleanup(c, "离开了餐托");
  if (w.t >= washTimes.wipe) c.wiped[w.slot] = true;
  if (w.t >= 3.28) {
    if (w.slot === 1) {
      w.slot = 0;
      route(s, w, "toTray", trays[0]);
    } else next(w, "done");
  }
}
export function tickCleanup(s, v, dt) {
  const c = v.cleanup;
  if (c.stopped || c.phase === "clean") return;
  wipe(s, c, dt);
  if (c.stopped) return;
  const p = c.phase,
    i = c.slot,
    b = v.bowls[i];
  const t = (c.t += dt);
  c.flow = false;
  if (p === "collect" || p === "toSink") {
    if (reached(s, c, c, dt)) next(c, p === "collect" ? "take" : "deploy");
    return;
  }
  if (p === "take") {
    if (!inReach(s, c, trays[i])) return pauseCleanup(c, "离开了餐托");
    if (t >= washTimes.pick) b.at = "carried";
    if (t >= 1.46) {
      if (!i) {
        c.slot = 1;
        route(s, c, "collect", trays[1]);
      } else route(s, c, "toSink", "DishSink");
    }
    return;
  }
  if (p === "wait") {
    if (
      c.wiped.every(Boolean) &&
      c.wipe.phase === "done" &&
      v.bowls.every((q) => q.at === "rack" && !q.dirty && !q.spoonDirty)
    )
      next(c, "clean");
    return;
  }
  // A stopped job never pumps water, advances a stroke, or launders a dish
  // off screen. Never reuse the capacity of the drinking-water prop.
  if (!inReach(s, c, "DishSink")) return pauseCleanup(c, "离开了水槽");
  if (p === "deploy") {
    c.drawer = clamp(t / 1.08);
    if (c.drawer === 1) next(c, "dock");
  } else if (p === "dock") {
    for (const d of v.bowls) if (t >= washTimes.dock + 0.09 * d.slot) d.at = "rest";
    if (t >= 2.15 && v.bowls.every((d) => d.at === "rest")) next(c, "ascend");
  } else if (p === "ascend") {
    if (advanceStool(c.stool, dt, true)) {
      c.slot = 0;
      next(c, "scrub");
      if (c.helper != null) startWipe(s, c);
    }
  } else if (p === "down") {
    if (advanceStool(c.stool, dt, false)) next(c, "stow");
  } else if (p === "stow") {
    c.drawer = 1 - clamp(t / 1.08);
    if (!c.drawer) {
      if (!c.wipe) startWipe(s, c);
      next(c, "wait");
    }
  } else {
    if (c.stool.stage !== "stand" || c.drawer !== 1) return pauseCleanup(c, "等站稳再洗");
    if (p === "scrub") {
      if (t >= 0.47) b.at = "sink";
      if (t >= washTimes.scrub) next(c, "rinse");
    } else if (p === "rinse") {
      if (b.at !== "sink") return pauseCleanup(c, "餐具没在水槽");
      c.flow = t >= washTimes.start && t < washTimes.stop;
      if (t >= washTimes.stop) {
        b.dirty = false;
        b.spoonDirty = false;
      }
      if (t >= washTimes.drain) next(c, "rack");
    } else if (p === "rack") {
      if (t >= washTimes.place) b.at = "rack";
      if (t >= 1.87) {
        if (!i) {
          c.slot = 1;
          next(c, "scrub");
        } else next(c, "down");
      }
    }
  }
}
