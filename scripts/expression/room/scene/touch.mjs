import { contactRequest, releaseHug } from "./hug.mjs";
import { placesAction, seatRoute, initPlaces, planDest } from "./places.mjs";
import { leaveDay, privateDay, inBed } from "./activities.mjs";
import { perform } from "./entry.mjs";
import { clamp, loc, d, ob, angle, turn } from "./coordinates.mjs";
import { clear, hdLevel, distance } from "./floor.mjs";
import { laneGap } from "./reading.mjs";

// An explicit touch request, not a new activity. Both participants
// keep their own task clocks, props and seats. A return stroke is opt-in.
const patKeys = ["patHer", "patMe", "patBoth", "kissHer", "kissMe", "kissBoth", "patStop"];
const patInputs = [];
// Canonical, independent gesture slots. s.pat remains the most recently
// started slot for hot transfers and single-gesture callers.
const touchKind = (cmd) => (cmd === "hug" ? "hug" : cmd?.startsWith("kiss") ? "kiss" : "pat");
function layer(s, kind) {
  if (kind === "hug") return s.hugIntent;
  if (s.touches) return s.touches[kind];
  return s.pat && touchKind(s.pat.command) === kind ? s.pat : null;
}
const otherLayer = (s, h) => layer(s, h.kind === "kiss" ? "pat" : "kiss");
function putLayer(s, kind, h) {
  if (!s.touches) s.touches = { pat: layer(s, "pat") || null, kiss: layer(s, "kiss") || null };
  s.touches[kind] = h;
  s.pat = h || s.touches.pat || s.touches.kiss;
}
function layers(s) {
  const a = layer(s, "pat"),
    b = layer(s, "kiss");
  return a && b ? (s.pat === a ? [b, a] : [a, b]) : a ? [a] : b ? [b] : [];
}
const walkingFor = (s, j) =>
  layers(s).some((h) => h.giver === j && h.phase === "seek" && h.path?.length);
