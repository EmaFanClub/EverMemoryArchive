// A physical affordance has no schedule. Each transition starts with an explicit
// command; the clock only completes movement and contact already requested.
import { d, angle, turn, loc } from "./coordinates.mjs";
import { placesAction } from "./places.mjs";
import { shareSpace } from "./destinations.mjs";
import { retireRoutine } from "./routine.mjs";

import { service } from "./service.mjs";
import { takeOver } from "./room-clock.ts";
import { prepareMemo, commitMemo, memoActions, memoPoints } from "./home.mjs";
import { walks } from "./goals.mjs";
import { stand, capacity, flowEnd } from "./prop-layout.mjs";
const storeKey = "hd0.props.bedside.v1";
export function props(s) {
  retireRoutine(s);
  if (s.objects) return s.objects;
  let saved;
  try {
    if (!s.rehearsal) saved = JSON.parse(globalThis.localStorage?.getItem(storeKey) ?? "null");
  } catch {}
  const lights = [0, 1].map((i) => saved?.lights?.[i] !== false);
  const v = saved?.sips;
  return (s.objects = {
    ...(s.rehearsal ? { preview: true } : {}),
    lights,
    night: [0, 1].map((i) => saved?.night?.[i] === true),
    sips: Number.isInteger(v) && v >= 0 && v <= capacity ? v : capacity,
    owner: -1,
    job: null,
  });
}
function save(b) {
  if (b.preview) return;
  // Persist stable facts, not path jobs, messages, hands or any implied consent.
  try {
    globalThis.localStorage?.setItem(
      storeKey,
      JSON.stringify({ lights: b.lights, night: b.night, sips: b.sips }),
    );
  } catch {
    b.volatile = true;
  }
}
const who = (s, i) => (i ? s.a : s.p);
const busy = (s) =>
  !!(
    (s.daily && !(s.activities?.shared?.day && s.activities.shared.away != null)) ||
    s.pat ||
    s.hug ||
    s.nearPair ||
    s.wantHug ||
    s.reading ||
    s.wantBook ||
    s.p.lift ||
    s.a.lift ||
    s.placeQueue?.length ||
    s.places?.after ||
    s.places?.active >= 0 ||
    s.places?.roles.some((r) => r.seat !== r.want) ||
    !["talk", "game"].includes(s.mode)
  );
