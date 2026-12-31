import { residentLabel } from "../scene/label.mjs";
import { placeOf } from "./activity-model.mjs";
import { catalog, editions, volume, spreadCount } from "./editions.mjs";
import { placesAction } from "./places.mjs";
import { walks } from "./goals.mjs";
import { turn } from "./coordinates.mjs";

import { slots, flat, locationOf, stack } from "./book-layout.mjs";
export { locationOf, stack };
// Never overwrite or inherit the rehearsal shelf's positions, marks or unversioned page.
const storage = catalog ? "hd0.books.print." + catalog : "hd0.books.v1";
const spines = editions.map(({ title, color }) => ({ title, color }));
const valid = (i) => Number.isInteger(i) && !!editions[i];
const tableBook = (i) => i >= 8;
export const highBook = (i) => i === 6 || i === 7;
export function library(s) {
  if (s.library) return s.library;
  let data;
  try {
    if (editions.length && !s.rehearsal) data = JSON.parse(globalThis.localStorage?.getItem(storage) ?? "null");
  } catch {}
  const bins = { table: [], tray: [], night: [], bin: [] },
    seen = new Set();
  for (const [k, n] of Object.entries(slots)) {
    if (!Array.isArray(data?.bins?.[k])) continue;
    for (const i of data.bins[k]) {
      if (!valid(i) || seen.has(i) || bins[k].length >= n) continue;
      bins[k].push(i);
      seen.add(i);
    }
  }
  bins.table.unshift(...[10, 9, 8].filter((i) => valid(i) && !seen.has(i)));
  const marks = editions.map(({ id, version }) => {
    const old = data?.marks?.[id];
    const ok = (n) =>
      old?.version === version && Number.isInteger(n) && n >= 0 && n < spreadCount(id);
    return { version, page: ok(old?.page) ? old.page : 0, pin: ok(old?.pin) ? old.pin : null };
  });
  if (valid(0) && !catalog && !data && s.bookmark > 0 && s.bookmark < spreadCount(0)) marks[0].page = s.bookmark;
  return (s.library = {
    ...(s.rehearsal || !editions.length ? { preview: true } : {}),
    spines,
    selected: valid(data?.selected) ? data.selected : 0,
    bins,
    marks,
    vase: data?.vase === true,
    frame: data?.frame === true,
    drawer: false,
    candle: data?.candle === true,
    lit: false,
    label: typeof data?.label === "string" ? data.label.slice(0, 12) : "留给明天",
    job: null,
    notice: "",
    until: 0,
    change: 0,
  });
}
export function saveLibrary(l) {
  if (l.preview) return;
  const { selected, bins, marks, vase, frame, label, candle } = l;
  try {
    globalThis.localStorage?.setItem(
      storage,
      JSON.stringify({ selected, bins, marks, vase, frame, label, candle }),
    );
  } catch {
    l.volatile = true;
  }
}
export function placeName(l, i, s) {
  if (l.loans?.includes(i)) {
    const site = s && placeOf(s, l.loans.indexOf(i));
    return { bed: "床上", desk: "书桌前", sofa: "沙发上", moving: "随身" }[site] || "手中";
  }
  const k = locationOf(l, i);
  if (k === "shelf") return highBook(i) ? "高层" : flat(i) ? "横叠" : "低层";
  return { sofa: "沙发上", night: "床头", table: "茶几", tray: "取书托", bin: l.label }[k];
}
export function place(l, i, dest) {
  const from = locationOf(l, i);
  if (from !== "shelf") l.bins[from].splice(l.bins[from].indexOf(i), 1);
  if (dest !== "shelf") l.bins[dest].push(i);
  l.change++;
}
function note(s, t) {
  const l = library(s);
  l.notice = t;
  l.until = s.now + 3.4;
}
function locked(s) {
  return !!(
    s.reading ||
    s.wantBook ||
    s.places?.after === "read" ||
    s.daily?.id === "read" ||
    s.library?.job
  );
}
export function canOpenVolume(s) {
  if (!editions.length) return false;
  const l = library(s),
    i = l.selected,
    k = locationOf(l, i);
  if (
    (k === "shelf" && (highBook(i) || (flat(i) && !l.vase))) ||
    stack(l, i).at(-1) !== i ||
    (k === "bin" && !l.drawer)
  ) {
    note(s, "先在物件 → 书架取出这一本");
    return false;
  }
  return true;
}
export function shelfSnapshot(s) {
  const l = library(s),
    i = l.selected,
    loc = locationOf(l, i),
    pile = stack(l, i);
  const above = pile.slice(pile.indexOf(i) + 1);
  const actions = l.candle ? ["light"] : [],
    book = volume(i),
    mark = l.marks[i];
  const props = ["drawer", "label", "frame"];
  if (!l.lit) props.push("candle");
  if (!book) return {id:null, actions:actions.concat(props), reason:"书架上还没有书"};
  let reason = "",
    shift = 0;
  if (l.job) {
    actions.push("cancel");
    reason = jobLabel(s);
  } else if (locked(s)) {
    if (s.reading?.phase === "read" && !s.reading.quit) actions.push("pin");
    actions.push("close");
    reason = "这本书正在共读，合上后留在茶几上";
  } else {
    actions.push("select", ...props);
    if ([3, 4, 5].some((j) => valid(j) && locationOf(l, j) === "shelf")) actions.push("vase");
    if (l.loans?.includes(i))
      reason = (l.loans[0] === i ? "我" : s.house ? residentLabel : "Astra") + "正拿着这本书 · " + placeName(l, i, s);
    else if (loc === "bin" && !l.drawer) reason = "先拉开收纳盒";
    else if (loc === "shelf" && flat(i) && !l.vase) reason = "花瓶压在书上，先移到茶几";
    else if (above.length) {
      const target = loc === "table" ? "tray" : "table";
      reason = "上面还有 " + above.length + " 本 · 先取《" + volume(above.at(-1)).title + "》";
      shift = Math.min(above.length, slots[target] - l.bins[target].length);
      if (shift) actions.push("unstack");
      else reason = "先给取书托腾出位置";
    } else if (loc === "shelf" && highBook(i)) {
      if (l.bins.tray.length < slots.tray) {
        actions.push("lower");
        reason = "这层太高了，用取书托接下来";
      } else reason = "取书托已满，先挪开上面的书";
    } else {
      if(s.house && loc!=="sofa" && !l.bins.sofa?.length)actions.push("sofa");
      for (const to of ["night", "table", "bin"])
        if (loc !== to && l.bins[to].length < slots[to] && (to !== "bin" || l.drawer))
          actions.push(to);
      if ((!s.house||i<=2) && !tableBook(i) && loc !== "shelf" && (!flat(i) || l.vase)) actions.push("home");
      if (
        !s.objects?.job &&
        !(s.objects?.owner >= 0) &&
        !s.daily &&
        !s.hug &&
        !s.pat &&
        !s.nearPair &&
        !s.wantHug &&
        !s.placeQueue?.length &&
        !(s.places?.active >= 0) &&
        !s.p.lift &&
        ["game", "talk"].includes(s.mode)
      ) {
        actions.push("read");
        if (mark.pin !== null && mark.pin !== mark.page) actions.push("returnPin");
      } else reason = "先结束手里的事，再去取书";
    }
  }
  return {
    id: i,
    location: loc,
    place: placeName(l, i, s),
    title: book.title,
    total: book.paper.length,
    page: mark.page,
    pin: mark.pin,
    above,
    shift,
    actions,
    reason: l.until > s.now ? l.notice : reason,
  };
}
function stopWalk(s, reason) {
  const l = library(s);
  const job = l.job;
  if (!job) return;
  l.job = null;
  if (job.phase === "walk") {
    if (s.placeQueue) s.placeQueue = s.placeQueue.filter((k) => k !== job.route);
    const role = s.places?.roles[0];
    if (role?.want === job.target) {
      role.want = role.phase === "in" ? role.site : role.seat;
      if (["walk", "clear"].includes(role.phase)) role.reroute = true;
    }
  }
  if (job.phase === "carry" && (s.wantBook || s.places?.after === "read")) {
    s.wantBook = false;
    if (s.places?.after === "read") s.places.after = "";
  }
  note(s, reason);
}
export function jobLabel(s) {
  const l = s.library,
    j = l?.job;
  if (!j) return "";
  return (
    {
      walk: "去" + placeName(l, j.id) + "取书",
      turn: "转向书脊",
      take: "取下书",
      carry: "带到沙发前",
    }[j.phase] +
    " · " +
    volume(j.id).title
  );
}
export function pickRoute(l) {
  const i = l.selected,
    where = locationOf(l, i);
  if (where === "sofa") return "SofaBook";
  if (where === "table") return "TeaBooks";
  if (where === "night") return "Nightstand";
  if (where === "tray") return "BookTray";
  if (where === "bin") return "BookBox";
  if (flat(i)) return "BookPile";
  return ["BookRow", "BookRowLeft", "BookRowRight"][i];
}
export function libraryIntent(s, cue) {
  if (!cue.startsWith("folio:")) {
    const j = s.library?.job;
    if (
      j &&
      !cue.startsWith("vinyl:") &&
      !cue.startsWith("prop:lamp") &&
      !cue.startsWith("prop:night") &&
      !["nod", "listen", "smile", "stay"].includes(cue)
    ) {
      if (j.phase === "carry" && (cue === "read" || cue === "come")) return false;
      stopWalk(s, "已取消取书");
      if (["read", "closeRead", "release"].includes(cue)) return true;
    }
    return false;
  }
  const l = library(s),
    i = l.selected;
  const [, cmd, value] = cue.split(":");
  const view = shelfSnapshot(s);
  if (!view.actions.includes(cmd)) {
    note(s, view.reason || "先给这本书留个位置");
    return true;
  }
  l.until = 0;
  if (cmd === "cancel") {
    stopWalk(s, "已取消取书");
    return true;
  }
  if (cmd === "close") {
    if (s.reading) s.reading.quit = true;
    else {
      s.wantBook = false;
      if (s.places?.after === "read") s.places.after = "";
    }
    return true;
  }
  if (cmd === "select") {
    if (!/^([0-9]|10)$/.test(value) || !valid(Number(value))) return true;
    l.selected = Number(value);
  } else if (cmd === "pin") {
    const m = l.marks[i];
    m.pin = m.pin === s.reading.page ? null : s.reading.page;
    s.reading.pin = m.pin;
    note(s, m.pin === null ? "已取下书签" : "已夹在第 " + (2 * m.pin + 1) + " 页");
  } else if (["read", "returnPin"].includes(cmd)) {
    if (l.drawer && view.location !== "bin") {
      l.drawer = false;
      l.change++;
    }
    const target = pickRoute(l);
    l.job = {
      id: i,
      target,
      route: "my" + target,
      phase: "walk",
      t: 0,
      from: view.location,
      page: cmd === "returnPin" ? view.pin : view.page,
    };
    placesAction(s, l.job.route);
  } else if (cmd === "unstack") {
    for (const n of view.above.slice(-view.shift).reverse())
      place(l, n, view.location === "table" ? "tray" : "table");
    note(s, "已挪开 " + view.shift + " 本");
  } else if (cmd === "light") {
    l.lit = !l.lit;
  } else if (["drawer", "frame", "vase", "candle"].includes(cmd)) {
    l[cmd] = !l[cmd];
    l.change++;
  } else if (cmd === "label") {
    l.label =
      cue
        .slice(12)
        .replace(/[\p{C}]/gu, "")
        .trim()
        .slice(0, 12) || "留给明天";
  } else {
    place(l, i, { lower: "tray", home: "shelf" }[cmd] || cmd);
    note(s, "《" + volume(i).title + "》 · " + placeName(l, i, s));
  }
  saveLibrary(l);
  return true;
}
export function tickLibrary(s, inp, dt, read) {
  const l = library(s),
    j = l.job;
  if (!j) return;
  j.t += dt;
  if (inp.x || inp.z || s.p.lift || s.objects?.job || s.pat || s.hug)
    return stopWalk(s, "已停下，书留在原位");
  if (j.phase === "carry") {
    if (s.reading) l.job = null;
    else if (j.t > 30 || s.blockedBook > s.now || (!s.wantBook && !s.places?.after && j.t > 1))
      stopWalk(s, "暂时走不过去，书留在原位");
    return;
  }
  if (j.t > 32 || s.places?.blocked > s.now) return stopWalk(s, "过道被挡住了，书留在原位");
  if (j.phase === "walk") {
    if (
      s.placeQueue?.length ||
      s.places?.active >= 0 ||
      s.places?.roles.some((r) => r.want !== r.seat)
    )
      return;
    const [x, z] = walks[j.target].p[0];
    if (Math.hypot(x - s.p.x, z - s.p.z) > 0.045) return stopWalk(s, "距离太远，换个位置再取书");
    j.phase = "turn";
    j.t = 0;
  }
  const yaw = j.target === "SofaBook" ? Math.PI/2 : j.target === "Nightstand" ? Math.PI : -Math.PI / 2;
  s.p.yaw = turn(s.p.yaw, yaw, 1 - Math.exp(-8 * dt));
  if (j.phase === "turn" && j.t > 0.46 && Math.cos(s.p.yaw - yaw) > 0.999) {
    j.phase = "take";
    j.t = 0;
  }
  if (j.phase === "take" && j.t >= 1.36) {
    j.phase = "carry";
    j.t = 0;
    read();
  }
}
export function beginVolume(s, r) {
  const l = library(s),
    i = l.selected,
    book = volume(i);
  const j = l.job;
  Object.assign(r, {
    volume: i,
    title: book.title,
    color: book.color,
    total: book.paper.length,
    count: spreadCount(i),
    carried: j?.phase === "carry",
    pin: l.marks[i].pin,
  });
  const page = j?.page ?? l.marks[i].page;
  s.bookmark = page;
  return page;
}
export function rememberPage(s, r) {
  const l = library(s);
  l.marks[r.volume ?? 0].page = r.page;
  s.bookmark = r.page;
  saveLibrary(l);
}
export function closeVolume(s, r) {
  const l = library(s);
  if (!r.wasOpen || r.shelved) return;
  r.shelved = true;
  place(l, r.volume ?? 0, "table");
  rememberPage(s, r);
}