function cancelLayers(s, manual = false) {
  for (const h of layers(s)) cancelPat(s, manual, h);
}
function queueForHug(s) {
  // A change of furniture/base posture owns locomotion. Keep the pending
  // intents and the local stroke clocks, never walk two paths simultaneously.
  for (const h of layers(s))
    if (!h.cancelled) {
      h.phase = "seek";
      h.limit = s.now + 60;
      h.rebasing = true;
      h.path = null;
      h.detour = null;
      h.resume = null;
    }
}
export function patRequest(text) {
  const t = text.trim().replace(/[，。？！!?,~～\s]+$/gu, "");
  if (
    /^(?:停下|停|别摸了?|不要摸了?|不摸了|收手|别碰我|先别摸我|不用摸我了|别亲了?|不要亲了?|不亲了|停一下)$/.test(
      t,
    )
  )
    return "patStop";
  if (/^(?:我们)?(?:相互|互相|轮流)(?:摸摸(?:头)?|摸一下头|摸头)(?:吧|吗|呀)?$/.test(t))
    return "patBoth";
  if (
    /^(?:让我|我想|我来|我)?(?:摸摸你(?:的?头)?|摸摸她(?:的?头)?|摸一下你的头|给你摸摸头)(?:吧|呀|可以吗)?$/.test(
      t,
    )
  )
    return "patHer";
  if (
    /^(?:可以|请|你|你能|能不能|可不可以|我想让你|过来)?(?:摸摸我(?:的?头)?|摸我的头|摸一下我的头|摸摸头|摸摸)(?:吗|嘛|吧|呀|好吗|可以吗|好不好)?$/.test(
      t,
    )
  )
    return "patMe";
  if (/^(?:我们)?(?:相互|互相|轮流)亲亲(?:吧|吗|呀)?$/.test(t)) return "kissBoth";
  if (
    /^(?:让我|我想|我来|我)?(?:亲亲[你她]|亲[你她]一下)(?:的?脸颊|的?脸)?(?:吧|呀|可以吗)?$/.test(t)
  )
    return "kissHer";
  if (
    /^(?:可以|请|你|你能|能不能|可不可以|我想让你|过来)?(?:亲亲我|亲我一下|亲亲)(?:的?脸颊|的?脸)?(?:吗|嘛|吧|呀|好吗|可以吗|好不好)?$/.test(
      t,
    )
  )
    return "kissMe";
  return "";
}
// Restrict room chat to a direct request. Never infer an action from quoted
// dialogue. An unqualified message remains a single, independent of the UI.
export function interactionRequest(text) {
  const t = text.trim().replace(/[，。？！!?,~～\s]+$/gu, "");
  if (/^(?:停|停下|停一下|停止|别碰我|取消|够了)$/.test(t)) return { cmd: "stop" };
  const prefix = t.match(/^(?:请)?(保持|持续|一直|连续)\s*/u);
  const body = prefix ? t.slice(prefix[0].length) : t;
  const cmd = patRequest(body) || contactRequest(body);
  if (!cmd || (prefix && (cmd === "release" || cmd === "patStop"))) return null;
  if (cmd === "patStop" && /亲/.test(t)) return { cmd: "kissStop" };
  if (cmd === "patStop" && /摸|收手/.test(t)) return { cmd: "handStop" };
  if (cmd === "release" && /抱|松开|放开/.test(t)) return { cmd: "hugStop" };
  return { cmd, mode: !prefix ? "once" : prefix[1] === "保持" ? "still" : "stay" };
}
function cancelPat(s, manual = false, h = s.pat) {
  if (!h) return;
  h.next = "";
  h.nextHeld = false;
  h.nextMode = "";
  h.held = false;
  h.both = false;
  h.cancelled = true;
  if (manual) h.resume = null;
  if (h.phase === "seek") {
    const other = otherLayer(s, h);
    if (!manual && other && !other.cancelled) {
      other.detour ??= h.detour;
      other.resume ??= h.resume;
      h.detour = null;
    }
    // Withdraw only the detour made for this touch. Don't undo someone else's trip.
    if (h.detour && s.places) {
      const r = s.places.roles[h.detour.j];
      if (r.want === h.detour.to) {
        r.want = r.seat;
        if (r.phase === "walk") r.reroute = true;
      }
    }
    putLayer(s, h.kind, null);
  } else h.phase = "back";
}
// All gestures share the same lifetime rules; the hug and overlay can coexist.
// Physical ownership and choreography are independent. "still" plants
// a contact; "stay" keeps playing it. Either can end on a physical release.
const modeNames = { once: "一次", still: "保持", stay: "持续" };

// A bed embrace owns no locomotion. It borrows the same intent/owner slot as
// standing, without ever putting a lying pair into the floor approach FSM.
export function bedHug(s) {
  const a = s.daily;
  if (a.embrace && !a.embrace.release) return stopInteraction(s, "hug");
  a.embrace = { phase: "fold", wrap: a.embrace?.wrap || 0, age: 0, clock: 0 };
  s.hugIntent = touchPlan("once");
}
export function releaseBed(s) {
  if (s.daily?.embrace) stopInteraction(s, "hug");
  cancelLayers(s, true);
}
export function tickEmbrace(s, dt) {
  const a = s.daily,
    h = a.embrace;
  if (!h) return;
  if (h.release) {
    h.wrap = Math.max(0, h.wrap - dt / 0.67);
    if (!h.wrap) a.embrace = null;
    return;
  }
  if (a.phase !== "doing") return;
  h.wrap = Math.min(1, h.wrap + dt / 1.03);
  if (h.wrap < 1) return;
  h.phase = "hold";
  h.age += dt;
  if (s.hugIntent?.mode !== "still") h.clock += dt;
  if (!s.hugIntent?.held && h.age >= 4.8) stopInteraction(s, "hug");
}

const hugActive = (s) =>
  (s.daily?.embrace && !s.daily.embrace.release) ||
  !!(s.hug || s.wantHug || s.reading?.after === "hug" || s.places?.after === "hug");