export function carrying(s) {
  return !!s.objects?.job || s.objects?.owner >= 0;
}
export function objectSnapshot(s) {
  const b = props(s);
  const { lights, owner, sips, job } = b;
  const actions = ["lamp:0", "lamp:1", "night:0", "night:1"];
  if (service(s)) actions.push("cancel");
  else if (job) {
    if (job.serial || (job.kind === "memo" && !job.committed)) actions.push("cancel");
    else if (job.phase === "waiting") actions.push("accept", "decline");
    else if (job.phase === "walk" || job.phase === "face") actions.push("cancel");
  } else if (!busy(s)) {
    if (owner < 0) {
      for (const j of [0, 1])
        if (!s.activities?.actors[j]?.book) {
          const night = s.night?.slots[j];
          if (!night) actions.push("take:" + j);
          if (!night || (night.id === "sleep" && night.phase === "doing"))
            actions.push("water:" + j);
        }
    } else {
      if (sips > 0) actions.push("sip");
      if (!s.activities?.actors[1 - owner]?.book && !s.night) actions.push("give");
      actions.push("put");
      if (sips < capacity) actions.push("water:" + owner);
    }
  }
  return {
    lights: [...lights],
    night: [...b.night],
    owner,
    sips,
    phase: job?.phase ?? "idle",
    action: job?.kind ?? null,
    actions: actions.map((x) => "prop:" + x),
  };
}
function note(s, t) {
  const b = props(s);
  b.notice = t;
  b.until = s.now + 3;
}
function stop(s, message) {
  const b = props(s),
    job = b.job;
  if (job?.phase === "walk") {
    const key = job.route;
    if (s.placeQueue) s.placeQueue = s.placeQueue.filter((x) => x !== key);
    for (const r of s.places?.roles ?? []) {
      if (
        job.kind === "memo"
          ? r.want !== "Fridge"
          : !["Nightstand", "Pass", "Water"].includes(r.want)
      )
        continue;
      if (r.phase === "walk" || r.phase === "clear") r.reroute = true;
      r.want = r.phase === "in" ? r.site : r.phase === "out" ? "" : r.seat;
    }
  }
  b.job = null;
  if (message) note(s, message);
}
function closePair(s) {
  return (
    !s.places?.roles.some((r) => r.seat) &&
    s.mode === "talk" &&
    d(s.p, s.a) >= 0.45 &&
    d(s.p, s.a) <= 0.54 &&
    shareSpace(loc(s.p), loc(s.a))
  );
}
function begin(s, kind, actor) {
  const b = props(s),
    pass = kind === "give";
  const route = pass ? "togetherPass" : (actor ? "her" : "my") + "Nightstand";
  const job = (b.job = { kind, actor, route, phase: "walk", t: 0 });
  if (kind === "sip") job.phase = "sip";
  else if (pass && closePair(s)) job.phase = "face";
  else placesAction(s, route);
}
// One explicit request, four normal contact jobs. Never mark the trip done
// until the same cup is back on its stand. Cancellation retains actual ownership.
export function startWater(s, j) {
  const b = props(s);
  if (b.job || busy(s) || s.activities?.actors[j]?.book || ![-1, j].includes(b.owner)) return null;
  b.until = 0;
  const serial = (b.waterSerial ?? 0) + 1;
  b.waterSerial = serial;
  waterLeg(s, j, serial, b.owner === j ? "pour" : "take");
  return serial;
}
function waterLeg(s, actor, serial, kind) {
  const b = props(s);
  if (kind === "pour") {
    const route = (actor ? "her" : "my") + "Water";
    b.job = { kind, actor, serial, phase: "walk", route, t: 0, start: b.sips };
    placesAction(s, route);
  } else {
    begin(s, kind, actor);
    b.job.serial = serial;
  }
}
export function cancelWater(s, serial) {
  const b = props(s);
  if (serial != null && b.job?.serial === serial)
    stop(s, b.owner < 0 ? "已停下" : "已停下，杯子仍在手里");
}
// Same route and hand reservation as the glass. Do not send note text
// through the cue parser, outgoing chat or the activity log.
import { visiting } from "./visit-actions.mjs";
export function requestMemo(s, request) {
  if (visiting(s) && request?.actor !== 0) return false;
  const b = props(s),
    m = prepareMemo(s, request ?? {});
  if (
    !m ||
    service(s) ||
    busy(s) ||
    b.job ||
    b.owner >= 0 ||
    s.night?.slots[m.actor] ||
    s.activities?.actors[m.actor]?.book ||
    s.activities?.flow ||
    s.activities?.shared
  )
    return false;
  if (s.rehearsal) takeOver(s);
  const route = m.actor ? "herFridge" : "myFridge";
  b.until = 0;
  b.job = { ...m, kind: "memo", route, t: 0, phase: "walk", committed: false };
  placesAction(s, route);
  return true;
}
function handle(s, cmd) {
  const b = props(s);
  // Keep the previous refill command as a physical trip, never an instant write.
  if (cmd === "refill") {
    if (b.owner >= 0 || b.sips >= capacity) return;
    cmd = "water:0";
  }
  if (!objectSnapshot(s).actions.includes("prop:" + cmd)) {
    if (!b.job && busy(s)) note(s, "先结束手头的动作，或等走稳后再拿杯子");
    return;
  }
  b.until = 0;
  if (cmd.startsWith("water:")) return startWater(s, Number(cmd.at(-1)));
  if (cmd.startsWith("night:")) {
    const i = Number(cmd.at(-1));
    b.night[i] = !b.lights[i] || !b.night[i];
    b.lights[i] = true;
    save(b);
    return;
  }
  if (cmd.startsWith("lamp:")) {
    const i = Number(cmd.at(-1));
    b.lights[i] = !b.lights[i];
    save(b);
    return;
  }
  if (cmd === "cancel") return stop(s, "已停下");
  if (cmd === "accept" || cmd === "decline") {
    // The giver still owns the only cup until the receiver's palm reaches it.
    Object.assign(b.job, { phase: cmd, t: 0 });
    return;
  }
  if (cmd.startsWith("take:")) return begin(s, "take", Number(cmd.at(-1)));
  begin(s, cmd, b.owner);
}
export function objectIntent(s, cue) {
  if (cue.startsWith("prop:")) {
    handle(s, cue.slice(5));
    return true;
  }
  if (cue.startsWith("routine:")) return true;
  if (!carrying(s)) return false;
  const j = s.objects.job;
  if (cue === "release") {
    if (j?.phase === "waiting") handle(s, "decline");
    else if (j) handle(s, "cancel");
    return true;
  }
  if (["stay", "listen", "nod", "smile", "lookWindow", "nextWorld"].includes(cue)) return false;
  note(s, j ? "请先完成或取消手里的动作" : "请先把杯子放回床头柜");
  return true;
}
export function tickObjects(s, inp, dt) {
  const b = props(s),
    j = b.job;
  if (!j) return;
  j.t += dt;
  const pass = j.kind === "give",
    memo = j.kind === "memo";
  const w = who(s, j.actor);
  if ((!j.actor || pass) && (inp.x || inp.z)) {
    if (j.serial || (memo && !j.committed) || j.phase === "walk" || j.phase === "face")
      return stop(s, "已停下");
    if (j.phase === "waiting") {
      handle(s, "decline");
      return;
    }
  }
  if (j.phase === "walk") {
    if (j.t > 35 || s.places?.blocked > s.now) return stop(s, "过道有点挤，留出一点位置再试");
    if (
      s.placeQueue?.length ||
      s.places?.active >= 0 ||
      s.places?.roles.some((r) => r.want !== r.seat)
    )
      return;
    const [x, z] = walks.Water.p[j.actor];
    const closeToPaper =
      memo && walks.Fridge.p.some(([px, pz]) => Math.hypot(w.x - px, w.z - pz) < 0.035);
    if (
      pass
        ? !closePair(s)
        : (memo
            ? !closeToPaper
            : j.kind === "pour"
              ? Math.hypot(w.x - x, w.z - z) > 0.045
              : d(w, stand) > 0.285) || w.lift
    )
      return stop(s, "还够不到，换个位置再试");
    j.phase = "face";
    j.t = 0;
  }
  if (j.kind !== "sip") {
    let facing = true;
    const face = (a, b) => {
      const delta = turn(a.yaw, b, 1) - a.yaw;
      a.yaw += Math.min(dt * 4.1, Math.max(-dt * 4.1, delta * (1 - Math.exp(-dt * 12))));
      if (Math.abs(delta) > 0.012) facing = false;
    };
    if (pass) {
      face(s.p, angle(s.p, s.a));
      face(s.a, angle(s.a, s.p));
    } else if (memo) {
      const [x, , z] = memoPoints[j.slot];
      face(w, Math.PI - Math.atan2(x - w.x, -z - w.z) * 0.57);
    } else face(w, Math.PI);
    if (j.phase === "face" && !facing) return;
  }
  const phase = (name) => {
    j.phase = name;
    j.t = 0;
  };
  switch (j.phase) {
    case "memo":
      if (j.t >= 0.91) commitMemo(s, j);
      if (j.t >= 1.84)
        stop(
          s,
          j.op === "remove"
            ? "留言已取下"
            : j.op === "post"
              ? "留言已贴好"
              : j.op === "done"
                ? "已勾好"
                : "已取消勾选",
        );
      break;
    case "face":
      if (j.t >= 0.45) phase(j.kind);
      break;
    case "take":
      if (j.t >= 0.76) b.owner = j.actor;
      if (j.t >= 1.62) {
        if (j.serial) waterLeg(s, j.actor, j.serial, b.sips === capacity ? "sip" : "pour");
        else stop(s);
      }
      break;
    case "pour":
      if (j.t >= flowEnd && b.sips !== capacity) {
        b.sips = capacity;
        save(b);
      }
      if (j.t >= 2.82) waterLeg(s, j.actor, j.serial, "put");
      break;
    case "put":
      if (j.t >= 0.86) b.owner = -1;
      if (j.t >= 1.62) {
        if (j.serial) b.waterDone = j.serial;
        stop(s, j.serial ? "水已倒好，杯子在床头柜上" : "杯子放好了");
      }
      break;
    case "give":
      if (j.t >= 0.95) phase("waiting");
      break;
    case "accept":
      if (j.t >= 0.72) b.owner = 1 - j.actor;
      if (j.t >= 1.7) stop(s);
      break;
    case "decline":
      if (j.t >= 0.95) stop(s);
      break;
    case "sip":
      if (j.t >= 1.16 && !j.drank) {
        b.sips = Math.max(0, b.sips - 1);
        j.drank = true;
        save(b);
      }
      if (j.t >= 2.2) {
        if (j.serial) waterLeg(s, j.actor, j.serial, "pour");
        else stop(s, b.sips ? "喝了一口" : "杯子空了");
      }
      break;
  }
}
export function objectLabel(s) {
  const b = s.objects;
  if (!b) return "";
  if (b.until > s.now) return b.notice;
  const j = b.job;
  if (!j) return "";
  const name = j.actor ? "Astra" : "你";
  if (j.kind === "memo") return name + " · " + (j.phase === "walk" ? "去冰箱" : memoActions[j.op]);
  if (j.phase === "waiting") return "杯子递到了 · 等待接过或收回";
  if (j.kind === "pour") return name + (j.phase === "pour" ? " · 在厨房接水" : " · 带杯子去厨房");
  if (j.phase === "walk") return j.kind === "give" ? "走到一起递水" : name + " · 走向床头柜";
  return (
    name + " · " + { take: "拿起水杯", put: "放回水杯", give: "递水", sip: "喝一口水" }[j.kind]
  );
}
