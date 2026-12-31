import { actors, placeOf } from "./activity-model.mjs";
import { isRoomBook } from "./loan.mjs";
import { lifecycleIntent } from "./lifecycle.mjs";
import { placesAction, initPlaces, PLACE_ACTIONS, assignLeg, legReady, ownsLeg, retireJourney } from "./places.mjs";
import { available, interludes, stopRoute } from "./transitions.mjs";
import { companyKinds, openDay, member, pair } from "./shared-model.mjs";
import { leaveDay } from "./activities.mjs";
import { nudge } from "./shared-seat.mjs";

const seats = { desk: "DeskSeat", sofa: "Sofa", bed: "BedSeat" };
function notify(s, text) {
  actors(s);
  s.activities.note = text;
  s.activities.until = s.now + 3.4;
  return true;
}
function source(s, j, id) {
  const a = actors(s)[j],
    place = placeOf(s, j);
  if (!id) id = a.task === "idle" && a.listening ? "listen" : a.task;
  if (
    !Object.hasOwn(companyKinds, id) ||
    companyKinds[id].day ||
    !companyKinds[id].places.includes(place)
  )
    return;
  if (id === "listen" ? !a.listening : a.task !== id) return;
  if (id === "read" && (!isRoomBook(a.book) || a.book.phase !== "read" || s.library?.loans?.[j] !== a.book.id))
    return;
  return { id, place, owner: j };
}
function create(s, info, day) {
  const serial = (s.activities.sharedSerial ?? 0) + 1;
  s.activities.sharedSerial = serial;
  return (s.activities.shared = {
    ...info,
    serial,
    day,
    members: day ? [0, 1] : [info.owner],
    away: day ? null : 1 - info.owner,
    volume: info.id === "read" ? actors(s)[info.owner].book.id : null,
    job: null,
    blend: 0,
  });
}
function end(s, c) {
  retireJourney(s,c);
  if (c.id === "read" && c.place === "bed" && c.blend > 0) {
    c.blend = 0;
    nudge(s, c, 0);
  }
  // A cup already en route remains a physical errand, but cannot trigger
  // a stale return. No participant is made to get up with the other.
  if (c.id === "read") {
    for (const a of actors(s)) if (a.task === "read" && !a.book) a.task = "idle";
  }
  s.activities.shared = null;
}
function valid(s, c) {
  if (c.day) return openDay(s.daily) && s.daily.serial === c.day;
  if (s.daily || s.reading || s.wantBook || s.hug || s.nearPair) return false;
  const a = actors(s)[c.owner];
  if (c.id === "read")
    return a.task === "read" && a.book?.id === c.volume && s.library.loans?.[c.owner] === c.volume;
  return c.id === "listen" ? a.listening : a.task === c.id;
}
function setJob(c, j, phase, fields = {}) {
  c.job = { actor: j, phase, t: 0, ...fields };
}
function canTravel(s, j, c) {
  return available(s, j, !!c?.day) && !s.sofa?.pads.some((p) => p.t < 1);
}
function join(s, j, id) {
  actors(s);
  let c = s.activities.shared;
  if (c && member(c, j)) return true;
  const info = c || source(s, 1 - j, id);
  if (!info || (id && info.id !== id) || (c && !valid(s, c))) return notify(s, "对方已经换了活动");
  if (!canTravel(s, j, c) || placeOf(s, 1 - j) === "moving")
    return notify(s, "等站稳、放下手里的物品再加入");
  const a = actors(s)[j];
  if (a.book) return notify(s, "先安置手上的书，再加入");
  if (info.id === "read" && s.sofa?.pads.some((p) => p.at === "lap" && p.who >= 0))
    return notify(s, "先把腿上的抱枕放到身后");
  // An explicit invitation may interrupt an unrelated desk game or rest,
  // but never discard its checkpoint. No motor job is needed for these.
  if (!info.day && a.task !== "idle" && a.task !== info.id) {
    lifecycleIntent(s, "activity:pause:" + j);
    if (a.task !== "idle") return notify(s, "先暂停或结束手里的事");
  }
  if (!s.places) initPlaces(s);
  c ??= create(s, info, null);
  const route = (j ? "her" : "my") + seats[c.place];
  // The host is already there. Joining borrows neither their route nor
  // their hands, and an already seated reader needs no new journey.
  const travel = placeOf(s, j) !== c.place;
  if (travel && !assignLeg(s,c,route)) {
    if (!info.serial) end(s,c);
    return notify(s, "暂时无法加入，先留在原地");
  }
  setJob(c, j, "joining", { route, travel });
  s.activities.until = 0;
  return true;
}
function arrive(s, c, j) {
  retireJourney(s,c);
  const a = actors(s)[j];
  if (!c.day || c.id === "read") {
    if (c.id === "listen") a.listening = true;
    else a.task = c.id;
  }
  c.members = [0, 1];
  c.away = null;
  c.job = null;
  if (c.id === "read" && s.sofa) s.sofa.requested = false;
  notify(
    s,
    c.id === "read"
      ? "一起读到第 " + (actors(s)[c.owner].book.page * 2 + 1) + " 页"
      : "已加入 · " + companyKinds[c.id].label,
  );
}
// A single open book actually changes hands. Do not call borrow, close,
// save or restore: a turn in progress and its timer travel with the object.
function detach(s, c, j) {
  const a = actors(s)[j],
    other = 1 - j;
  if (c.owner === j) {
    if (c.id === "read") {
      actors(s)[other].book = a.book;
      a.book = null;
      s.library.loans[j] = null;
      s.library.loans[other] = c.volume;
      s.library.change++;
      actors(s)[other].still = 1;
    }
    c.owner = other;
  }
  if (!c.day || c.id === "read") {
    if (c.id === "listen") a.listening = false;
    else a.task = "idle";
  }
  c.members = [other];
  c.away = j;
}
function depart(s, c, j, kind, route, interlude = "water") {
  if (kind === "break" && !Object.hasOwn(interludes, interlude))
    return notify(s, "没有这种临时活动");
  if (!pair(c) || !canTravel(s, j, c)) return notify(s, "等走稳后再离开");
  s.activities.until = 0;
  if (c.id === "read" && c.owner === j && c.blend < 1) {
    setJob(c, j, "offering", { kind, route, interlude });
    return true;
  }
  detach(s, c, j);
  setJob(c, j, "parting", { kind, route, interlude });
  return true;
}
function leaveSeat(s, c, job) {
  const { actor: j, kind, route, interlude } = job;
  c.job = null;
  if (kind === "break") {
    const serial = interludes[interlude].begin(s, j);
    if (serial == null) return notify(s, "暂时拿不到杯子，稍后可以再加入");
    setJob(c, j, "interlude", { serial, interlude });
  } else if (kind === "exit") {
    end(s, c);
    notify(s, "已退出，对方可以继续");
  } else {
    const path = route || (j ? "herUp" : "walkOut");
    setJob(c, j, "leaving", { route: path });
    placesAction(s, path);
  }
}
function stop(s, c) {
  const job = c.job;
  if (!job) return true;
  if (job.phase === "joining") retireJourney(s,c);
  else if (["interlude", "leaving"].includes(job.phase)) stopRoute(s, job);
  c.job = null;
  return notify(s, pair(c) ? "已停下，仍在一起" : "已停下，稍后可以重新加入");
}