function touchPlan(mode, owner) {
  const held = mode === "once" ? false : (owner ?? (mode === "hold" ? true : mode));
  return { mode, held, oneShot: !held };
}
// Retiming and stopping always address the exact command that is still live.
function liveInteraction(s, kind) {
  if (!kind) kind = s.pat?.kind || "hug";
  if (kind === "hug") return hugActive(s) && !s.hug?.release ? "hug" : "";
  const h = layer(s, kind);
  return h && !h.cancelled && !h.next ? h.command : "";
}
export function stopInteraction(s, cmd) {
  if (!cmd || cmd !== liveInteraction(s, touchKind(cmd))) return false;
  if (cmd === "hug") {
    if (s.daily?.embrace) {
      s.daily.embrace.release = true;
      s.daily.embrace.phase = "release";
      s.hugIntent = null;
      return true;
    }
    if (s.places?.after === "hug") placesAction(s, "release");
    if (s.reading?.after === "hug") s.reading.after = "";
    if (s.hug?.phase === "hold" && layers(s).some((h) => !h.cancelled)) {
      // Release the two enclosing arms, not the stance needed by other contacts.
      s.nearPair = s.hug;
      s.hug = null;
      s.hugIntent = null;
    } else releaseHug(s);
  } else cancelPat(s, false, layer(s, touchKind(cmd)));
  return true;
}
export function switchInteractionMode(s, mode, cmd = liveInteraction(s)) {
  const kind = touchKind(cmd);
  if ((mode !== "still" && mode !== "stay") || !cmd || cmd !== liveInteraction(s, kind))
    return false;
  const hug = cmd === "hug",
    h = hug ? (s.hugIntent ??= touchPlan("once")) : layer(s, kind);
  if (h.mode === mode) return true;
  // A mode change is not a second request. Preserve physical up/cancel, the
  // path, original recipient, current partner turn and any reserved seat.
  const owner = h.held && h.held !== "stay" && h.held !== "still" ? h.held : undefined;
  if (!hug) {
    if (h.kind === "kiss") {
      // The running peck may already be partly lifted. Blend that exact gap
      // down to zero, then resume at the contact plateau rather than replaying
      // reach. Rapid taps must not reset a correction already in progress.
      if (h.mode !== "still" && h.time > 0 && !h.plant)
        h.plant = { at: h.time, single: h.oneShot, age: 0 };
      h.time = 0;
    }
    if (h.command.endsWith("Both")) {
      h.both = true;
      h.turnFloor = h.time + 0.38;
    }
    if (h.phase === "back") h.phase = "reach";
  }
  Object.assign(h, touchPlan(mode, owner));
  return true;
}
export function interact(s, cmd, mode = "once", owner) {
  if (cmd === "stop") {
    if (inBed(s)) {
      releaseBed(s);
      return true;
    }
    if (s.daily) leaveDay(s);
    if (hugActive(s)) perform(s, "release");
    else cancelLayers(s);
    return true;
  }
  if (cmd === "hugStop" || cmd === "handStop" || cmd === "kissStop")
    return stopInteraction(
      s,
      liveInteraction(s, cmd === "hugStop" ? "hug" : cmd === "handStop" ? "pat" : "kiss"),
    );
  if (cmd === "patStop" || cmd === "release") {
    perform(s, cmd);
    return true;
  }
  if (mode !== "hold" && !Object.hasOwn(modeNames, mode)) return false;
  if (cmd === "hug") {
    if (hugActive(s)) {
      stopInteraction(s, "hug");
      return true;
    }
    perform(s, "hug");
    if (hugActive(s)) s.hugIntent = touchPlan(mode, owner);
    return true;
  }
  return patAction(s, cmd, mode, owner);
}
// Physical down/up and scripted tests go through the same dispatcher.
export function holdTouch(s, cmd, down, owner = true, style = "stay") {
  if (cmd !== "hug" && (!patKeys.includes(cmd) || cmd === "patStop")) return;
  const h = layer(s, touchKind(cmd));
  if (down) {
    if (
      (h?.held === owner && (cmd === "hug" || h.command === cmd)) ||
      (h?.next === cmd && h.nextHeld === owner)
    )
      return;
    interact(s, cmd, style === "still" ? "still" : "hold", owner);
  } else if (h) {
    if (h.next === cmd && h.nextHeld === owner) {
      h.next = "";
      h.nextHeld = false;
      h.nextMode = "";
    } else if (h.held === owner) {
      if (cmd === "hug" || h.command === cmd) stopInteraction(s, cmd);
    }
  }
}
// A short release commits the current approach in place, even on a seat change.
function finishTouchTap(s, cmd, mode = "once") {
  const h = layer(s, touchKind(cmd));
  if (!h) return;
  const plan = touchPlan(mode);
  if (h.next === cmd && h.nextHeld === "device") {
    h.nextMode = mode;
    h.nextHeld = plan.held;
    return;
  }
  if ((cmd === "hug" || h.command === cmd) && h.held === "device" && !h.cancelled)
    Object.assign(h, plan);
}
function patAction(s, cmd, mode = "once", owner) {
  if (!patKeys.includes(cmd)) return false;
  if (privateDay(s) && cmd !== "patStop") return true;
  if (cmd === "patStop") {
    cancelPat(s, false, layer(s, "pat") || s.pat);
    return true;
  }
  const pillow = s.sofa?.pillow;
  if (pillow) {
    const matching = cmd === (pillow.guest ? "patHer" : "patMe");
    if (!matching || pillow.k !== 1 || pillow.next !== pillow.guest) {
      s.sofa.note = matching ? "等躺稳再摸头" : "膝枕时由坐着的人摸头，换动作请先坐起来";
      s.sofa.until = s.now + 2.6;
      return true;
    }
  }
  const plan = touchPlan(mode, owner),
    kind = touchKind(cmd),
    h = layer(s, kind);
  if (h) {
    if (h.command === cmd && !h.cancelled) {
      cancelPat(s, false, h);
      return true;
    }
    if (h.phase !== "seek") {
      h.next = cmd;
      h.nextMode = mode;
      h.nextHeld = plan.held;
      h.cancelled = true;
      h.held = false;
      h.both = false;
      h.phase = "back";
      return true;
    }
    cancelPat(s, false, h);
  }
  s.patMiss = 0;
  putLayer(s, kind, {
    command: cmd,
    kind,
    ...plan,
    giver: cmd.endsWith("Me") ? 1 : 0,
    both: cmd.endsWith("Both"),
    phase: "seek",
    limit: s.now + 46,
    weight: 0,
    time: 0,
    context: "",
    nuzzle: 0,
  });
  return true;
}
// A delayed response, only while it is Astra's turn to receive. The head
// leads for a moment and the palm follows it. Vary the space between replies.
function nuzzleAt(h) {
  if (h.kind !== "pat" || h.giver || !h.held) return 0;
  const t = h.time % 10.6;
  const rub = (at, len) => {
    const f = clamp((t - at) / len, 0, 1);
    return Math.sin(Math.PI * f) ** 2;
  };
  return Math.max(rub(0.63, 1.21), 0.75 * rub(4.14, 1.56), 0.91 * rub(8.3, 1.17));
}
const seatCmd = (j, seat) =>
  seat
    ? (j ? "her" : "my") + (seat === "bed" ? "BedSeat" : seat === "desk" ? "Desk" : "Sofa")
    : j
      ? "herUp"
      : "walkOut";
