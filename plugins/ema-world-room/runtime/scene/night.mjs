import { routine, vanity, advanceGroom } from "./groom-plan.mjs";
import { newStool, advanceStool } from "./stool.mjs";
import { actors } from "./activity-model.mjs";
import { dayBook, washClock, leaveDay } from "./activities.mjs";
import { nightKind, nightRole } from "./night-model.mjs";
import { PLACE_ACTIONS, placesAction } from "./places.mjs";
import { deckAt, hdZone } from "./floor.mjs";
import { loc, turn } from "./coordinates.mjs";
import { interludes, stopRoute } from "./transitions.mjs";
import { interact, releaseBed, tickEmbrace } from "./touch.mjs";

const route = (j, to) => (j ? "her" : "my") + to;
const resting = (a) => a?.id === "sleep" && a.phase === "doing";
const nextSerial = (s) => (s.dailySerial = (s.dailySerial ?? 0) + 1);
const ready = (s, j) =>
  !s.placeQueue?.length &&
  (!s.places ||
    (s.places.roles[j].phase === "idle" && !s.places.roles[j].want && !s.places.roles[j].seat)) &&
  !(j ? s.a : s.p).lift;

function note(s, text) {
  actors(s);
  s.activities.note = text;
  s.activities.until = s.now + 3.4;
  return true;
}
function open(s) {
  if (s.night) return s.night;
  const a = s.daily;
  const n = (s.night = { slots: [null, null] });
  // Keep the old together-menu choreography until somebody independently
  // leaves. Convert the two clocks once, without restarting either pose.
  if (nightKind(a?.id)) {
    n.slots = [0, 1].map(j => ({
      id: a.id,
      k: Math.max(a.k, a.arrival?.[j] ?? 0),
      phase: a.phase,
      time: a.id === "wash" ? (a.wash?.local ?? 0) : a.time,
      wash: a.wash ? { ...a.wash } : undefined,
      serial: a.serial,
      age: 0,
    }));
    // Leaving independently does not wake the other participant. Only this
    // local remainder of an accepted visit may yield to a new real activity.
    if(a.id==="sleep"&&s.house?.joint?.witness===a)n.slots[1].visitRemainder=true;
    if (a.phase === "going") {
      const key = a.id === "sleep" ? "Bed" : "Shower";
      for (const j of [0, 1]) n.slots[j].route = route(j, key);
      if (s.placeQueue)
        s.placeQueue = s.placeQueue.flatMap((k) =>
          k === "together" + key ? n.slots.map((q) => q.route) : [k],
        );
      s.daily = null;
    } else if (a.id === "sleep") a.night = true;
    else s.daily = null;
  }
  return n;
}
export function retireVisitSleeper(s) {
  const role=s.night?.slots[1];
  if(!role?.visitRemainder)return false;
  if(role.phase!=="out"&&role.phase!=="leaving")leave(s,1);
  return !!s.night?.slots[1];
}
function go(s, j, a, to, phase) {
  s.night.focus = j;
  s.night.freeView = false;
  a.route = route(j, to);
  a.age = 0;
  a.phase = phase;
  placesAction(s, a.route);
}
function clear(s, j) {
  const n = s.night;
  if (!n) return;
  n.slots[j] = null;
  if (!n.slots.some(Boolean) && !n.after) s.night = null;
}
function available(s, j) {
  const p = actors(s)[j],
    c = s.activities.shared;
  return (
    !s.activities.flow &&
    (!c || (!c.day && !c.job && c.away === j)) &&
    !s.hug &&
    !s.wantHug &&
    !s.nearPair &&
    !s.pat &&
    !s.reading &&
    !s.wantBook &&
    !s.library?.job &&
    !s.sofa?.pillow &&
    !p.book &&
    (!s.objects?.job || s.objects.job.actor !== j) &&
    s.objects?.owner !== j &&
    (!s.daily || nightKind(s.daily.id)) &&
    !s.places?.after
  );
}
function start(s, j, id, hug = false, back = false, target, kind) {
  if (!available(s, j)) return note(s, "先放好手里的东西，或暂离当前活动");
  const other = nightRole(s, 1 - j);
  const n = open(s);
  const a = (n.slots[j] = {
    id,
    time: 0,
    k: 0,
    serial: nextSerial(s),
    back,
    snug: hug ? (target ?? (other?.id === "sleep" ? other.serial : 0)) : 0,
  });
  const p = actors(s)[j];
  p.task = "idle";
  p.listening = false;
  p.playOnArrival = false;
  if (id === "groom") {
    a.groom = { kind, step: null, flow: false, stool: newStool() };
    a.after = kind === "bedtime" ? "sleep" : "";
    if (busy(other)) a.phase = "waiting";
    else go(s, j, a, "Vanity", "going");
    return true;
  }
  go(s, j, a, id === "sleep" ? "Bed" : "Rinse", "going");
  return true;
}
// One physical tap. A reservation lasts until the steps have been vacated.
// A queued sleeper need not even sit up while the other person is busy.
const busy = (a) =>
  !!(a?.groom && a.phase !== "waiting") || (a?.phase === "leaving" && a.after === "morning");
