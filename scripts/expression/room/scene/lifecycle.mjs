import { advanceContact, startContact } from "../../../../packages/ema/src/expression/contact.ts";
import { contactCommand, contactState, transferPath } from "./book-contact.mjs";
import { savePaused } from "./paused-store.mjs";
import { actors, placeOf, placeLabels, isSuspended } from "./activity-model.mjs";
import { adapters, supports, selectedTask, resumeConflict } from "./activity-adapters.mjs";
import { initPlaces, placesAction } from "./places.mjs";
import { walks } from "./goals.mjs";
import { turn, loc } from "./coordinates.mjs";
import {
  transitionLabel,
  stopRoute,
  available,
  interludes,
  returnToPoint,
} from "./transitions.mjs";

const note = (s, text) => {
  s.activities.note = text + (s.activities.volatile || s.library?.volatile ? " · 仅本次有效" : "");
  s.activities.until = s.now + 3.4;
  return true;
};
const owner = (s, j) => actors(s)[j];
const saved = (a, id) => (id ? a.paused.find((m) => m.id === id) : a.paused.at(-1));
const forget = (s, a, m) => {
  a.paused = a.paused.filter((x) => x.id !== m.id);
  savePaused(s);
};
const prefix = (j) => (j ? "her" : "my");
const phase = (f, name) => {
  f.phase = name;
  f.t = 0;
};
const finish = (s, text) => {
  s.activities.flow = null;
  return note(s, text);
};
function job(s, j, memo, interlude) {
  const f = {
    actor: j,
    memo,
    interlude,
    auto: !!interlude,
    t: 0,
    phase: "start",
    route: "",
    site: null,
  };
  s.activities.flow = f;
  s.activities.until = 0;
  return f;
}
function travel(s, f, key, step) {
  phase(f, step);
  f.route = prefix(f.actor) + key;
  placesAction(s, f.route);
}
function remember(s, f) {
  const { actor: j, memo: m, site } = f;
  const a = owner(s, j),
    adapter = adapters[m.id];
  const error = adapter.check?.(s, j, m, site, false) || adapter.release(s, j, m, site);
  if (error) return finish(s, error);
  if (f.put) return finish(s, "已放回" + supports[site].label);
  a.paused.push(m);
  savePaused(s);
  if (!f.auto)
    return finish(
      s,
      (site ? "已放在" + supports[site].label : "已暂停") + " · " + adapter.label(s, m),
    );
  const serial = interludes[f.interlude].begin(s, j);
  if (serial == null) return finish(s, "已暂停，暂时不能开始下一件事");
  phase(f, "interlude");
  f.serial = serial;
  return true;
}
function activate(s, f) {
  const { actor: j, memo: m } = f,
    adapter = adapters[m.id];
  const error = adapter.activate(s, j, m);
  if (error) return finish(s, error);
  if (!f.fresh) forget(s, owner(s, j), m);
  return finish(s, "继续 · " + adapter.label(s, m));
}
function home(s, f) {
  const { actor: j, memo: m } = f;
  const { seat, slot } = m.anchor;
  if (adapters[m.id].layer === "attention" && !m.rejoin) return activate(s, f);
  if (!seat) {
    const point = m.anchor.point;
    if (!point) return activate(s, f);
    if (!returnToPoint(s, j, point)) {
      cancel(s, f);
      return note(s, "原来的位置暂时到不了，先留在这里");
    }
    phase(f, "returning");
    return true;
  }
  if (s.places?.roles[j].seat === seat && placeOf(s, j) === seat) return activate(s, f);
  travel(
    s,
    f,
    seat === "sofa" ? "Sofa" + slot : seat === "bed" ? "BedSeat" : "DeskSeat",
    "returning",
  );
  return true;
}
function resume(s, j, m) {
  const a = owner(s, j),
    adapter = adapters[m.id];
  const conflict = resumeConflict(a, m.id);
  if (conflict) return note(s, conflict);
  const site = adapter.pickupSite?.(s, m);
  const error = adapter.check?.(s, j, m, site, true);
  if (error) return note(s, error);
  const f = job(s, j, m, false);
  if (!site) return home(s, f);
  f.site = site;
  travel(s, f, supports[site].route, "fetching");
  return true;
}
function returnAnchor(s, j) {
  if (!s.places && placeOf(s, j) === "desk") initPlaces(s);
  const role = s.places?.roles[j];
  const anchor = { seat: role?.seat || "", slot: role?.slot ?? j };
  if (!anchor.seat) anchor.point = loc(j ? s.a : s.p);
  return anchor;
}
function pause(s, j, value, auto) {
  const a = owner(s, j);
  const id = selectedTask(a, value);
  if (!id) return note(s, "还没有可暂停的活动");
  if (saved(a, id)) return note(s, "还有一项同类活动待继续，先继续或结束它");
  const adapter = adapters[id], anchor = returnAnchor(s, j);
  const m = { id, anchor, rejoin: !!auto, summary: adapter.capture(s, j), since: s.now };
  const site = adapter.dropSite?.(s, j, value);
  const error = adapter.check?.(s, j, m, site, false);
  if (error) return note(s, error);
  const f = job(s, j, m, auto);
  if (!site) return remember(s, f);
  f.site = site;
  travel(s, f, supports[site].route, "parking");
  return true;
}
// The loan reserves the volume during pickup. It is not a receipt that
// the hand has reached it. Unwind the same trajectory, then release the
// reservation only if the original support can still accept this object.
function returned(s, f) {
  const {actor:j, memo:m, site} = f;
  if (!f.acquired) return finish(s, f.obstruction || "已停下，物品留在手中");
  const adapter = adapters[m.id];
  const error = adapter.check(s, j, m, site, false) || adapter.release(s, j, m, site);
  if (error && !f.fresh) forget(s, owner(s, j), m);
  return finish(s, error || "已停下，物品留在原处");
}
function cancel(s, f) {
  if (f.contact) return contactCommand(s, f.actor, "cancel");
  stopRoute(s, f);
  const a = owner(s, f.actor);
  if (f.acquired && !f.fresh) forget(s, a, f.memo);
  return finish(s, saved(a, f.memo.id) ? "已停下，稍后仍可继续" : "已停下，物品留在手中");
}

