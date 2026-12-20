import { sight, loc, clamp, ob, d, angle, turn } from "./coordinates.mjs";
import { releaseHug } from "./hug.mjs";
import { perform, enter } from "./entry.mjs";
import { walkPath } from "./destinations.mjs";
import { distance, clear, obstruction } from "./floor.mjs";
import { seatRoute } from "./places.mjs";
import { soft, gait } from "./movement.mjs";
import { mayStep } from "../../../../packages/ema/src/cognition/joint-session.ts";

// Only an optional local edition enters the in-memory build. Page turns are offline.
import { volume } from "./editions.mjs";
import { beginVolume, closeVolume, rememberPage, canOpenVolume } from "./library.mjs";
const BOOK_CMDS = new Set(["read", "nextPage", "prevPage", "closeRead", "fullText"]);
const portal = [1.91, 2.8],
  spots = [
    [1.93, 1.736],
    [1.93, 2.156],
  ];
const bookOb = sight.map(([x, z, X, Z, k]) => [x - 0.205, z - 0.205, X + 0.205, Z + 0.205, k]);
const setLeaf = (r, page) => {
  const PAPER = volume(r.volume).paper;
  r.page = page;
  r.lines = [PAPER[page * 2], PAPER[page * 2 + 1] || []];
  r.elapsed = 0;
  r.line = 0;
  r.beat = 0;
};
const bookInput = { value: "" };
export function readingRequest(text) {
  const t = text.trim().replace(/[，。？！!?,~～\s]+$/gu, "");
  if (
    /^(?:(?:我们|来|来吧|来，|可以|要不要|想和你|陪我|我们去|去|在|到|请|你能|一起去|沙发前|沙发那边|沙发边|[，, ])){0,6}(?:一起)?(?:读|看)(?:本|会儿|一会儿)?(?:书|小说)(?:吧|吗|好不好|好吗|呀|啦|嘛)?(?:[（(]在沙发前[）)])?$/u.test(
      t,
    )
  )
    return "read";
  if (/^(?:翻到)?(?:下一页|翻页|往后翻|翻一页|往下翻)$/.test(t)) return "nextPage";
  if (/^(上一页|往回翻|翻回去)$/.test(t)) return "prevPage";
  if (/^(?:不看了|合上书|合书|先不读了|结束共读|不读了|收书)$/.test(t)) return "closeRead";
  return "";
}
function readAction(s, cue) {
  const r = s.reading;
  if (cue === "read") {
    if (r || s.wantBook || !canOpenVolume(s)) return true;
    s.wantHug = 0;
    s.hugStep = null;
    s.wantBook = true;
    s.blockedBook = 0;
    s.pending = null;
    if (s.hug) releaseHug(s);
    return true;
  }
  if (!r) {
    const cancel = s.wantBook && ["closeRead", "release"].includes(cue);
    if (["home", "closeRead", "release", "hug"].includes(cue)) s.wantBook = false;
    if (cancel && ["notice", "rise", "wait"].includes(s.mode)) perform(s, "home");
    return BOOK_CMDS.has(cue);
  }
  if (
    cue === "closeRead" ||
    cue === "home" ||
    cue === "come" ||
    cue === "hug" ||
    cue === "release"
  ) {
    if (cue === "release" && r.wide && r.after !== "hug") {
      r.wide = false;
      return true;
    }
    r.quit = true;
    // Leave just one cancellable follow-up. Releasing while getting up must not hug later.
    if (["home", "hug", "come"].includes(cue)) r.after = cue;
    else if (r.after === "hug") r.after = "";
    return true;
  }
  if (cue === "fullText" && (r.phase === "read" || r.phase === "turn")) r.wide = !r.wide;
  if ((cue === "nextPage" || cue === "prevPage") && r.phase === "read" && !r.quit) {
    const next = r.page + (cue === "nextPage" ? 1 : -1);
    if (next >= 0 && next < r.count) {
      r.next = next;
      r.dir = Math.sign(next - r.page);
      const PAPER = volume(r.volume).paper;
      r.newLines = [PAPER[next * 2], PAPER[next * 2 + 1] || []];
      phaseRead(r, "turn");
    }
  }
  // A reply may contribute a small expression, never a second locomotion plan.
  if (["wave", "smile", "nod", "listen"].includes(cue)) {
    s.cue = cue;
    s.cued = s.now;
  }
  return true;
}
function routeBook(w) {
  const start = loc(w),
    route = walkPath(start, portal, bookOb);
  if (!route) return null;
  const path = route.slice(1);
  return {
    path,
    length: path.reduce((n, p, i) => n + distance(i ? path[i - 1] : start, p), 0),
    stop: false,
  };
}
// A follower must not occupy the inside of the next bend before the leader clears it.
function laneGap(start, route, at) {
  let gap = distance(start, at),
    a = start;
  for (let b of route) {
    const x = b[0] - a[0],
      z = b[1] - a[1];
    const k = clamp(
      ((at[0] - a[0]) * x + (at[1] - a[1]) * z) / Math.max(1e-12, x * x + z * z),
      0,
      1,
    );
    gap = Math.min(gap, distance(at, [a[0] + k * x, a[1] + k * z]));
    a = b;
  }
  return gap;
}
// Starts inside the new side aisle (including a seat cushion) may come in
// from opposite ends. Reserve the first landing, not the whole walk:
// both can advance while the lead's remaining corridor is clear.
function aisleRead(s, close) {
  const start = [loc(s.p), loc(s.a)];
  if (!close && !start.some(([x, z]) => x < 2.69 && z < 2.93)) return;
  let best = null;
  for (const clearance of [bookOb, ob]) {
    for (const first of [0, 1])
      for (const lead of [0, 1]) {
        const dest = first === 0 ? spots : [spots[1], spots[0]],
          j = 1 - lead;
        const a = seatRoute(start[lead], dest[lead], start[j], false, clearance, 0.413);
        if (!a) continue;
        const b = seatRoute(start[j], dest[j], dest[lead], false, clearance, 0.411);
        if (!b) continue;
        const paths = (lead ? [b, a] : [a, b]).map((path, i) => ({
          path,
          stop: false,
          length: path.reduce((v, p, k) => v + distance(k ? path[k - 1] : start[i], p), 0),
        }));
        const score = paths[0].length + paths[1].length;
        if (!best || score < best.score) best = { first, lead, paths, score };
      }
    if (best) return best;
  }
}
function beginRead(s) {
  const paths = [routeBook(s.p), routeBook(s.a)];
  s.wantBook = false;
  if (paths.some((p) => !p) || !clear(portal, spots[0], bookOb)) {
    s.blockedBook = s.now + 3;
    return;
  }
  let first = paths[0].length <= paths[1].length ? 0 : 1;
  const occ = [s.p, s.a].map((w, j) => laneGap(loc(w), paths[j].path, loc(j ? s.p : s.a)));
  if (occ[first] < 0.445 && occ[first] < occ[1 - first]) first = 1 - first;
  paths[first].path.push(spots[0]);
  paths[1 - first].path.push(spots[1]);
  enter(s, "talk");
  s.cue = "stay";
  s.pending = null;
  s.cued = -10;
  const order = aisleRead(s, occ[first] < 0.443);
  const r = (s.reading = {
    first,
    paths,
    ...order,
    phase: "walk",
    time: 0,
    age: 0,
    wait: 0,
    open: 0,
    fold: 0,
    down: [0, 0],
    wide: false,
  });
  const start = beginVolume(s, r);
  setLeaf(r, clamp(start, 0, r.count - 1));
}
function phaseRead(r, name) {
  r.phase = name;
  r.time = 0;
  r.wait = 0;
}
function leaveBook(s) {
  const r = s.reading,
    ww = [s.p, s.a];
  closeVolume(s, r);
  // At the table only one Snow can pass. Last in, first out.
  if (ww.every((w) => !obstruction(loc(w), ob)) && d(...ww) > 0.445) return endRead(s);
  phaseRead(r, "leave");
  r.paths = ww.map((w, j) => {
    if ((w.z > 2.705 && !obstruction(loc(w), ob)) || Math.abs(w.x - 1.93) > 0.04)
      return { stop: true, path: [] };
    const dest = j === r.first ? [1.91, 2.78] : [1.93, 3.27];
    const path = [dest];
    if ((s.placeQueue?.length || !r.after) && j === r.first) path.push([1.452, 2.895]);
    return { stop: false, path };
  });
  // When interrupted just as the leader enters, use a free exit next to the second walker.
  if (r.paths[1 - r.first].stop && !r.paths[r.first].stop) {
    const other = loc(ww[1 - r.first]),
      q = r.paths[r.first].path[0];
    if (distance(q, other) < 0.465) {
      r.paths[1 - r.first] = { stop: false, path: [[1.93, 3.23]] };
    }
  }
}
function endRead(s) {
  const r = s.reading;
  closeVolume(s, r);
  s.reading = null;
  s.cue = "stay";
  s.cued = -10;
  s.pending = null;
  enter(s, "talk");
  if (r.after) perform(s, r.after);
}
function walkBook(s, dt, c) {
  const r = s.reading,
    ww = [s.p, s.a],
    starts = ww.map(loc),
    back = r.phase === "leave",
    lead = back ? 1 - r.first : (r.lead ?? r.first);
  let made = false;
  for (const j of [lead, 1 - lead]) {
    const w = ww[j],
      mate = ww[1 - j],
      track = r.paths[j],
      old = loc(w);
    if (w.lift) {
      made = true;
      continue;
    }
    const next = track.path[0],
      gap = next ? distance(next, old) : 0;
    const inward = j === r.first ? -1 : 1;
    const goal =
      gap > 0.0001
        ? Math.atan2(next[0] - w.x, w.z - next[1])
        : back
          ? angle(w, mate)
          : -Math.PI / 2 + inward * 0.205;
    const yaw0 = w.yaw;
    const change = turn(w.yaw, goal, 1 - Math.exp(-dt * 8.8)) - yaw0;
    w.yaw += clamp(change, -4.28 * dt, 4.28 * dt);
    track.turn = (track.turn || 0) + Math.abs(w.yaw - yaw0);
    track.pivot = soft((Math.abs(w.yaw - yaw0) / dt - 1.1) / 2.2);
    if (Math.abs(yaw0 - w.yaw) > 0.002) made = true;
    if (next) {
      // Slow for the single-file slip between the table edge and the sofa.
      const narrow = w.z <= 2.87 && Math.abs(w.x - 1.93) < 0.18;
      const stride = narrow ? 0.435 : Math.min(0.86, j ? c.companion : c.speed);
      const easeIn = clamp((Math.cos(w.yaw - goal) - 0.16) * 1.45, 0, 1);
      const pace = Math.min(
        stride,
        (track.v || 0) + dt * 2.56,
        track.path.length < 2 ? 0.085 + gap * 3.5 : 1,
      );
      const step = Math.min(gap, dt * pace * easeIn);
      const x = w.x + Math.sin(goal) * step,
        z = w.z - Math.cos(goal) * step;
      // Compare both displacements over this frame. The follower need
      // only yield the still-occupied part of a bend, not wait for arrival.
      const clearance = narrow || (!back && r.lead != null) ? 0.41099 : 0.443;
      const corridor = j === lead || back ? [] : r.paths[lead].path;
      const ok = mayStep(old, [x,z], starts[1-j], loc(mate), clearance, corridor);
      if (ok && step > 1e-7) {
        w.x = x;
        w.z = z;
        track.v = pace;
        made = true;
      } else track.v = 0;
      if (distance(loc(w), next) < 0.0001) track.path.shift();
    } else if (Math.cos(goal - w.yaw) > 0.999 && w.speed < 0.028) track.stop = true;
    gait(w, old, dt);
  }
  if (r.paths.every((q) => q.stop)) {
    if (back) endRead(s);
    else phaseRead(r, "settle");
    return;
  }
  if (!made) r.wait += dt;
  else r.wait = 0;
  if (r.wait > 1.1) {
    s.blockedBook = s.now + 3;
    endRead(s);
  }
}
function advanceRead(s, dt, mag, c) {
  const r = s.reading;
  r.age += dt;
  r.time += dt;
  if (mag > 0.0001) {
    r.quit = true;
    r.after = "";
  }
  if (r.quit) {
    r.wide = false;
    s.wantHug = 0;
  }
  if (r.phase === "walk" || r.phase === "leave") {
    if (r.phase === "walk" && r.quit) return leaveBook(s);
    walkBook(s, dt, c);
    return;
  }
  s.a.speed *= Math.exp(-dt * 15);
  s.p.speed *= Math.exp(-dt * 15);
  const t = r.time;
  if (r.phase === "settle") {
    r.down[r.first] = soft(t / 1.42);
    r.down[1 - r.first] = soft((t - 0.21) / 1.48);
    if (r.quit) {
      r.from = [...r.down];
      phaseRead(r, "rise");
    } else if (t >= 1.77) phaseRead(r, "open");
  } else if (r.phase === "open") {
    r.open = soft((t - 0.24) / 1.13);
    if (r.quit) {
      r.startOpen = r.open;
      phaseRead(r, "close");
    } else if (t >= 1.55) {
      r.wasOpen = true;
      rememberPage(s, r);
      phaseRead(r, "read");
    }
  } else if (r.phase === "read") {
    if (r.quit) {
      r.startOpen = 1;
      phaseRead(r, "close");
      return;
    }
    r.elapsed += dt;
    let v = r.elapsed,
      i = 0,
      n = r.lines[0].length + r.lines[1].length;
    for (; i < n; i++) {
      const line = i < r.lines[0].length ? r.lines[0][i] : r.lines[1][i - r.lines[0].length];
      const len = 0.62 + 0.196 * line.length + 0.27 * (/[。？！]$/.test(line) ? 1 : 0);
      if (v < len || i === n - 1) {
        r.line = i;
        r.beat = clamp(v / len, 0, 1);
        break;
      }
      v -= len;
    }
  } else if (r.phase === "turn") {
    r.fold = soft((t - 0.28) / 0.89);
    if (t >= 1.46) {
      setLeaf(r, r.next);
      rememberPage(s, r);
      r.newLines = null;
      r.fold = 0;
      r.dir = 0;
      phaseRead(r, "read");
    }
  } else if (r.phase === "close") {
    r.open = r.startOpen * (1 - soft((t - 0.1) / 0.81));
    if (t >= 1.18) {
      r.from = [...r.down];
      phaseRead(r, "rise");
    }
  } else if (r.phase === "rise") {
    r.down = r.from.map((h, j) => h * (1 - soft((t - (j === r.first ? 0.16 : 0)) / 1.38)));
    if (t >= 1.61) leaveBook(s);
  }
}
function statusReading(r) {
  if (r.after === "hug")
    return ["rise", "leave"].includes(r.phase) ? "起来抱你" : "先合好书，再抱你";
  if (r.phase === "read")
    return "一起读 · 第 " + (2 * r.page + (r.line < r.lines[0].length ? 1 : 2)) + " 页";
  return {
    walk: "去沙发前",
    settle: "并肩坐下",
    open: "翻开小说",
    turn: "翻页",
    close: "把书合上",
    rise: "慢慢起身",
    leave: "走出茶几旁",
  }[r.phase];
}

export { statusReading, bookInput, laneGap, readAction, BOOK_CMDS, beginRead, advanceRead, portal };