function requestGroom(s, j, a, kind) {
  if (!routine(kind)) return true;
  if (a?.groom) return true;
  if (!a) return start(s, j, "groom", false, false, null, kind);
  if (resting(a) && kind === "morning") {
    if (busy(nightRole(s, 1 - j))) {
      open(s).slots[j].after = "morning";
      return note(s, "等洗手台空了再起床");
    }
    return leave(s, j, "morning");
  }
  return note(s, "等当前动作结束再洗漱");
}
function leave(s, j, after = "", hug = false) {
  // Withdrawing on the way there must not manufacture two sleep clocks.
  // Once settled the other person keeps their existing independent clock.
  if (!s.night && s.daily?.phase === "going" && s.house?.joint?.witness === s.daily) {
    leaveDay(s, "", "interrupted");
    return true;
  }
  const n = open(s),
    a = n.slots[j],
    other = n.slots[1 - j];
  if (!a) return true;
  if (a.groom) {
    a.groom.flow = false;
    a.after = "";
    if (a.phase === "waiting") {
      clear(s, j);
      return true;
    }
    if (a.phase === "doing" || a.phase === "settling") {
      a.groom.cancelled = true;
      a.phase = "leaving";
      return true;
    }
  }
  if (a.phase === "water") {
    interludes.water.cancel(s, a.ticket);
    clear(s, j);
    return note(s, s.objects.owner === j ? "已停下，先把杯子放好" : "已取消回床");
  }
  if (a.phase === "going" || a.phase === "out") {
    stopRoute(s, { phase: "joining", actor: j, route: a.route });
    clear(s, j);
    return note(s, "已停下");
  }
  if (a.phase === "leaving") return true;
  if (after === "water" && (s.objects?.job || s.objects?.owner >= 0 || other?.after === "water"))
    return note(s, "杯子正在使用");
  n.focus = j;
  n.freeView = false;
  a.after = after;
  a.snug =
    (hug || (after === "water" && s.daily?.embrace && !s.daily.embrace.release)) &&
    other?.id === "sleep"
      ? other.serial
      : 0;
  a.phase = "leaving";
  if (a.id === "wash") washClock(a, true);
  if (s.daily?.night) releaseBed(s);
  return true;
}
function request(s, j, id, hug) {
  const a = nightRole(s, j);
  if (a?.groom) return note(s, "先结束洗漱");
  if (a?.id === id) {
    const other = nightRole(s, 1 - j);
    if (hug && other?.id === "sleep") {
      if (resting(a) && resting(other) && s.daily) {
        if (!s.daily.embrace || s.daily.embrace.release) interact(s, "hug", "still");
      } else if (s.night) a.snug = other.serial;
    }
    return true;
  }
  if (!a) return start(s, j, id, hug);
  if (a.id === "wash" && id === "sleep" && !["leaving", "out"].includes(a.phase)) {
    const q = open(s).slots[j],
      other = nightRole(s, 1 - j);
    q.after = "sleep";
    q.snug = hug && other?.id === "sleep" ? other.serial : 0;
    return note(s, hug ? "洗好后去床上抱着睡" : "洗完澡再去睡");
  }
  if (a.phase !== "doing") return note(s, "等站稳后再试");
  return leave(s, j, id, hug);
}
function endAll(s, next) {
  const n = s.night;
  n.after = next;
  for (const j of [0, 1]) {
    const a = n.slots[j];
    if (!a) continue;
    a.snug = 0;
    a.after = "";
    if (a.phase !== "out") leave(s, j);
  }
  return true;
}

