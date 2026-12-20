import { service, cleaning } from "./service.mjs";
import { actors, deskGaming } from "./activity-model.mjs";
import { reserveSofa, settling } from "./sofa.mjs";
import { seatZ } from "./sofa-layout.mjs";
import { berths, exitBerth } from "./bed-layout.mjs";
import { residentJob } from "./household-state.mjs";
import { walks, WALK_KEYS } from "./goals.mjs";
import { walkCommand, tripGoal, waitBeside, doorGuide } from "./destinations.mjs";
import { enter, perform } from "./entry.mjs";
import { releaseHug } from "./hug.mjs";
import { BOOK_CMDS, laneGap, portal } from "./reading.mjs";
import { desk, ob, loc, turn, clamp, d, angle } from "./coordinates.mjs";
import { scope, clear, obstruction, distance, hdZone } from "./floor.mjs";
import { soft, gait } from "./movement.mjs";

// Personal destinations, not a single animation label for both people.
// Logical coordinates are in metres, +z points toward the entrance. A seat has
// a safe standing gate, a route through the adjacent aisle, and a seated socket.
const PLACE_ACTIONS = {
  myBedSeat: [0, "bed"],
  herBedSeat: [1, "bed"],
  togetherBedSeat: [2, "bed"],
  myDeskSeat: [0, "desk"],
  herDeskSeat: [1, "desk"],
  myDesk: [0, "desk"],
  herDesk: [1, "desk"],
  mySofa: [0, "sofa"],
  mySofa0: [0, "sofa", 0],
  mySofa1: [0, "sofa", 1],
  herSofa0: [1, "sofa", 0],
  herSofa1: [1, "sofa", 1],
  herSofa: [1, "sofa"],
  togetherDesk: [2, "desk"],
  togetherSofa: [2, "sofa"],
  walkOut: [0, ""],
  herUp: [1, ""],
  bothUp: [2, ""],
};
const sockets = {
  bed: berths.map(b => b.seat),
  desk: [
    { gate: [4.763, 1.932], pos: [4.655, 1.01], face: -0.52, start: -Math.PI, span: 2.54 },
    { gate: [3.54, 1.19], exits: [[3.54, 1.58], [3.54, 1.68]], pos: loc(desk), face: 0, start: -1.46, span: 2.47 },
  ],
  sofa: [
    { gate: [1.927, seatZ[0]], pos: [2.351, seatZ[0]], face: -1.57, start: -1.57, span: 1.84 },
    { gate: [1.927, seatZ[1]], pos: [2.345, seatZ[1]], face: -1.57, start: -1.57, span: 1.9 },
  ],
};
const spotsName = { bed: "床上", sofa: "沙发", desk: "电脑", stand: "站立" };
for (const [key, dest] of Object.entries(walks)) {
  spotsName[key] = dest.label;
  WALK_KEYS.forEach((name, j) => (PLACE_ACTIONS[name + key] = [j, key]));
}
const worldNames = ["潮汐小港", "萤火杉林", "雪夜山驿"];
let tripCommands = [],
  worldKeys = new Set();
export function placeRequest(text) {
  const t = text
    .trim()
    .replace(/[，。？！!?,~～\s]+$/gu, "")
    .replace(/[（(]逛世界[）)]$/, "")
    .replace(/(?:好吗|吧|呀|啦|吗)$/, "");
  const route = walkCommand(t);
  if (route) return route;
  if (/^(?:过来|来我旁边|过来陪我|来陪我|我叫你|Astra过来)$/i.test(t)) return "come";
  if (t === "换个世界" || t === "下一个世界") return "nextWorld";
  if (/^(?:我|我要)起[来身]$/.test(t)) return "walkOut";
  if (/^(?:你|请你)起[来身]$/.test(t)) return "herUp";
  const m = t.match(
    /^(?:请|让)?(你|我|我想|我想和你一起|和我一起|来陪我|一起|咱们一起|我们一起|我们|陪我|Astra|我们俩)(?:去|到|回|坐到|坐在|想去|去玩|去坐)?(玩游戏|打游戏|游戏|逛世界|玩电脑|电脑前|电脑|沙发(?:上|那边)?)(?:去|坐下|坐一会儿|坐坐|坐会儿)?$/i,
  );
  if (!m) return "";
  return (
    (/^我(想)?$/.test(m[1]) ? "my" : /^(你|Astra)$/i.test(m[1]) ? "her" : "together") +
    (m[2].startsWith("沙发") ? "Sofa" : "Desk")
  );
}
function initPlaces(s) {
  const role = (seat) => ({
    seat,
    want: seat,
    site: seat,
    down: seat ? 1 : 0,
    phase: "idle",
    time: 0,
  });
  const r = {
    roles: [role(""), role(s.mode === "game" ? "desk" : "")],
    active: -1,
    focus: 0,
    age: 0,
    after: "",
    attend: 0,
    blocked: 0,
    chair: 0,
  };
  if (r.roles[1].seat) Object.assign(s.a, desk, { speed: 0, yaw: 0 });
  enter(s, "talk");
  s.pending = null;
  s.cue = "stay";
  s.cued = -10;
  s.noLane = 0;
  s.blockedBook = 0;
  s.places = r;
  if (!s.atlas)
    s.atlas = {
      names: worldNames,
      lamps: lampSites,
      index: 0,
      elapsed: 0,
      tokens: [0, 0, 0],
      dots: [
        { x: 0.38, y: 0.68 },
        { x: 0.59, y: 0.58 },
      ],
    };
}
import {
  activitySchedule, openJourney, assignActivity, currentLeg, arriveAt, retireActivity, mayStep,
} from "../../../../packages/ema/src/cognition/joint-session.ts";