const ops = ["take", "put", "pause", "break", "resume", "finish", "cancel"];
export function lifecycleIntent(s, cmd) {
  const [key, op, n, value, interlude = "water"] = cmd.split(":");
  const f = s.activities?.flow;
  if (key === "activity" && (n === "0" || n === "1") &&
      ["hold","continue","cancel"].includes(op) && !value &&
      contactCommand(s, Number(n), op)) return true;
  if (f) {
    if (cmd === "release" || cmd === "activity:cancel:" + f.actor || cmd === "prop:cancel")
      return cancel(s, f);
    if (/^prop:(lamp|night):/.test(cmd) || ["nod", "smile", "stay", "listen"].includes(cmd))
      return false;
    if (n === String(1 - f.actor) && /^(activity|sofa):(prev|next|pin|ribbon|listen):/.test(cmd))
      return false;
    return true;
  }
  if (key !== "activity" || !ops.includes(op)) return false;
  if (!["0", "1"].includes(n)) return true;
  const j = Number(n),
    a = owner(s, j);
  if (op === "cancel") return true;
  if (op === "take" || op === "put") {
    if (!available(s, j)) return note(s, "等站稳再拿放");
    if (op === "put") {
      if (selectedTask(a) !== "read") return note(s, "手里没有这本书");
      pause(s, j, "table", null);
      if (s.activities.flow) s.activities.flow.put = true;
      return true;
    }
    if (a.book) return true;
    if (saved(a,"read")) return note(s, "有书读到一半，可以取回续读");
    const summary = adapters.read.fresh(s, j);
    if (!summary) return note(s, "茶几上没有能拿的书");
    resume(s, j, {id:"read", anchor: returnAnchor(s, j), summary, since:s.now});
    if (s.activities.flow) s.activities.flow.fresh = true;
    return true;
  }
  if (op === "finish" || op === "resume") {
    const m = saved(a, value);
    if (!m) return note(s, "没有这项暂停记录");
    if (op === "finish") {
      forget(s, a, m);
      return note(s, "已结束，物品留在原处");
    }
    if (!available(s, j)) return note(s, "先把手里的东西放稳，再继续");
    return resume(s, j, m);
  }
  if (!available(s, j)) return note(s, "等走稳、放好手里的东西再暂停");

  if (op === "break" && !Object.hasOwn(interludes, interlude)) return note(s, "没有这种临时活动");
  return pause(s, j, value, op === "break" ? interlude : null);
}
export function lifecycleSnapshot(s, j) {
  const a = owner(s, j),
    f = s.activities.flow;
  const id = selectedTask(a);
  return {
    contact: contactState(s, j),
    busy: !!f,
    phase: f?.phase ?? null,
    actor: f?.actor,
    message: f?.phase === "interlude" ? interludes[f.interlude].label(s) : transitionLabel(f),
    canPause: available(s, j) && !!id && !saved(a, id),
    paused: a.paused
      .filter((m) => isSuspended(s, j, m))
      .map((m) => {
        const spec = adapters[m.id];
        return {
          id: m.id,
          label: spec.label(s, m),
          at: spec.hint?.(s, m) ?? "",
          to:
            spec.layer === "attention"
              ? ""
              : (placeLabels[m.anchor.seat] ?? (m.anchor.point ? "刚才的位置" : "")),
          canResume: available(s, j) && !resumeConflict(a, m.id),
        };
      }),
  };
}

