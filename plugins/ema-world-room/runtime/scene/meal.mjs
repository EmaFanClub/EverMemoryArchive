import {
  cleanLabel,
  cleanObservation,
  copyCleanup,
  beginCleanup,
  pauseCleanup,
  resumeCleanup,
  tickCleanup,
} from "./cleanup.mjs";
import { newStool, advanceStool, parkMeal, stageName, footstool } from "./stool.mjs";
// One explicit dinner, not a timer or a claim about fridge inventory.
// One staged rice + broth portion, three existing HD0 slices, eight spoonfuls.
import { actors } from "./activity-model.mjs";
import { borrow } from "./loan.mjs";
import { walks } from "./goals.mjs";
import {
  cleaning,
  mealBusy,
  teaBusy,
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
export { mealBusy };
const names = ["我", "Astra"];
const labels = {
  seat: "等另一位在沙发坐好",
  kitchen: "去厨房备餐",
  prep: "揭盖，放入番茄",
  stir: "翻拌米饭和汤底",
  simmer: "小火焖饭",
  serve: "关火，盛出两碗",
  lift: "端起两碗饭",
  carry: "把热饭端到客厅",
  offer: "递一碗给对方",
  sit: "坐到旁边",
  eat: "一起吃饭",
  done: "吃完了 · 两只碗待洗",
};
const travelling = (p) => ["seat", "kitchen", "carry", "sit"].includes(p);
const inKitchen = (p) => ["prep", "stir", "simmer", "serve", "lift"].includes(p);
const caption = (v) =>
  v.cleanup
    ? cleanLabel(v.cleanup)
    : !v.stopped && ["kitchen", "serve", "lift"].includes(v.phase) && stageName[v.stool?.stage]
      ? stageName[v.stool.stage]
      : v.stopped
        ? "暂停 · " + v.stopped
        : v.phase === "eat" && !v.auto && !v.bowls.some((b) => b.bite != null)
          ? "慢慢吃 · 选谁吃一口"
          : v.phase === "eat" && !v.auto && v.bowls.filter((b) => b.bite != null).length === 1
            ? (v.bowls.find((b) => b.bite != null).owner ? "Astra " : "我") + "吃一口"
            : labels[v.phase];
export function mealLabel(s) {
  if (s.stoolReturn) return "已关火 · 正在下凳";
  if (s.mealNotice?.until > s.now) return s.mealNotice.text;
  return mealBusy(s) ? caption(s.meal) : "";
}
export function mealObservation(s, j) {
  if (s.stoolReturn?.maker === j) return { id: "cook", phase: "down", label: "空手下凳" };
  if (!mealBusy(s)) return null;
  if (cleaning(s)) return cleanObservation(s.meal.cleanup, j);
  const v = s.meal,
    p = v.phase;
  if (p === "eat") {
    const b = v.bowls.find((c) => c.owner === j);
    return {
      id: "meal",
      phase: p,
      label:
        b.at === "tray"
          ? "等对方吃完"
          : !b.left && b.bite == null
            ? "放下空碗"
            : v.stopped
              ? "暂停吃饭"
              : b.bite != null
                ? "吃番茄烩饭"
                : "等一等",
    };
  }
  if (j === v.maker) return { id: "cook", phase: p, label: caption(v) };
  if (p === "offer" || p === "sit")
    return { id: "meal", phase: p, label: v.delivered ? "接过饭碗" : "准备开饭" };
  return null;
}
export function mealSnapshot(s) {
  const v = s.meal;
  if (!v) return null;
  return {
    ...v,
    stool: v.stool && { ...v.stool },
    cleanup: v.cleanup && copyCleanup(v.cleanup),
    label: caption(v),
    bowls: v.bowls.map((b) => ({ ...b })),
    book: v.book && { ...v.book },
  };
}
function warn(s, text) {
  s.mealNotice = { text, until: s.now + 3.3 };
  return true;
}
function begin(s, h, auto) {
  if (s.meal && s.meal.cleanup?.phase !== "clean") return warn(s, "这顿饭还没收桌");
  if (teaBusy(s) || blocked(s)) return warn(s, "等走稳、厨房和双手都空下来，再做饭");
  const a = actors(s),
    j = 1 - h;
  if (a[h].book) return warn(s, names[h] + "还拿着书，先放好再做饭");
  if (a.some((r) => r.task === "nap")) return warn(s, "等两个人都醒了再开饭");
  s.mealNotice = null;
  s.meal = {
    phase: "seat",
    stool: newStool(),
    t: 0,
    maker: h,
    guest: j,
    stopped: "",
    delivered: false,
    auto,
    book: null,
    lid: "pot",
    onHob: true,
    heating: false,
    heat: 0,
    hot: 0,
    cooked: false,
    tomatoes: 0,
    pot: 8,
    bowls: [0, 1].map((slot) => ({
      slot,
      owner: null,
      left: 0,
      eaten: 0,
      dirty: false,
      at: "bench",
      bite: null,
      wait: 0,
    })),
  };
  // If both are already at the table, keep the preparation boundary until
  // the first tick. A last-bite handover needs neither a trip nor a rise.
  if (!seated(s, h) || !seated(s, j)) startRound(s, s.meal, "MealBench");
  return true;
}
function stop(s, why) {
  const v = s.meal;
  v.heating = false;
  v.heat = 0;
  v.stopped = why;
  cancelTrip(s, v);
}
function clear(s) {
  const v = s.meal;
  if (!v) return;
  stop(s, "已关火");
  if (v.stool?.u > 0) s.stoolReturn = { maker: v.maker, stool: { ...v.stool, stage: "down" } };
  s.meal = null;
  s.mealNotice = null;
}
function startBites(v, who) {
  for (const b of v.bowls)
    if ((who === "both" || +who === b.owner) && b.left && b.bite == null) {
      b.bite = 0;
      b.wait = 0;
    }
}
export function mealIntent(s, cmd) {
  if (s.stoolReturn) return !/^prop:(lamp|night):[01]$/.test(cmd);
  const v = s.meal;
  const c = cleaning(s);
  const wash = /^meal:(wash|team):([01])$/.exec(cmd);
  if (wash) {
    if (c) return true;
    const problem = beginCleanup(s, +wash[2], wash[1] === "team");
    if (problem) return warn(s, problem);
    s.mealNotice = null;
    return true;
  }
  if (c) {
    if (/^prop:(lamp|night):[01]$/.test(cmd)) return false;
    if (cmd === "meal:resume") {
      resumeCleanup(s, c);
      s.mealNotice = null;
      return true;
    }
    if (["meal:pause", "release", "prop:cancel"].includes(cmd)) {
      if (!c.stopped) pauseCleanup(c, c.flow ? "已关水" : "餐具保留在原处");
      s.mealNotice = null;
      return true;
    }
    const free = 1 - c.maker;
    if (
      c.helper == null &&
      /^(?:activity|sofa):(prev|next|pin|ribbon|listen):[01]$/.test(cmd) &&
      +cmd.at(-1) === free
    )
      return false;
    if (c.helper == null && cmd === "activity:task:" + free + ":read" && seated(s, free))
      return false;
    if (cmd === "meal:clear" && c.stopped) {
      // Explicit full reset only; pause and movement never take this path.
      cancelTrip(s, c);
      if (c.wipe) cancelTrip(s, c.wipe);
      if (c.stool.u > 0)
        s.stoolReturn = { maker: c.maker, stool: { ...c.stool, stage: "down" }, sink: true };
      clear(s);
      return true;
    }
    if (cmd !== "meal:read" || v.guest !== free || c.helper != null)
      return cmd.startsWith("tea:") ? warn(s, "水槽正忙，等收拾好再泡茶") : true;
  }
  if (cmd.startsWith("meal:")) {
    const start = /^meal:(cook|manual):([01])$/.exec(cmd);
    if (start) return begin(s, +start[2], start[1] === "cook");
    if (!v) return true;
    s.mealNotice = null;
    if (cmd === "meal:clear") {
      clear(s);
      return true;
    }
    if (cmd === "meal:resume" && v.stopped) {
      if (inKitchen(v.phase) && !v.onHob) return warn(s, "先把锅放回灶面");
      v.stopped = "";
      if (v.phase === "seat") startRound(s, v, "MealBench");
      else {
        if (v.slot == null) seatGuest(s, v);
        if (travelling(v.phase)) route(s, v, v.phase, v.destination);
      }
      return true;
    }
    if (cmd === "meal:pause" && mealBusy(s) && !v.stopped)
      stop(s, inKitchen(v.phase) ? "已关火" : "等一下");
    if (v.phase === "eat" && !v.stopped) {
      if (cmd === "meal:auto") v.auto = true;
      if (cmd === "meal:slow") v.auto = false;
      const single = /^meal:bite:([01]|both)$/.exec(cmd);
      if (single && !v.auto) startBites(v, single[1]);
    }
    if (cmd === "meal:read" && v.phase === "done" && v.book) {
      const j = v.guest;
      if (
        (!c && blocked(s)) ||
        teaBusy(s) ||
        !seated(s, j) ||
        actors(s)[j].task !== "idle" ||
        !s.library?.bins.table.includes(v.book.id) ||
        !borrow(s, j, v.book.id)
      )
        return warn(s, "先坐稳，确认那本书还在茶几上");
      v.book = null;
    }
    return true;
  }
  if (!mealBusy(s)) return false;
  if (cmd === "release" || cmd === "prop:cancel") {
    if (v.bowls.some((b) => b.at === "maker" || b.at === "hand")) {
      if (!v.stopped) stop(s, "已停下，碗还在手上");
    } else clear(s);
    return true;
  }
  if (/^prop:(lamp|night):[01]$/.test(cmd)) return false;
  if (
    /^(?:activity|sofa):(prev|next|pin|ribbon|listen):[01]$/.test(cmd) &&
    +cmd.at(-1) === v.guest &&
    !["offer", "sit", "eat"].includes(v.phase)
  )
    return false;
  if (cmd.startsWith("tea:")) return warn(s, "先吃完这顿饭，厨房再交给茶壶");
  return true;
}
// Each scoop settles at a contact, not on dispatch. A paused motion cannot
// add a second portion, finish a bite twice, or consume the other bowl.
function cook(s, v, dt) {
  const t = v.t,
    p = v.phase;
  const [x, z] = walks.MealBench.p[v.maker],
    w = person(s, v.maker);
  if (!v.onHob || Math.hypot(w.x - x, w.z - z) > 0.041) return stop(s, "离开灶台");
  if (p === "lift" ? v.stool.u !== 0 : p !== "serve" && v.stool.stage !== "stand")
    return stop(s, "先站稳");
  if (p === "prep") {
    if (t >= 1.34) v.lid = "rack";
    if (v.lid === "rack") v.tomatoes = Math.min(3, Math.max(0, 1 + Math.floor((t - 2.53) / 1.32)));
    if (t >= 5.82 && v.tomatoes === 3) next(v, "stir");
  } else if (p === "stir" || p === "simmer") {
    const low = p === "simmer";
    if (!v.pot || v.tomatoes !== 3 || (!low && v.lid !== "rack")) return stop(s, "先检查锅和食材");
    if (low && t >= 1.28) v.lid = "pot";
    v.heat = low ? (t >= 7 && v.hot >= 11.9 ? 0 : 1) : t >= 0.48 ? 2 : 0;
    v.heating = v.heat > 0;
    if (v.heating) v.hot += dt;
    if (!low && t >= 5.5) next(v, "simmer");
    if (low && v.lid === "pot" && t >= 7.49 && v.hot >= 11.9) {
      v.heating = false;
      v.heat = 0;
      v.cooked = true;
      next(v, "serve");
    }
  } else if (p === "serve") {
    if (t >= 1.34) v.lid = "rack";
    if (!v.cooked || v.heating || v.lid !== "rack") return;
    for (const b of v.bowls)
      if (!b.left && t >= 3.16 + 2.04 * b.slot && v.pot >= 4) {
        b.left = 4;
        b.dirty = true;
        v.pot -= 4;
      }
    if (v.slot != null && t >= 6.34 && !v.pot && v.bowls.every((b) => b.left === 4) && parkMeal(v, dt))
      next(v, "lift");
  } else if (p === "lift") {
    if (t >= 0.76) for (const b of v.bowls) b.at = "maker";
    if (t >= 1.64) route(s, v, "carry", v.slot ? "TeaAisle" : "TeaWindow");
  }
}
function eat(v, dt) {
  for (const b of v.bowls) {
    if (!b.left && b.bite == null) {
      b.finish = Math.min(1.64, (b.finish ?? 0) + dt);
      if (b.finish >= 1.64) b.at = "tray";
      continue;
    }
    if (b.bite == null) {
      b.wait = Math.max(0, b.wait - dt);
      if (v.auto && b.left && !b.wait) b.bite = 0;
      continue;
    }
    const old = b.bite;
    b.bite += dt;
    if (old < 1.64 && b.bite >= 1.64 && b.left) {
      b.left--;
      b.eaten++;
    }
    if (b.bite >= 2.94) {
      b.bite = null;
      b.wait = 0.37 + 0.18 * ((b.eaten + b.owner) % 3);
    }
  }
  if (v.bowls.every((b) => b.at === "tray")) next(v, "done");
}
// Adopt the previous hot build's in-flight job. Do not replay food events.
function adopt(s, v) {
  const q = (v.stool = newStool()),
    w = person(s, v.maker);
  if (v.phase === "kitchen") route(s, v, "kitchen", "MealBench");
  if (inKitchen(v.phase)) {
    w.z = footstool.approach;
    if (v.phase !== "lift") advanceStool(q, 4, true);
    else q.stage = "floor";
  }
}
export function tickMeal(s, dt) {
  if (s.stoolReturn) {
    if (advanceStool(s.stoolReturn.stool, dt, false)) s.stoolReturn = null;
    return;
  }
  const v = s.meal;
  if (!mealBusy(s)) return;
  if (v.cleanup) return tickCleanup(s, v, dt);
  if (!v.stool) adopt(s, v);
  if (v.stopped) return;
  const { phase: p, guest: j } = v,
    a = actors(s);
  if (p === "seat") return startRound(s, v, "MealBench"); // Adopt an older in-flight round.
  settleGuest(s, v, dt, stop);
  if (v.stopped) return;
  v.t += dt;
  if (inKitchen(p)) return cook(s, v, dt);
  if (travelling(p)) {
    if (!arrived(s, v, dt, stop)) return;
    if (p === "kitchen" && advanceStool(v.stool, dt, true)) next(v, "prep");
    if (p === "carry") {
      if (readerBusy(s, j)) return;
      if (a[j].book) v.book = { id: a[j].book.id, page: a[j].book.page };
      a[j].task = "idle";
      a[j].playOnArrival = false;
      next(v, "offer");
    }
    if (p === "sit") {
      cancelTrip(s, v);
      for (const b of v.bowls) {
        b.at = "hand";
        b.wait = b.owner === j ? 1.47 : 1.02;
      }
      next(v, "eat");
    }
    return;
  }
  if (p === "offer") {
    if (a[j].book) {
      v.t = Math.min(v.t, 0.73);
      return;
    }
    if (v.t >= 2.24) {
      v.delivered = true;
      v.bowls[v.slot].at = "hand";
    }
    if (v.t >= 3.52) route(s, v, "sit", "Sofa");
  } else if (p === "eat") eat(v, dt);
}