// Every command names the person affected. The only all-person commands
// here are explicit "together"/"end" commands from the shared activity menu.
export function nightIntent(s, cmd) {
  const [key, op, num, id, option] = cmd.split(":");
  const individual = (key === "activity" || key === "sofa") && (num === "0" || num === "1");
  const j = num === "1" ? 1 : 0;
  const a = nightRole(s, j),
    other = nightRole(s, 1 - j);
  const care = individual && op === "groom";
  if (individual && op === "stopGroom") {
    if (a?.groom) return leave(s, j);
    if (a?.after === "morning" && resting(a)) a.after = "";
    return true;
  }
  const task = individual && op === "task" && nightKind(id);
  const join = individual && ["join", "rejoin"].includes(op) && (nightKind(id) || (!id && other));
  if (!care && !s.night && !task && !join && !nightKind(s.daily?.id)) return false;
  if (!s.night && s.daily && (!nightKind(s.daily.id) || s.daily.phase === "leaving")) {
    return task || join || care ? note(s, "先完成当前过渡") : false;
  }
  if (care) return requestGroom(s, j, a, id);
  if (task) return request(s, j, id, option === "hug");
  if (join) {
    if (
      !other ||
      other.groom ||
      (id && id !== other.id) ||
      ["water", "out", "leaving"].includes(other.phase)
    )
      return note(s, "对方已离开");
    return request(s, j, other.id, option === "hug");
  }
  if (individual && op === "unqueue" && a) {
    a.after = "";
    a.snug = 0;
    return true;
  }
  if (a && individual && ["leave", "exit", "up", "pause", "cancel"].includes(op)) {
    return leave(s, j);
  }
  if (a && ((individual && op === "break") || (key === "prop" && op === "water"))) {
    return resting(a) ? leave(s, j, "water") : note(s, "等躺好再起身");
  }
  if (a && cmd === "walkOut") return leave(s, 0);
  if (cmd === "herUp" && nightRole(s, 1)) return leave(s, 1);
  if (!s.night) return false;
  if (cmd === "life:end" || cmd === "bothUp") return endAll(s, "");
  if (cmd === "life:finishWash") {
    const k = s.night.slots.findIndex((q) => q?.id === "wash");
    return k < 0 || leave(s, k);
  }
  if (cmd === "release" || cmd === "prop:cancel") {
    const sink = s.night.slots.findIndex((q) => q?.groom && q.phase !== "waiting");
    if (sink >= 0 && !s.objects?.job) return leave(s, sink);
    const water = s.night.slots.findIndex((q) => q?.phase === "water");
    if (water >= 0) return leave(s, water);
    if (cmd === "prop:cancel" || s.objects?.job) return false;
    if (s.daily?.embrace || s.pat) releaseBed(s);
    else if (s.night.slots[0]) leave(s, 0);
    return true;
  }
  if (key === "life" && Object.hasOwn(dayBook, op)) {
    if (nightKind(op)) {
      for (const k of [0, 1]) request(s, k, op, false);
      return true;
    }
    return endAll(s, cmd);
  }
  if (cmd === "hug") {
    if (s.daily?.night) return false;
    const sleeping = s.night.slots.findIndex(resting);
    if (sleeping >= 0) return request(s, 1 - sleeping, "sleep", true);
    return true;
  }
  if (a && individual) return note(s, "先起身或结束手头的活动");
  if (key === "prop" && (op === "give" || (op === "take" && a))) return note(s, "先起身再拿杯子");
  const dest = PLACE_ACTIONS[cmd];
  if (dest && (dest[0] === 2 || s.night.slots[dest[0]])) return note(s, "先起身，再去别处");
  if (["home", "come", "read"].includes(cmd) || key === "folio") return note(s, "先结束当前活动");
  if (dest || (individual && !a) || (key === "prop" && !a && !["night", "lamp"].includes(op)))
    s.night.freeView = true;
  return false;
}
export function nightMovement(s, inp) {
  if (!inp.x && !inp.z) return false;
  const a = nightRole(s, 0);
  if (!a && s.night) s.night.freeView = true;
  if (!a || (!s.night && a.phase === "leaving")) return false;
  if (a.phase === "leaving" || a.phase === "out") return true;
  return leave(s, 0);
}