export function tickLifecycle(s, inp, dt) {
  const f = s.activities?.flow;
  if (!f) return;
  const { actor: j, memo: m, site } = f,
    a = owner(s, j),
    adapter = adapters[m.id];
  const w = j ? s.a : s.p;
  if (f.contact) {
    if (j === 0 && (inp.x || inp.z)) cancel(s, f);
    const stale = adapter.ownershipError?.(s, j, m);
    if (stale) return finish(s, stale);
    if (!f.acquired && f.contact.state !== "returning") {
      const conflict = adapter.check?.(s, j, m, site, false);
      if (conflict) {
        f.obstruction = conflict;
        cancel(s, f);
      }
    }
    const path = transferPath(f);
    f.contact = advanceContact(path, f.contact, dt);
    f.t = f.contact.progress * path.seconds;
    if (f.contact.state === "returned") return returned(s, f);
    if (f.contact.state !== "arrived") return;
    delete f.contact;
    if (!f.acquired) return remember(s, f);
    if (f.cancelled) return cancel(s, f);
    return home(s, f);
  }
  f.t += dt;
  if (f.phase === "interlude") {
    const status = interludes[f.interlude].state(s, f.serial);
    if (status === "running") return;
    s.activities.flow = null;
    if (status === "complete") return resume(s, j, m);
    return note(s, "已停下，原活动仍可继续");
  }
  if (j === 0 && (inp.x || inp.z)) return cancel(s, f);
  if (f.t > 42 || s.places?.blocked > s.now) {
    cancel(s, f);
    return note(s, "过道有点挤，已停下");
  }
  if (
    s.placeQueue?.length ||
    s.places?.active >= 0 ||
    w.lift ||
    s.places?.roles.some((r) => r.want !== r.seat)
  )
    return;
  if (f.phase === "returning") {
    const { seat, point } = m.anchor;
    if (seat ? placeOf(s, j) !== seat : !point || Math.hypot(w.x - point[0], w.z - point[1]) > 0.04)
      return cancel(s, f);
    return activate(s, f);
  }
  const target = supports[site],
    mark = walks[target.route].p[j];
  if (Math.hypot(w.x - mark[0], w.z - mark[1]) > 0.04) return cancel(s, f);
  const delta = turn(w.yaw, target.yaw, 1) - w.yaw;
  w.yaw += Math.min(dt * 4.1, Math.max(-dt * 4.1, delta * (1 - Math.exp(-dt * 12))));
  if (f.phase === "fetching" || f.phase === "parking") {
    if (Math.abs(delta) > 0.016 || adapter.handoffPending?.(a)) return;
    const taking = f.phase === "fetching";
    const error =
      adapter.check?.(s, j, m, site, taking) || (taking && adapter.acquire?.(s, j, m, site));
    if (error) return finish(s, error);
    f.acquired = taking;
    phase(f, taking ? "lifting" : "lowering");
    f.contact = startContact();
  }
}