// This controller arbitrates only membership, not the remaining reader's
// input. In particular, "away" is not a paused copy of the activity.
export function sharedIntent(s, cmd, perform) {
  if (s.activities?.flow) return false;
  const [key, op, n, value, interlude] = cmd.split(":");
  const own = key === "activity" || key === "sofa",
    j = n === "0" ? 0 : n === "1" ? 1 : null;
  const c = s.activities?.shared;
  if (c?.day && (cmd === "life:end" || (cmd === "closeRead" && c.id === "read"))) {
    if (c.job) stop(s, c);
    leaveDay(s);
    return true;
  }
  if (c?.job) {
    if (["release", "prop:cancel", "activity:cancel:" + c.job.actor].includes(cmd))
      return stop(s, c);
    if (cmd === "life:end" || (cmd === "closeRead" && c.id === "read")) {
      stop(s, c);
      end(s, c);
      return true;
    }
    if (c.job.phase === "joining" && (PLACE_ACTIONS[cmd] ||
        (own && j != null && ["go","up","leave","exit"].includes(op)))) {
      const visitor = c.job.actor;
      stop(s,c);
      // A changed destination is a replacement, not another queued visit.
      if (own && j === visitor && ["leave","exit"].includes(op)) return true;
      return false;
    }
    if (own && j === c.owner && !pair(c) && op === "task" && value === "idle" && !c.day) {
      const a = actors(s)[j];
      end(s, c);
      a.task = "idle";
      return true;
    }
    if (
      !(own && ["prev", "next", "pin", "ribbon", "listen"].includes(op)) &&
      !["nextPage", "prevPage", "life:press", "nextWorld", "smile", "nod", "stay"].includes(cmd) &&
      !/^prop:(lamp|night):/.test(cmd)
    )
      return true;
  }
  if (own && ["join", "rejoin"].includes(op)) {
    if (j === null) return true;
    if (op === "rejoin" && (!c || c.away !== j)) return notify(s, "这次活动已经结束");
    return join(s, j, value);
  }
  if (!s.daily && !s.reading && ["read", "life:read"].includes(cmd)) {
    if (c?.id === "read") return pair(c) ? true : join(s, c.away, "read");
    const from = [1, 0].find((k) => source(s, k, "read"));
    if (from != null) return join(s, 1 - from, "read");
    // A desk reader, a turning page or a private display is not a free
    // invitation to stand both people up and fetch a different volume.
    if (actors(s).some(a => a.book)) return notify(s, "先等对方选好共读的位置");
  }
  if (!c) return false;
  if (c.day && c.id === "read" && cmd === "read") return pair(c) ? true : join(s, c.away, "read");
  if (c.id === "read" && ["nextPage", "prevPage"].includes(cmd)) {
    perform(s, "activity:" + (cmd === "nextPage" ? "next" : "prev") + ":" + c.owner);
    return true;
  }
  if (!c.day && (cmd === "life:end" || (cmd === "closeRead" && c.id === "read"))) {
    end(s, c);
    return notify(s, "已结束一起活动，进度留给对方");
  }
  if (c.away != null) {
    if (own && j === c.owner && op === "exit") {
      if (c.day) leaveDay(s);
      else {
        const a = actors(s)[j];
        if (c.id === "listen") a.listening = false;
        else a.task = "idle";
        end(s, c);
      }
      return true;
    }
    if (own && j === c.away && op === "resume" && (!value || value === c.id))
      return join(s, j, c.id);
    if (own && j === c.away && op === "exit" && !c.day) {
      end(s, c);
      return true;
    }
    if (c.day && own && op === "go" && j === c.away && value === c.place) return join(s, j, c.id);
    return false;
  }
  if (own && j != null) {
    if (op === "break" || (op === "pause" && value !== "listen") || op === "leave" || op === "up")
      return depart(s, c, j, op === "break" ? "break" : "leave", undefined, interlude);
    if (op === "exit" && !c.day) return depart(s, c, j, "exit");
    if (op === "go" && (value === "up" || Object.hasOwn(seats, value))) {
      if (value === c.place) return true;
      return depart(s, c, j, "leave", value === "up" ? null : (j ? "her" : "my") + seats[value]);
    }
    if (op === "task" && !c.day && value !== c.id) {
      if (value === "idle") return depart(s, c, j, "exit");
      return notify(s, "先暂时离开，再换活动");
    }
    if (op === "listen" && c.id === "listen") return depart(s, c, j, "exit");
    if (op === "resume" || op === "pause") return notify(s, "先暂时离开");
  }
  if (key === "prop" && op === "water" && j != null) return depart(s, c, j, "break");
  if (key === "prop" && op === "take" && j != null)
    return notify(s, "先暂时离开，或者选「倒水再回来」");
  if (key === "sofa" && c.id === "read" && ["lap", "pillow", "lean", "space", "pair"].includes(op))
    return notify(s, "先退出共读，再换姿势");
  const trip = PLACE_ACTIONS[cmd];
  if (trip && trip[0] < 2) {
    if (trip[1] === c.place) return true;
    return depart(s, c, trip[0], "leave", cmd);
  }
  if (
    !c.day &&
    (trip?.[0] === 2 || ["home", "hug", "come"].includes(cmd) || cmd.startsWith("life:"))
  )
    end(s, c);
  return false;
}
export function sharedMovement(s, inp) {
  const c = s.activities?.shared;
  if (!c || !(inp.x || inp.z)) return false;
  if (c.job?.phase === "joining") {
    stop(s,c);
    return false;
  }
  if (c.job?.actor === 0) {
    if (c.job.phase === "parting") return true;
    stop(s, c);
    return true;
  }
  if (pair(c) && c.id !== "game") {
    detach(s, c, 0);
    setJob(c, 0, "parting", { kind: "leave" });
    return true;
  }
  return false;
}
export function tickShared(s, dt) {
  let c = s.activities?.shared;
  if (c && !valid(s, c)) {
    end(s, c);
    c = null;
  }
  if (!c && openDay(s.daily)) {
    const id = s.daily.id;
    c = create(s, { id, owner: 0, place: companyKinds[id].places[0] }, s.daily.serial);
    if (id === "read") actors(s)[1].task = "read";
  }
  if (!c) return;
  nudge(s, c, dt);
  const job = c.job;
  if (!job) {
    if (!pair(c)) {
      const where = placeOf(s, c.owner);
      if (where !== "moving") {
        if (!companyKinds[c.id].places.includes(where)) return end(s, c);
        c.place = where;
      }
    }
    return;
  }
  job.t += dt;
  const j = job.actor;
  if (job.phase === "interlude") {
    const status = interludes[job.interlude].state(s, job.serial);
    if (status === "running") return;
    c.job = null;
    if (status === "complete") return join(s, j, c.id);
    return notify(s, "已停下，对方还在继续");
  }
  if (job.t > 45 || s.places?.blocked > s.now) return stop(s, c);
  if (job.phase === "offering") {
    if (c.blend === 1) {
      detach(s, c, j);
      job.phase = "parting";
    }
    return;
  }
  if (job.phase === "parting") {
    if (!c.blend) return leaveSeat(s, c, job);
    return;
  }
  if (job.phase === "joining") {
    if (placeOf(s,c.owner) !== c.place || (job.travel && !ownsLeg(s,c,j))) return stop(s,c);
    if (job.travel && !legReady(s,c,j)) return;
    if (placeOf(s,j) !== c.place || actors(s)[j].book) return stop(s,c);
    return arrive(s,c,j);
  }
  if (
    s.places?.active >= 0 ||
    s.placeQueue?.length ||
    s.places?.roles.some((r) => r.seat !== r.want)
  )
    return;
  c.job = null;
  notify(s, "暂时离开 · 随时可以重新加入");
}
export function invitation(s) {
  if (s.night) return;
  if (s.daily || s.reading || s.activities?.shared || s.activities?.flow || s.sofa?.pillow) return;
  for (const j of actors(s)[0].book ? [0, 1] : [1, 0]) {
    const info = source(s, j);
    if (!info || actors(s)[1 - j].book) continue;
    if (info.id === "listen" && actors(s)[1 - j].task !== "idle") continue;
    if (info.id === "game" && actors(s)[1 - j].task === "window") continue;
    return info;
  }
}