// Adapters name only their own legs. A manual destination revokes that
// participant's ticket, not the other person's current journey.
function issue(s, owner, j, cmd) {
  const plan = s.travel ??= activitySchedule();
  if (!owner.travelId) owner.travelId = openJourney(plan);
  return assignActivity(plan, owner.travelId, String(j), cmd, ["locomotion:" + j]);
}
function legFor(s, owner, j) {
  return owner?.travelId && s.travel ? currentLeg(s.travel, owner.travelId, String(j)) : undefined;
}
export const ownsLeg = (s, owner, j) => !!legFor(s, owner, j);
export const legReady = (s, owner, j) => legFor(s, owner, j)?.phase === "ready";
export function assignLeg(s, owner, cmd) {
  const j = PLACE_ACTIONS[cmd]?.[0];
  if ((j !== 0 && j !== 1) || !owner) return false;
  const leg = issue(s, owner, j, cmd);
  if (!leg) return false;
  if (!s.places) {
    // A queued destination is replaced in place, never replayed later.
    s.placeQueue = (s.placeQueue ?? []).filter(k => PLACE_ACTIONS[k]?.[0] !== j);
    (s.travelPending ??= [null, null])[j] = leg;
  }
  return placesAction(s, cmd, leg);
}
export function retireJourney(s, owner) {
  if (!owner?.travelId || !s.travel) return;
  for (const leg of retireActivity(s.travel, owner.travelId)) {
    const j = Number(leg.actor), r = s.places?.roles[j];
    if (s.travelPending?.[j]?.revision === leg.revision) {
      s.travelPending[j] = null;
      if (s.placeQueue) s.placeQueue = s.placeQueue.filter(k => k !== leg.target);
    }
    if (r?.leg?.revision !== leg.revision) continue;
    delete r.leg;
    r.journey = null;
    if (leg.phase === "ready") continue;
    if (r.phase === "walk" || r.phase === "clear") r.reroute = true;
    r.want = r.phase === "in" ? r.site : r.phase === "out" ? "" : r.seat;
  }
  owner.travelId = 0;
}
function witnessLegs(s, f) {
  if (!s.travel) return;
  for (const [j,r] of f.roles.entries()) {
    if (!r.leg || r.phase !== "idle" || r.seat !== r.want || (j ? s.a : s.p).lift) continue;
    const to = PLACE_ACTIONS[r.leg.target][1];
    if (walks[to] ? distance(loc(j ? s.a : s.p), walks[to].p[j]) > .038 : r.seat !== to) continue;
    if (arriveAt(s.travel, r.leg, r.leg.target)) r.leg.phase = "ready";
  }
}
function coTravel(f) {
  const [p,a] = f.roles;
  return !!p.leg && p.leg.journey === a.leg?.journey && p.leg.phase === "travelling" && a.leg.phase === "travelling";
}