function touchContext(s) {
  if (s.daily?.id === "sleep" && s.daily.phase !== "going")
    return s.daily.phase === "doing" ? "bed" : "";
  if (s.nearPair) return s.nearPair.release ? "" : "hug";
  if (s.hug) return s.hug.phase === "hold" && !s.hug.release ? "hug" : "";
  if (s.reading) return !s.reading.quit && ["read", "turn"].includes(s.reading.phase) ? "book" : "";
  if (s.wantHug || s.wantBook || s.placeQueue?.length) return "";
  if (s.places) {
    const f = s.places,
      [p, a] = f.roles;
    if (f.active >= 0 || f.after || p.want !== p.seat || a.want !== a.seat) return "";
    const lap = s.sofa?.pillow;
    if (lap && p.seat === "sofa" && a.seat === "sofa") return lap.k === 1 ? "pillow" : "";
    // Sitting on a mattress is not the paired lying-down sleep pose.
    if (p.seat === "bed" && a.seat === "bed") return "seated";
    return p.seat === a.seat ? p.seat : "apart";
  }
  return s.mode === "game" ? "apart" : s.mode === "talk" ? "stand" : "";
}
function missTouch(s, h) {
  cancelPat(s, false, h);
  s.patMiss = s.now + 2.8;
}
function approachPat(s, h, c, dt) {
  const w = h.giver ? s.a : s.p,
    b = h.giver ? s.p : s.a;
  // A stationary recipient stays planted. Only the initiating Snow takes the
  // last half-step, using the walking planner rather than a longer arm.
  if (w.lift || b.lift) return false;
  if (!h.path) {
    const start = loc(w),
      end = loc(b),
      d0 = d(w, b);
    if (
      d0 < 0.334 &&
      d0 > 0.29 &&
      clear(start, end, ob) &&
      Math.abs(hdLevel(start) - hdLevel(end)) < 0.019
    ) {
      h.path = [];
      return false;
    }
    const a = angle(b, w),
      dirs = [0, 0.35, -0.35, 0.7, -0.7, 1, -1, 1.5, -1.5, 2, -2, 2.6, -2.6, Math.PI];
    const level = hdLevel;
    for (const offset of dirs) {
      const goal = [b.x + 0.315 * Math.sin(a + offset), b.z - 0.315 * Math.cos(a + offset)];
      if (!clear(end, goal, ob) || Math.abs(level(end) - level(goal)) > 0.019) continue;
      const path = seatRoute(start, goal, null, false);
      if (path && laneGap(start, path, end) >= Math.min(0.295, d0 - 0.001)) {
        h.path = path;
        break;
      }
    }
    if (!h.path) {
      missTouch(s, h);
      return false;
    }
  }
  const to = h.path[0],
    prev = loc(w);
  if (to) {
    const gap = distance(prev, to),
      axis = Math.atan2(to[0] - w.x, w.z - to[1]);
    w.yaw = turn(w.yaw, axis, 1 - Math.exp(-dt * 11));
    h.pace = Math.min(
      (h.pace || 0) + 2.5 * dt,
      c[h.giver ? "companion" : "speed"],
      0.065 + gap * 4,
    );
    const k = Math.min(gap, h.pace * dt * clamp((Math.cos(w.yaw - axis) - 0.15) * 1.35, 0, 1));
    w.x += Math.sin(axis) * k;
    w.z -= Math.cos(axis) * k;
    w.phase += k / 0.7;
    if (gap - k < 0.0001) h.path.shift();
    // stepRoom already decays the idle speed once per frame.
    w.speed += (k / dt) * (1 - Math.exp(-dt * 13));
    return false;
  }
  return (
    w.speed < 0.055 && Math.cos(angle(w, b) - w.yaw) > 0.994 && Math.cos(angle(b, w) - b.yaw) > 0.98
  );
}
function patTick(s, inp, c, dt, h) {
  if (!h) return;
  const k = touchContext(s);
  if (Math.hypot(inp.x, inp.z) > 0.0001 && !s.places?.roles[0].seat) {
    // Don't steer against held WASD. A request while walking waits briefly
    // for a stop; moving after approach has begun always means disengage.
    if (h.phase === "seek" && !h.detour && !h.path && s.now < h.limit - 42) return;
    cancelPat(s, true, h);
    if (layer(s, h.kind) !== h) return;
  }
  if (h.phase === "seek") {
    if (s.now > h.limit) {
      missTouch(s, h);
      return;
    }
    if (h.rebasing && h.weight > 0) {
      h.weight = Math.max(0, h.weight - dt * 2.85);
      h.age = h.weight * 0.94;
      return;
    }
    const other = otherLayer(s, h);
    if (other?.phase === "seek" && s.pat === h) return;
    if (k === "apart") {
      if (!s.places) {
        const old = loc(s.a);
        initPlaces(s);
        s.places.patJoin = true;
        // Migrate the legacy desk origin without a jump in the camera target.
        s.a.x = (s.a.x + old[0]) / 2;
        s.a.z = (s.a.z + old[1]) / 2;
        return;
      }
      if (s.places.patJoin && s.places.age < 0.42) {
        Object.assign(s.a, { x: 4.118, z: 0.921 });
        return;
      }
      const j = h.giver,
        f = s.places,
        r = f.roles[j],
        to = f.roles[1 - j].seat;
      if (h.detour) {
        missTouch(s, h);
        return;
      }
      h.detour = { j, to };
      if (r.seat) h.resume = { j, seat: r.seat };
      planDest(s, seatCmd(j, to));
      return;
    }
    if (!k || (k === "book" && s.reading.phase === "turn")) return;
    if (k === "stand" && other?.context !== k && !approachPat(s, h, c, dt)) return;
    h.phase = "reach";
    h.context = k;
    h.age = 0;
    if (!h.rebasing) h.time = 0;
    h.rebasing = false;
  }
  if (k !== h.context) cancelPat(s, true, h);
  const busy = k === "book" && s.reading.phase === "turn" && h.kind !== "kiss" && !h.held;
  // Yield the inside hand for the turning leaf, then pick up the stroke again.
  if (h.phase === "back") h.age = Math.max(0, h.age - dt * (k === h.context ? 1.27 : 2.7));
  else if (busy) h.age = Math.max(0, h.age - 3.35 * dt);
  else {
    h.age = Math.min(0.94, h.age + dt);
    if (h.age >= 0.94) {
      h.phase = "stroke";
      // Stop just the gesture clock at first contact. The room, IK target,
      // reading, breathing and the normal withdrawal all continue to update.
      if (h.plant) {
        h.plant.age += dt;
        if (h.plant.age >= 0.24) h.plant = null;
      }
      // A live hold of a pat freezes the exact stroke and response pose.
      if (h.mode !== "still" && !h.plant) {
        h.time += dt;
        h.nuzzle = nuzzleAt(h);
        const pair = h.command.endsWith("Both");
        const span = h.kind === "kiss" ? 0.86 : pair ? (h.held ? 2.19 : 1.57) : 2.24;
        if ((!h.held || pair) && h.time >= Math.max(span, h.turnFloor || 0)) h.phase = "back";
      }
    }
  }
  h.weight = h.age / 0.94;
  if (h.phase === "back" && h.age === 0) {
    if (h.next) {
      const { next, nextMode, nextHeld, resume } = h;
      putLayer(s, h.kind, null);
      patAction(s, next, nextMode || (nextHeld ? "hold" : "once"), nextHeld);
      if (layer(s, h.kind)) layer(s, h.kind).resume = resume;
      return;
    }
    if (!h.cancelled && k === h.context && h.both) {
      h.both = !!h.held;
      h.giver = 1 - h.giver;
      h.phase = "reach";
      h.time = 0;
      h.nuzzle = 0;
      h.turnFloor = 0;
      h.plant = null;
      return;
    }
    putLayer(s, h.kind, null);
    if (h.resume && s.pat) {
      s.pat.resume ??= h.resume;
      return;
    }
    if (h.resume) {
      if (!s.places && s.mode === "talk") initPlaces(s);
      if (s.places && s.places.active < 0) planDest(s, seatCmd(h.resume.j, h.resume.seat));
    }
  }
}
function patLabel(s, h = s.pat) {
  if (!h) return s.patMiss > s.now ? "这里够不到，换个位置吧" : "";
  if (h.phase === "seek")
    return s.places?.blocked > s.now
      ? "过道有点挤"
      : s.reading || s.hug || s.wantHug || s.wantBook
        ? "等靠近一点"
        : "去身边";
  if (h.phase === "back")
    return h.both ? (h.giver ? "换你来" : "换她来") : h.kind === "kiss" ? "退回来" : "收手";
  if (h.mode === "still" && h.phase === "stroke")
    return h.kind === "kiss" ? "贴着脸颊" : "手放在头上";
  if (h.kind === "kiss") return h.giver ? "她亲亲你" : "你亲亲她";
  if (h.nuzzle > 0.22 && h.phase === "stroke") return "蹭蹭你的手";
  if (!h.held && s.reading?.phase === "turn") return "等翻完这页";
  return h.giver ? "她摸摸你" : "你摸摸她";
}

export {
  patAction,
  queueForHug,
  cancelLayers,
  patInputs,
  layers,
  patTick,
  hugActive,
  walkingFor,
  patLabel,
  finishTouchTap,
  modeNames,
  touchKind,
  layer,
  liveInteraction,
};
