import { actors, canFocus, placeOf, tasks } from "./activity-model.mjs";
import { library, placeName, saveLibrary } from "./library.mjs";
import { borrow, putDown, lines, isRoomBook, topBook } from "./loan.mjs";
import { locationOf, stack, slots } from "./book-layout.mjs";
import { volume } from "./editions.mjs";

// An adapter holds an identity and progress, never a serialized room, avatar, or text.
// A destination is a walk-up mark plus a contact. The same path runs in reverse
// to reacquire the item. At rest the original prop belongs to its physical support.
export const supports = {
  night: { route: "BookNight", yaw: Math.PI, label: "床头柜" },
  table: { route: "TeaBooks", yaw: -Math.PI / 2, label: "茶几" },
};
const focus = {
  label: (s, m) => tasks[m.id],
  capture: () => ({}),
  release(s, j) {
    actors(s)[j].task = "idle";
  },
  activate(s, j, m) {
    if (!canFocus(s, j, m.id)) return "这里没法继续，换个位置再试";
    actors(s)[j].task = m.id;
  },
};
const reading = {
  ...focus,
  fresh(s, j) {
    const l = library(s), i = topBook(l);
    if (i == null || actors(s)[j].paused.some(m => m.id === "read" && m.summary.volume === i)) return;
    return { volume: i, version: volume(i).version, spread: l.marks[i].page };
  },
  handoffPending(a) {
    return !!a.book?.newLines || a.book?.open > 0;
  },
  label: (s, m) =>
    "《" + volume(m.summary.volume).title + "》 · " + (m.summary.spread * 2 + 1) + " 页",
  hint: (s, m) => placeName(library(s), m.summary.volume, s),
  capture(s, j) {
    const b = actors(s)[j].book;
    return { volume: b.id, version: volume(b.id).version, spread: b.newLines && b.turn?.state !== "returning" ? b.next : b.page };
  },
  dropSite(s, j, value) {
    return value || (placeOf(s, j) === "bed" ? "night" : "table");
  },
  pickupSite(s, m) {
    return locationOf(library(s), m.summary.volume);
  },
  ownershipError(s, j, m) {
    const i = m.summary.volume, l = library(s);
    if (volume(i).version !== m.summary.version || actors(s)[j].book?.id !== i)
      return "这本书已经变了";
    if (l.loans?.[j] !== i || l.loans[1-j] === i) return "手里的书换了";
  },
  check(s, j, m, site, taking) {
    const l = library(s),
      i = m.summary.volume;
    if (!taking) {
      const stale = this.ownershipError(s, j, m);
      if (stale) return stale;
      if (!Object.hasOwn(supports, site)) return "请选择床头柜或茶几";
      if (site !== "table" && l.bins[site].length >= slots[site])
        return "床头柜已放了书，可以改放茶几";
      return;
    }
    if (m.anchor.seat === "sofa" && s.sofa?.pads.some((p) => p.who === j && p.at === "lap"))
      return "先把腿上的抱枕放好，再取书";
    if (l.loans?.includes(i)) return "这本书还在别人手里";
    if (volume(i).version !== m.summary.version) return "这本书的版本已改变";
    if (!Object.hasOwn(supports, site) || locationOf(l, i) !== site)
      return "这本书在" + placeName(l, i, s) + "，请先放到床头柜或茶几";
    if (stack(l, i).at(-1) !== i) return "这本书被压住了，先移开上面的书";
  },
  release(s, j, m, site) {
    if (!putDown(s, j, site)) return "还没有放稳";
    actors(s)[j].task = "idle";
  },
  acquire(s, j, m) {
    // A reservation is not a durable return. Do not replace the last
    // stable location or bookmark while the hand is still approaching.
    if (!borrow(s, j, m.summary.volume)) return "暂时拿不到这本书";
    const a = actors(s)[j];
    a.still = 0;
    a.book.phase = "carry";
  },
  activate(s, j, m) {
    const a = actors(s)[j];
    const stale = this.ownershipError(s, j, m);
    if (stale) return stale;
    if (a.book.page !== m.summary.spread) {
      a.book.page = m.summary.spread;
      a.book.lines = lines(a.book.id, a.book.page);
      const l = library(s);
      l.marks[a.book.id].page = a.book.page;
      saveLibrary(l);
    }
    a.task = "read";
  },
};
const game = {
  ...focus,
  capture: (s) => ({ world: s.atlas?.index ?? 0 }),
  check(s, j, m, site, taking) {
    if (taking && (s.atlas?.index ?? 0) !== m.summary.world)
      return "共享游戏已换世界，不会覆盖对方的进度";
  },
  hint: (s, m) => s.atlas?.names[m.summary.world] ?? "书桌",
};
const listen = {
  layer: "attention",
  label: () => "听歌",
  capture: () => ({}),
  release(s, j) {
    actors(s)[j].listening = false;
  },
  activate(s, j) {
    actors(s)[j].listening = true;
  },
};
// No pause hook changes the common record clock, a partner's activity, or a
// shared world. Resting intents need just the original support, no hand-off.
export const adapters = { read: reading, game, nap: focus, window: focus, listen };

// Selection and conflicts are actor/prop policies, not route logic.
export function selectedTask(a, choice) {
  if (choice === "listen" || (a.task === "idle" && a.listening))
    return a.listening ? "listen" : null;
  if ((a.task === "read" && !isRoomBook(a.book)) || (a.book && a.task !== "read")) return null;
  return Object.hasOwn(adapters, a.task) ? a.task : null;
}
export function resumeConflict(a, id) {
  if (adapters[id].layer === "attention") return a.task === "nap" ? "先结束小憩" : "";
  return a.task !== "idle" || a.book ? "先暂停或结束手里的事" : "";
}