function planDest(s, key, leg) {
  const [j, to, slot] = PLACE_ACTIONS[key],
    f = s.places;
  f.after = "";
  f.attend = 0;
  f.blocked = 0;
  f.focus = j;
  f.lookAt = s.now;
  for (let k = 0; k < 2; k++)
    if (k === j || j === 2) {
      const role = f.roles[k];
      const daily = j === 2 && s.daily?.phase === "going" &&
        (s.daily.lounge || s.daily.id === "sleep") ? s.daily : null;
      const ticket = daily ? issue(s,daily,k,key) : leg;
      if (role.leg && !ticket) retireActivity(s.travel,role.leg.journey,String(k));
      role.leg = ticket;
      if (to === "sofa") reserveSofa(s, k, slot);
      const activity = actors(s)[k];
      // The old "play" buttons combine a trip and an activity. A plain seat
      // request, by contrast, must not put a controller in either reader's hands.
      activity.playOnArrival = to === "desk" && !key.endsWith("Seat") && !activity.book;
      // Bed is a walkable surface as well as a seat. Full-body scenes
      // keep their own staging marks; a reader lands sitting instead.
      const dest =
        to === "Bed" && !s.daily && !s.night?.slots[k] && (activity?.book || activity?.listening)
          ? "bed"
          : to;
      role.want = dest;
      role.retryAt = 0;
      role.journey = j === 2 && s.daily?.phase === "going" ? s.daily.serial : null;
      if (role.phase === "walk" && role.goal !== dest) role.reroute = true;
    }
  if (j === 0 && to !== "desk") worldKeys.clear();
}
function placesAction(s, cmd, leg) {
  const f = s.places;
  if (Object.hasOwn(PLACE_ACTIONS, cmd)) {
    if (!f) {
      s.placeQueue ??= [];
      if (s.placeQueue.length < 6) s.placeQueue.push(cmd);
      if (s.reading) {
        s.reading.quit = true;
        s.reading.after = "";
      }
      if (s.hug) releaseHug(s);
      s.wantBook = false;
      s.wantHug = 0;
      s.hugStep = null;
      return true;
    }
    planDest(s, cmd, leg);
    return true;
  }
  if (!f) {
    if (s.placeQueue?.length && cmd === "release") s.placeQueue = [];
    return false;
  }
  if (cmd === "nextWorld") {
    const a = s.atlas;
    a.index = (a.index + 1) % worldNames.length;
    a.elapsed = 0;
    a.dots = [
      { x: 0.38, y: 0.68 },
      { x: 0.59, y: 0.58 },
    ];
    return true;
  }
  if (cmd === "home") {
    planDest(s, "herDesk");
    return true;
  }
  if (cmd === "come") {
    const target = f.roles[0].want;
    if (walks[target]) {
      s.called++;
      planDest(s, "her" + target);
    } else if (target) {
      s.called++;
      planDest(
        s,
        target === "bed"
          ? "herBedSeat"
          : target === "desk"
            ? deskGaming(s, 0)
              ? "herDesk"
              : "herDeskSeat"
            : "herSofa",
      );
      f.attend = 1;
      f.calledAt = s.now;
      f.focus = 2;
      s.cue = "listen";
      s.cued = s.now;
    } else {
      planDest(s, "bothUp");
      f.after = "come";
    }
    return true;
  }
  if (cmd === "read" || cmd === "hug") {
    planDest(s, "bothUp");
    f.after = cmd;
    return true;
  }
  if (cmd === "release" || (cmd === "closeRead" && f.after === "read")) {
    if (f.after) {
      f.after = "";
      for (const r of f.roles) if (r.phase === "idle") r.want = r.seat;
    }
    if (cmd === "release")
      for (const r of f.roles)
        if (walks[r.want]) {
          r.want = r.phase === "idle" ? r.seat : "";
          if (r.phase === "walk" || r.phase === "clear") r.reroute = true;
        }
    return true;
  }
  if (
    ["wave", "smile", "listen", "nod", "lookWindow", "offer", "inviteHug", "stay"].includes(cmd)
  ) {
    s.cue = cmd;
    s.cued = s.now;
    return true;
  }
  return BOOK_CMDS.has(cmd);
}
function adoptPlaces(s) {
  if (!s.placeQueue?.length || s.hug || s.reading || s.places) return;
  if (["rise", "sit"].includes(s.mode)) return;
  if (["wait", "notice"].includes(s.mode)) enter(s, "game");
  initPlaces(s);
  for (const k of s.placeQueue) {
    const pending = s.travelPending?.[PLACE_ACTIONS[k][0]];
    planDest(s, k, pending?.target === k ? pending : undefined);
  }
  delete s.travelPending;
  s.placeQueue = [];
}
// Build a small visibility graph only on a change of destination. Reserve the other
// Snow as a disc; the corner of the coffee table is approached via the narrow portal.
// A route across a raised surface is allowed only when entering/leaving it.
// Desk clearance and the other Snow are independent of the active surface.
function seatRoute(start, end, other, second, footprint = ob, space = 0.398) {
  const rects = scope(start, end, footprint);
  if (second) rects.push([4.43, 0.73, 5.18, 1.681, "第二把椅子"]);
  const can = (a, b) => clear(a, b, rects) && (!other || laneGap(a, [b], other) >= space);
  if (can(start, end)) return [end];
  if (obstruction(start, rects) || obstruction(end, rects)) return null;
  const pts = [start, end];
  function add(x, z) {
    const q = [x, z];
    if (!obstruction(q, rects) && (!other || distance(q, other) > space)) pts.push(q);
  }
  for (const [l, t, r, b] of rects)
    for (const x of [l - 0.012, r + 0.012]) for (const z of [t - 0.012, b + 0.012]) add(x, z);
  if (other)
    for (let i = 0; i < 16; i++)
      add(
        other[0] + Math.cos((i * Math.PI) / 8) * (space + 0.017),
        other[1] + Math.sin((i * Math.PI) / 8) * (space + 0.017),
      );
  const len = pts.map(() => Infinity),
    prev = [],
    seen = new Set();
  len[0] = 0;
  for (let n = 0; n < pts.length; n++) {
    let k = -1;
    for (let i = 0; i < pts.length; i++) if (!seen.has(i) && (k < 0 || len[i] < len[k])) k = i;
    if (k < 0 || !Number.isFinite(len[k])) break;
    if (k === 1) {
      let out = [];
      for (let w = 1; w !== 0; w = prev[w]) out.push(pts[w]);
      return out.reverse();
    }
    seen.add(k);
    for (let i = 1; i < pts.length; i++)
      if (!seen.has(i)) {
        const v = len[k] + distance(pts[k], pts[i]) + 0.008;
        if (v < len[i] && can(pts[k], pts[i])) {
          prev[i] = k;
          len[i] = v;
        }
      }
  }
  return null;
}
// Opt in only for sites with independent, assigned landing marks. A
// destination describes geometry, never an invitation for a second actor.
const approaches = new Set(Object.values(walks).map(w => w.approach).filter(Boolean));
function approach(want) {
  return walks[want]?.approach ?? (approaches.has(want) ? want : undefined);
}
function sameApproach(left, right) {
  const key = approach(left);
  return !!key && key === approach(right);
}
// A fresh observation can only start a new resident leg from a free
// role. In particular, it cannot displace either side of a visit.
export function residentLaneFree(f, destination) {
  const resident = f.roles[1];
  return resident.phase === "idle" && resident.want === resident.seat &&
    (f.active < 0 || sameApproach(f.roles[0].want, destination));
}
function gateFor(r, j) {
  return sockets[r.site]?.[r.site === "sofa" ? (r.slot ?? j) : j];
}
// active is the camera lead and owns right of way, not an exclusive lock.
// Reserve only its remaining sweep. The follower can use each piece of
// corridor as soon as it clears, even while the lead is still climbing.
function yieldsToLead(s, j, prev, candidate) {
  const f = s.places, k = f.active;
  if (k < 0 || k === j) return false;
  const lead = f.roles[k], start = loc(k ? s.a : s.p), st = gateFor(lead, k);
  const path = lead.phase === "out" ? [lead.exitGate ?? st.gate]
    : st ? [...lead.path, st.pos] : lead.path;
  return !mayStep(prev, candidate, start, start, .398, path);
}
function runLeg(f, j, phase, site, path = []) {
  if (f.active < 0) f.active = j;
  Object.assign(f.roles[j], {
    phase,
    site,
    time: 0,
    path,
    reroute: false,
    goal: f.roles[j].want,
    pace: 0,
  });
}
// Reserve the actual sleeping pose, not the pre-animation seat or the
// standing marker. Ignore a stale live frame just as homePose does.
function sleepingBerth(s, j) {
  const slot = s.night?.slots[j];
  if (slot?.id === "sleep" && slot.k > 0.68) return berths[j];
  if (j !== 1 || slot || s.house?.affection || (s.daily && !s.daily.solo) || residentJob(s)?.[0] !== "sleep") return;
  const r = s.places?.roles[j];
  if (r?.seat === "bed" && r.phase === "idle" && r.down > 0.94) return berths[j];
}
function schedulePlace(s, j) {
  const f = s.places,
    role = f.roles[j],
    to = role.want,
    w = j ? s.a : s.p,
    mate = j ? s.p : s.a;
  if (role.seat === to) return false;
  const leaving = f.roles[1 - j];
  // A single-file approach is also the exit. Don't give incoming traffic
  // priority at the instant an occupant finishes standing in that aisle.
  if (to === "sofa" && coTravel(f) && leaving.want !== to &&
      (leaving.seat === to || (leaving.phase === "idle" && mate.x < 2.02 && mate.z < portal[1]))) return false;
  if (role.seat) {
    if (role.seat === "sofa" && settling(s, j)) return false;
    const st = sockets[role.seat][role.seat === "sofa" ? (role.slot ?? j) : j];
    let gate=st.gate;
    const margin = role.seat === "sofa" && coTravel(f) && leaving.want === "sofa" ? .32 : .367;
    if (laneGap(loc(w), [gate], loc(mate)) < margin) {
      if (!st.exits) return false;
      // Slide off the occupied chair toward the aisle. Only the chair
      // itself is a support; check all other solids and the full sweep
      // past the partner. The destination must clear the chair as well.
      const fixed=ob.filter(box=>box[4]!=="椅子");
      gate=st.exits.find(q=>laneGap(loc(w),[q],loc(mate))>=0.398 &&
        !obstruction(q,ob) && clear(loc(w),q,scope(loc(w),q,fixed)));
      if (!gate) return false;
    }
    runLeg(f, j, "out", role.seat);
    role.exitGate=gate;
    return true;
  }
  const second = j === 1 && f.roles[0].seat === "desk";
  const sleeper = sleepingBerth(s, 1 - j);
  const lead = f.roles[1 - j];
  let other = sleeper?.hip ?? loc(mate);
  if (!sleeper && (sameApproach(to, lead.want) || coTravel(f))) {
    const gate = gateFor(lead, 1 - j);
    if (lead.site === "sofa" && w.x < 2 && w.z < 2.8 && gate?.gate[1] > w.z) return false;
    if (lead.phase === "walk" || lead.phase === "in")
      other = gate?.pos ?? lead.path.at(-1) ?? other;
  }
  const rects = sleeper ? [...ob, sleeper.body] : ob;
  if (sleeper && obstruction(loc(w), [sleeper.body])) {
    const out = exitBerth(loc(w), sleeper);
    if (!clear(loc(w), out, ob)) return false;
    runLeg(f, j, "clear", "", [out]);
    return true;
  }
  if (walks[to]) {
    const mark = walks[to].p[j];
    const path = approach(to)
      ? seatRoute(loc(w), mark, other, second, rects) ||
        seatRoute(loc(w), mark, other, second, rects, .32)
      : tripGoal(to, j, loc(w), other, second, rects);
    if (!path) return false;
    runLeg(f, j, "walk", to, path);
    return true;
  }
  const st = sockets[to][to === "sofa" ? (role.slot ?? j) : j],
    sofa = to === "sofa",
    // Already in the sofa aisle after offering a cup. A second walk
    // out to the portal would turn a single shuffle into a U-turn.
    direct =
      sofa &&
      service(s)?.phase === "sit" &&
      j === service(s).maker &&
      Math.abs(w.x - st.gate[0]) < 0.06,
    goal = sofa && !direct ? portal : st.gate;
  let path = seatRoute(loc(w), goal, other, second, rects, sleeper ? 0.35 : 0.398);
  if (!path && mate.x > 3.3 && mate.x < 3.79 && mate.z > 2.98 && mate.z < 3.62)
    path = seatRoute(loc(w), goal, other, second, rects, 0.314);
  if (!path) return false;
  if (sofa && !direct) {
    if (laneGap(portal, [st.gate], other) < 0.385) return false;
    path.push(st.gate);
  }
  if (laneGap(st.gate, [st.pos], other) < 0.373) return false;
  if (to === "bed" || to === "desk") role.slot = j; // do not carry over an arbitrary sofa slot
  runLeg(f, j, "walk", to, path);
  return true;
}
function nextPlace(s, j, dt, c) {
  const f = s.places,
    r = f.roles[j],
    w = j ? s.a : s.p,
    st = sockets[r.site]?.[r.site === "sofa" ? (r.slot ?? j) : j],
    prev = loc(w);
  if (w.lift) return;
  r.time += dt;
  const finish = () => {
    r.phase = "idle";
    delete r.exitGate;
    r.time = 0;
    r.pivot = 0;
    r.path = [];
    r.site = r.seat;
    if (f.active === j) f.active = f.roles[1 - j].phase === "idle" ? -1 : 1 - j;
    w.speed = 0;
  };
  if (r.phase === "walk" || r.phase === "clear") {
    if (r.phase === "walk" && approach(r.site)) {
      const sleeper = sleepingBerth(s, 1 - j);
      if (sleeper && r.path.length && !clear(prev, r.path[0], [sleeper.body])) r.reroute = true;
    }
    if (r.reroute && !obstruction(loc(w), ob)) {
      finish();
      return;
    }
    const p = r.path[0],
      gap = p ? distance(p, prev) : 0;
    const heading = gap > 0.0001 ? Math.atan2(p[0] - w.x, w.z - p[1]) : (st?.start ?? w.yaw);
    const spin = turn(w.yaw, heading, 1 - Math.exp(-dt * 10)) - w.yaw;
    const laden =
      service(s)?.maker === j &&
      (s.laundry?.job?.held || ["carry", "sit", "collect", "toSink"].includes(service(s).phase));
    const maxTurn = laden ? 2.65 : 4.45;
    w.yaw += clamp(spin, -maxTurn * dt, maxTurn * dt);
    r.pivot = soft(Math.abs(spin) / 0.065);
    r.turn = (r.turn || 0) + Math.abs(spin);
    if (p) {
      const narrow = w.x < 2.14 && w.x > 1.72 && w.z < 2.94;
      const pace = Math.min(
        narrow ? 0.45 : Math.min(j ? c.companion : c.speed, laden ? 0.62 : 0.87),
        r.pace + dt * 2.9,
        r.path.length === 1 ? 0.09 + gap * 4 : 1,
      );
      const k = Math.min(gap, dt * pace * clamp((Math.cos(w.yaw - heading) - 0.14) * 1.4, 0, 1));
      const point = [w.x + Math.sin(heading) * k, w.z - Math.cos(heading) * k];
      if (yieldsToLead(s, j, prev, point)) {
        r.pace = 0;
        gait(w, prev, dt);
        return;
      }
      [w.x, w.z] = point;
      r.pace = pace;
      if (gap - k < 0.0001) r.path.shift();
    }
    gait(w, prev, dt);
    if (!r.path.length && Math.cos(w.yaw - heading) > 0.999 && w.speed < 0.04) {
      if (walks[r.site]) {
        r.want = "";
        finish();
      } else if (r.phase === "clear") finish();
      else runLeg(f, j, "in", r.site);
    }
    return;
  }
  const inside = r.phase === "in";
  const down = clamp(inside ? r.time / st.span : 1 - r.time / st.span, 0, 1);
  const h = soft((down - 0.04) / 0.7);
  const gate=inside?st.gate:r.exitGate??st.gate;
  const point = [gate[0] + (st.pos[0] - gate[0]) * h, gate[1] + (st.pos[1] - gate[1]) * h];
  if (yieldsToLead(s, j, prev, point)) {
    r.time -= dt;
    return;
  }
  r.down = down;
  [w.x, w.z] = point;
  w.yaw = st.start + (st.face - st.start) * soft((r.down - 0.46) / 0.49);
  w.speed = 0;
  if (inside && r.down >= 1) {
    r.seat = r.site;
    finish();
  } else if (!inside && r.down <= 0) {
    r.seat = "";
    if (r.site === "sofa" && (r.want === "DishWindow" || r.want === "DishAisle")) {
      // Already in the right aisle. Do not walk to the hallway and double back.
      finish();
    } else if (r.site === "sofa" && !approach(r.want) && !(r.leg && r.want)) {
      // Step beyond the 46 cm corridor before giving the shared floor back.
      const park = j ? [1.952, 3.318] : [1.35, 2.96];
      const other = loc(j ? s.p : s.a);
      let path = [portal];
      const end = seatRoute(portal, park, other, false);
      if (end) path.push(...end);
      runLeg(f, j, "clear", "", path);
    } else finish();
  }
}
const lampSites = [
  [0.14, 0.52],
  [0.38, 0.345],
  [0.77, 0.355],
  [0.84, 0.75],
  [0.54, 0.855],
];
function tickWorld(s, dt) {
  if (s.daily?.id === "web") return;
  const a = s.atlas,
    f = s.places;
  if (!f.roles.some((_, j) => deskGaming(s, j))) return;
  a.elapsed += dt;
  s.game += dt;
  const [p, n] = a.dots,
    mask = a.tokens[a.index];
  if (deskGaming(s, 0)) {
    const k = (x) => Number(worldKeys.has(x)),
      x = k("KeyD") + k("ArrowRight") - k("KeyA") - k("ArrowLeft"),
      y = k("KeyS") + k("ArrowDown") - k("KeyW") - k("ArrowUp");
    const h = dt / Math.max(1, Math.hypot(x, y));
    p.x = clamp(p.x + x * 0.28 * h, 0.055, 0.945);
    p.y = clamp(p.y + y * 0.43 * h, 0.305, 0.885);
  }
  if (deskGaming(s, 1) && !f.attend) {
    const solo = !deskGaming(s, 0);
    const target = solo ? lampSites.find((_, i) => !(mask & (1 << i))) : null;
    const q = target || [
      solo ? 0.51 + 0.27 * Math.cos(a.elapsed * 0.4) : p.x + 0.07,
      solo ? 0.6 + 0.18 * Math.sin(a.elapsed * 0.78) : p.y - 0.047,
    ];
    let dx = q[0] - n.x,
      dy = q[1] - n.y,
      k = Math.min(1, (0.193 * dt) / Math.max(0.0001, Math.hypot(dx, dy * 0.68)));
    n.x = clamp(n.x + dx * k, 0.055, 0.945);
    n.y = clamp(n.y + dy * k, 0.305, 0.885);
  }
  lampSites.forEach(([x, y], i) => {
    if (
      a.dots.some((dot, j) => deskGaming(s, j) && Math.hypot(dot.x - x, (dot.y - y) * 0.62) < 0.048)
    )
      a.tokens[a.index] |= 1 << i;
  });
}
// In the resident preview only the resident has a route. Reuse all of the
// normal seat gates, stand-up, walking and sit-down animations. No WASD tick.
export function advanceResident(s, target, slot, dt) {
  const f = s.places, r = f.roles[1];
  if (f.active === -1) {
    r.want = target;
    if (r.seat === "sofa" && target === "sofa" && r.slot !== slot) {
      runLeg(f, 1, "out", "sofa");
    } else {
      if (!r.seat) r.slot = slot;
      if (!schedulePlace(s, 1)) return false;
    }
  }
  nextPlace(s, 1, dt, { companion: 0.82, speed: 0.82 });
  return f.active === -1 && (walks[target] ? !r.seat && !r.want : r.seat === target && r.slot === slot);
}
function placeTick(s, inp, c, dt) {
  const f = s.places,
    [p, a] = f.roles;
  // The live client retains old seat coordinates across a hot swap.
  // Re-anchor only an already seated pair, never issue a walk or move a
  // standing visitor. The sleeping pose itself does not shift.
  if (f.active < 0 && !s.night && a.seat === "bed" && sleepingBerth(s, 1)) {
    for (let j = 0; j < 2; j++) {
      const r = f.roles[j], actor = j ? s.a : s.p;
      if (r.seat !== "bed" || r.phase !== "idle" || r.down !== 1) continue;
      if (r.slot === j && actor.x === sockets.bed[j].pos[0]) continue;
      r.slot = j;
      actor.x = sockets.bed[j].pos[0];
    }
  }
  f.age += dt;
  const moving = Math.hypot(inp.x, inp.z) > 0.0001;
  const wipe = service(s)?.wipe;
  if (moving && f.after) {
    f.after = "";
    p.want = "";
  }
  if (moving && (p.want || p.seat) && !deskGaming(s, 0)) {
    f.attend = 0;
    p.want = "";
    if (p.phase === "walk") p.reroute = true;
  }
  const parallel = sameApproach(p.want, a.want) || coTravel(f);
  if (f.active < 0 || parallel) {
    const need = [0, 1].filter((j) => {
      const r = f.roles[j];
      return r.phase === "idle" && r.seat !== r.want;
    });
    const puttingDown = (j) => {
      const book = s.activities?.actors[j]?.book;
      return book?.open > 0 || book?.newLines || (f.roles[j].seat === "sofa" && settling(s, j));
    };
    if (parallel) {
      // The aisle seat has a clear exit first. Ordering gives priority,
      // not a barrier: clear hands, rise, walk and climb on separate clocks.
      if (a.want === "sofa" && p.want === "sofa" ? a.slot === 0 :
          (a.seat === "sofa" && (a.slot ?? 1) === 1) ||
          (!a.seat && !p.seat && s.a.x < 2 && s.p.x < 2 && s.a.z > s.p.z)) need.reverse();
      for (const j of need) {
        const r = f.roles[j];
        if (puttingDown(j) || r.retryAt > s.now) continue;
        r.retryAt = schedulePlace(s, j) ? 0 : s.now + .15;
      }
    } else if (need.length && !need.some(puttingDown) && s.now >= f.blocked) {
      if (
        need.length === 2 &&
        (a.seat === "sofa" ||
          (hdZone(loc(s.a)) === "shower" && hdZone(loc(s.p)) === "shower" && s.a.z < s.p.z))
      )
        need.reverse();
      if (
        need.length === 2 &&
        walks[p.want] &&
        p.want === a.want &&
        ["Shower", "Entry"].includes(p.want) &&
        !a.seat &&
        !p.seat
      )
        need.sort();
      if (!waitBeside(s, f) && !need.some((j) => schedulePlace(s, j))) {
        // Astra can yield the aisle if she is in the way. Never relocate a stationary user.
        if (
          !s.climate?.job &&
          !s.laundry?.job &&
          !s.plants?.job &&
          (!residentJob(s) || s.house?.affection || s.house?.pair) &&
          need.includes(0) &&
          !a.seat &&
          !s.night?.slots[1]
        ) {
          for (const q of [
            [2.85, 3.879],
            [1.07, 3.19],
            [3.52, 2.4],
            [1.24, 2.87],
            [3.54, 1.17],
          ]) {
            const guide = seatRoute(loc(s.a), q, loc(s.p), false);
            const goal = walks[p.want]?.p[0] || (p.want === "desk" ? sockets.desk[0].gate : portal);
            if (guide && distance(q, loc(s.a)) > 0.52 && seatRoute(loc(s.p), goal, q, false)) {
              runLeg(f, 1, "clear", "", guide);
              break;
            }
          }
        }
        if (f.active < 0) f.blocked = s.now + 1.5;
      }
    }
  }
  const lead = f.active;
  if (lead >= 0) {
    nextPlace(s, lead, dt, c);
    if (f.roles[1 - lead].phase !== "idle") nextPlace(s, 1 - lead, dt, c);
  }
  witnessLegs(s, f);
  if (p.phase === "idle" && !p.seat && !p.want) {
    const w = s.p,
      prev = loc(w);
    if (moving && !w.lift) {
      const k = (c.speed * dt * (inp.slow ? 0.52 : 1)) / Math.max(1, Math.hypot(inp.x, inp.z));
      // boot computes WASD in its original orbit; account for our tracking shot.
      const bias = globalThis[Symbol.for("HD0.seats.heading")] || 0;
      const dx = inp.x * Math.cos(bias) - inp.z * Math.sin(bias),
        dz = inp.z * Math.cos(bias) + inp.x * Math.sin(bias);
      const [X, Z] = doorGuide(w, k * dx, k * dz);
      const lane = f.active === 1 && a.path?.length;
      const sleeper = sleepingBerth(s, 1);
      const avoid = sleeper ? [sleeper.body] : [];
      for (const candidate of [
        [w.x + X, w.z + Z],
        [w.x + X, w.z],
        [w.x, w.z + Z],
      ]) {
        if (distance(candidate, prev) < 1e-9 || !clear(prev, candidate, ob)) continue;
        if (f.chair > 0.1 && !clear(prev, candidate, [[4.43, 0.73, 5.18, 1.681]])) continue;
        if (sleeper) {
          // Someone already inside the margin may back away but not walk deeper.
          if (!clear(prev, candidate, avoid) &&
              (!obstruction(prev, avoid) || distance(candidate, sleeper.hip) <= distance(prev, sleeper.hip))) continue;
        } else if (distance(candidate, loc(s.a)) < Math.min(0.435, d(w, s.a))) continue;
        if (lane && laneGap(loc(s.a), a.path, candidate) <= 0.406) continue;
        w.x = candidate[0];
        w.z = candidate[1];
        break;
      }
      w.yaw = turn(w.yaw, Math.atan2(dx, -dz), 1 - Math.exp(-dt * 10));
      f.focus = 0;
    } else if (
      !s.itemTrip &&
      !s.library?.job &&
      !s.objects?.job &&
      service(s)?.maker !== 0 &&
      !s.night?.slots[0]?.groom &&
      (wipe?.maker !== 0 || wipe.phase === "done") &&
      s.objects?.owner !== 0 &&
      s.activities?.flow?.actor !== 0
    )
      w.yaw = turn(w.yaw, angle(w, s.a), 1 - Math.exp(-dt * 4));
    gait(w, prev, dt);
  }
  if (
    a.phase === "idle" &&
    !a.seat && !a.want &&
    !s.objects?.job &&
    service(s)?.maker !== 1 &&
    !s.night?.slots[1]?.groom &&
    (wipe?.maker !== 1 || wipe.phase === "done") &&
    s.objects?.owner !== 1 &&
    s.activities?.flow?.actor !== 1
  )
    s.a.yaw = turn(s.a.yaw, angle(s.a, s.p), 1 - Math.exp(-dt * 4));
  if (f.attend === 1 && p.seat && p.seat === a.seat && a.phase === "idle") {
    f.attend = 2;
    f.calledAt = s.now;
    s.cue = "listen";
    s.cued = s.now;
  }
  if (f.attend === 2 && s.now - f.calledAt > 5.8) f.attend = 0;
  f.chair = clamp(
    f.chair + (p.seat === "desk" || (p.site === "desk" && p.phase !== "clear") ? 1 : -1) * dt * 1.7,
    0,
    1,
  );
  tickWorld(s, dt);
  if (
    !cleaning(s) &&
    !s.climate?.job &&
    !s.laundry?.job &&
    !s.plants?.job &&
    !s.night?.slots.some((a) => a?.groom && a.phase !== "waiting") &&
    f.active < 0 &&
    f.roles.every((q) => !q.want && !q.seat)
  ) {
    const after = f.after;
    s.places = null;
    worldKeys.clear();
    enter(s, "talk");
    if (after) perform(s, after);
  }
}
function where(s) {
  const f = s.places;
  if (f.blocked > s.now) return "过道有点挤 · 让一下就能过去";
  if (f.active !== -1) {
    const j = f.active,
      r = f.roles[j];
    return (
      (j ? "" : "你 · ") +
      {
        walk: "去" + spotsName[r.site] + (r.site === "desk" ? "前" : ""),
        out: "起身",
        in: "坐下",
        clear: "走出过道",
      }[r.phase]
    );
  }
  if (f.attend === 2) return "在听你说";
  if (f.roles.every((r) => r.seat === "bed")) return "一起坐在床上";
  if (f.roles[1].seat === "bed") return "坐在床上";
  if (f.roles[1].seat === "desk" && !deskGaming(s, 1))
    return s.activities?.actors[1]?.book ? "在书桌前看书" : "坐在书桌前";
  if (f.roles.every((_, j) => deskGaming(s, j))) return "一起逛 · " + worldNames[s.atlas.index];
  if (f.roles.every((r) => r.seat === "sofa"))
    return s.sofa?.pillow?.k === 1
      ? s.sofa.pillow.guest
        ? "枕在你膝上"
        : "让你枕在膝上"
      : s.sofa?.requested
        ? "靠在一起"
        : "一起坐在沙发上";
  const place = f.roles[1].seat;
  return place === "sofa"
    ? "坐在沙发上"
    : place === "desk"
      ? "在逛" + worldNames[s.atlas.index]
      : "在看着你";
}

export {
  sockets,
  worldKeys,
  PLACE_ACTIONS,
  worldNames,
  tripCommands,
  seatRoute,
  runLeg,
  placesAction,
  adoptPlaces,
  placeTick,
  where,
  spotsName,
  initPlaces,
  planDest,
};