function finish(s, j, a) {
  const { after, snug } = a;
  if (after === "water") {
    if (!ready(s, j) || s.places?.active >= 0) return;
    const ticket = interludes.water.begin(s, j);
    if (ticket != null) {
      a.phase = "water";
      a.ticket = ticket;
      a.after = "";
      return;
    }
    note(s, "没拿到杯子，可以稍后再回床上");
  }
  if (after === "morning") {
    clear(s, j);
    start(s, j, "groom", false, false, null, after);
    return;
  }
  if (after === "wash" || after === "sleep") {
    clear(s, j);
    start(s, j, after, !!snug, false, snug);
    return;
  }
  go(s, j, a, a.id === "wash" ? "Bath" : "BedExit", "out");
}
function tickGroom(s, j, a, dt) {
  const g = a.groom,
    w = j ? s.a : s.p;
  if (a.phase === "waiting") {
    if (!busy(s.night.slots[1 - j])) go(s, j, a, "Vanity", "going");
    return;
  }
  if (a.phase === "going" || a.phase === "out") {
    a.age += dt;
    if (a.age > 60) {
      leave(s, j);
      note(s, "洗手台的路被挡住了");
      return;
    }
    if (!ready(s, j)) return;
    if (a.phase === "out") {
      clear(s, j);
      return;
    }
    if (Math.hypot(w.x - vanity.x, w.z - vanity.z) > 0.045) {
      clear(s, j);
      note(s, "没走到洗手台，已停下");
      return;
    }
    a.phase = "settling";
  }
  w.yaw = turn(w.yaw, vanity.yaw, 1 - Math.exp(-dt * 8));
  if (a.phase === "settling") {
    a.k = Math.min(1, a.k + dt / 0.7);
    if (a.k === 1 && advanceStool(g.stool, dt, true)) {
      a.phase = "doing";
      advanceGroom(a, 0);
    }
    return;
  }
  if (a.phase === "doing") {
    if (advanceGroom(a, dt)) {
      a.phase = "leaving";
      g.flow = false;
      (s.groomed ??= [null, null])[j] = { kind: g.kind, serial: a.serial, at: s.now };
    }
    return;
  }
  // On interrupt, close the tap immediately, then return props before stepping down.
  if (g.cancelled && g.step && (g.release ?? 0) < 1) {
    g.release = Math.min(1, (g.release ?? 0) + dt / 0.86);
    return;
  }
  if (!advanceStool(g.stool, dt, false)) return;
  a.k = Math.max(0, a.k - dt / 0.52);
  if (a.k > 0) return;
  if (a.after === "sleep" && !g.cancelled) {
    clear(s, j);
    start(s, j, "sleep");
  } else go(s, j, a, "VanityExit", "out");
}
function tickRole(s, j, a, dt) {
  if (a.groom) return tickGroom(s, j, a, dt);
  if (a.after === "morning" && resting(a) && !busy(s.night.slots[1 - j]))
    return leave(s, j, "morning");
  const spec = dayBook[a.id];
  if (a.phase === "water") {
    const status = interludes.water.state(s, a.ticket);
    if (status === "running") return;
    if (status === "complete") {
      a.back = true;
      a.serial = nextSerial(s);
      a.time = 0;
      go(s, j, a, "Bed", "going");
    } else clear(s, j);
    return;
  }
  if (a.phase === "out" || a.phase === "going") {
    a.age += dt;
    if (a.age > 60) {
      leave(s, j);
      note(s, "路被挡住了，稍后可以再试");
      return;
    }
    if (!ready(s, j)) return;
    if (a.phase === "out") {
      clear(s, j);
      return;
    }
    const w = j ? s.a : s.p;
    if (a.id === "sleep" ? deckAt(w.x, w.z) !== 0 : hdZone(loc(w)) !== "shower") {
      clear(s, j);
      note(s, "行程已停止");
      return;
    }
    a.phase = "settling";
    a.age = 0;
  }
  if (a.phase === "leaving") {
    if (s.daily?.embrace || s.pat?.context === "bed") return;
    const sittingUp = a.after === "morning" && a.k > 0.44 && a.k < 0.62;
    a.k = Math.max(0, a.k - dt / (sittingUp ? 2.35 * spec.out : spec.out));
    if (a.id === "wash") washClock(a, true);
    if (!a.k) finish(s, j, a);
    return;
  }
  if (a.phase === "settling") {
    a.k = Math.min(1, a.k + dt / spec.intro);
    if (a.k === 1) {
      a.phase = "doing";
      a.back = false;
    }
  }
  if (a.phase === "doing") a.time += dt;
  if (a.id === "wash") {
    washClock(a, true);
    if (a.wash.local >= 24) {
      a.phase = "leaving";
      washClock(a, true);
    }
  }
}
export function tickNight(s, dt, perform) {
  const n = s.night;
  if (!n) return;
  if (s.daily?.night) {
    tickEmbrace(s, dt);
    if (!n.slots.every(resting) && !s.daily.embrace && !s.pat) s.daily = null;
  }
  for (const [j, a] of n.slots.entries()) if (a) tickRole(s, j, a, dt);
  // A single-person hand-off may have opened a fresh night in this tick.
  if (s.night && s.night !== n) return;
  if (!n.slots.some(Boolean)) {
    s.night = null;
    if (n.after) perform(s, n.after);
    return;
  }
  if (!n.slots.every(resting)) return;
  n.freeView = false;
  // The paired layer owns only contact, never either sleeper's clock.
  const pair = (s.daily ??= {
    id: "sleep",
    serial: nextSerial(s),
    night: true,
    phase: "doing",
    k: 1,
    time: 0,
    press: -1,
  });
  pair.time += dt;
  for (const [j, a] of n.slots.entries()) {
    if (a.snug === n.slots[1 - j].serial && !pair.embrace) interact(s, "hug", "still");
    a.snug = 0;
  }
}
