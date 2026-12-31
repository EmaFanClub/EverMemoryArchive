import { turnStep, tickObserved } from "./book-contact.mjs";
import { currentBook, readSource } from "./shared-model.mjs";
import { borrow, putDown, topBook, lines, isRoomBook } from "./loan.mjs";
import { library, saveLibrary } from "./library.mjs";
import { volume, spreadCount } from "./editions.mjs";
import { actors, tasks, canFocus, placeOf } from "./activity-model.mjs";
const slide = (x, to, dt) => (x < to ? Math.min(to, x + dt) : Math.max(to, x - dt));
const notice = (s, text) => {
  s.activities.note = text;
  s.activities.until = s.now + 2.6;
  return true;
};
// The loan stays put. Closing the cover for a visit is not a return to the table.
const visitingReader = (s, j) => j === 1 && (s.house?.affection?.reading || s.activities?.actors[1]?.bookRest);
const bookmark = (s, book) => isRoomBook(book) ? s.library?.marks?.[book.id] : undefined;
function turnPage(s, j, cmd) {
  j = readSource(s, j);
  const a = actors(s)[j],
    b = a.book;
  if (!b || b.phase !== "read" || b.open < 1 || b.newLines || a.task !== "read") return;
  const m = bookmark(s, b);
  if (!m) return;
  if (cmd === "pin") {
    m.pin = m.pin === b.page ? null : b.page;
    saveLibrary(s.library);
    return;
  }
  const dest = cmd === "ribbon" ? m.pin : b.page + (cmd === "next" ? 1 : -1);
  if (dest == null || dest < 0 || dest >= spreadCount(b.id) || b.page === dest) return;
  Object.assign(b, {
    dir: Math.sign(dest - b.page),
    next: dest,
    newLines: lines(b.id, dest),
    fold: 0,
  });
}
function tickBook(s, j, dt) {
  const a = actors(s)[j],
    b = a.book;
  // An interrupted return leaves the closed volume on its original
  // support. Never issue another route; reclaim only on a real revisit.
  if (a.bookRest) {
    const rest = a.bookRest, r = s.places?.roles[j];
    if (!b || a.task !== "read" || (b.id ?? null) !== rest.volume ||
        s.library.loans?.[j] !== rest.volume) delete a.bookRest;
    else if (r?.seat === rest.seat && r.want === rest.seat && r.phase === "idle" &&
        r.down > .93 && (rest.seat !== "sofa" || r.slot === rest.slot)) {
      rest.k = Math.max(0, rest.k - dt / 1.32);
      if (!rest.k) delete a.bookRest;
    }
  }
  if (!b) return;
  // A stale page turn may survive a live module update.
  const mark = b.newLines && bookmark(s, b);
  if (b.newLines && (!mark || s.library.loans?.[j] !== b.id || s.library.loans[1-j] === b.id ||
      mark.version !== volume(b.id).version || mark.page !== b.page)) {
    delete b.turn;
    b.newLines = null;
    b.fold = 0;
  }
  if (b.newLines) {
    // Going away for another activity is a deliberate soft pause.
    // Finish once, or wind back an explicitly cancelled turn.
    const leaving = a.task !== "read" || a.still < .28 || s.activities.flow?.actor === j;
    const state = turnStep(b, dt, leaving ? "continue" : undefined);
    if (state === "returned") {
      b.newLines = null;
      delete b.turn;
    } else if (state === "arrived") {
      delete b.turn;
      b.page = b.next;
      b.lines = b.newLines;
      b.newLines = null;
      b.fold = 0;
      mark.page = b.page;
      saveLibrary(s.library);
    }
  }
  // Finish an in-flight turn before folding. The renderer keeps using the
  // same volume on the route; a closed cover is not a returned loan.
  const reading = a.task === "read" && a.still >= 0.28 && !visitingReader(s, j);
  b.phase = a.task !== "read" ? "closing" : reading ? "read" : "carry";
  if (!b.newLines) b.open = slide(b.open, +reading, dt / 0.64);
  if (!b.open && !b.newLines && a.task !== "read") putDown(s, j);
}

const blocked = (s) =>
  !!(
    s.daily ||
    s.reading ||
    s.library?.job ||
    s.hug ||
    s.nearPair ||
    s.wantBook ||
    s.wantHug ||
    s.objects?.job ||
    s.objects?.owner >= 0
  );
const operations = ["task", "listen", "prev", "next", "pin", "ribbon", "go"];
const destinations = { sofa: "Sofa", desk: "DeskSeat", bed: "BedSeat" };
export function personalIntent(s, cmd, perform) {
  if (!cmd.startsWith("activity:") && !cmd.startsWith("sofa:")) return false;
  const [source, op, n, value] = cmd.split(":");
  if (!operations.includes(op)) return source === "activity";
  if (!["0", "1"].includes(n)) return true;
  const j = Number(n),
    a = actors(s)[j];
  // A partner carrying the cup does not own this actor's hands or their book.
  if (
    ((s.daily?.lounge && s.daily.phase === "doing") ||
      (s.objects?.job && s.objects.job.actor !== j) ||
      s.objects?.owner === 1 - j) &&
    currentBook(s, j) &&
    ["prev", "next", "pin", "ribbon"].includes(op)
  ) {
    if (placeOf(s, j) !== "moving") turnPage(s, j, op);
    return true;
  }
  if (blocked(s)) return notice(s, "先结束共同活动或取物");
  // Old sofa controls are a shortcut into the same actor commands.
  if (source === "sofa" && placeOf(s, j) !== "sofa") return notice(s, "等坐稳再试");
  if (op === "go") {
    if (value === "up") perform(j ? "herUp" : "walkOut");
    else if (Object.hasOwn(destinations, value)) perform((j ? "her" : "my") + destinations[value]);
    return true;
  }
  if (op === "listen") {
    if (s.sofa?.pillow?.guest !== j && a.task !== "nap") a.listening = !a.listening;
    return true;
  }
  if (op !== "task") {
    if (placeOf(s, j) !== "moving") turnPage(s, j, op);
    return true;
  }
  if (s.sofa?.pads.some((p) => p.t < 1 && (p.old === j || p.who === j)))
    return notice(s, "等抱枕放稳");
  if (!Object.hasOwn(tasks, value)) return true;
  if (!canFocus(s, j, value))
    return notice(s, s.sofa?.pillow ? "先坐起来，再换活动" : "先腾出手来，把抱枕垫在背后");
  if (value === "read") {
    if (a.book) a.task = "read";
    else {
      if (a.paused.some((m) => m.id === "read" && m.summary.volume === topBook(library(s))))
        return notice(s, "这本书已经暂停，点「取回续读」继续");
      if (!borrow(s, j)) return notice(s, "茶几上没有空闲的书，可以先从书架放一本过来");
      // Adopt the initial game seat only if the reader was already there.
      if (a.book && !s.places && j === 1 && s.mode === "game") perform("herDeskSeat");
    }
  } else {
    if (!s.places && placeOf(s, j) === "desk" && j === 1) perform("herDeskSeat");
    a.task = value;
    if (value === "nap") a.listening = false;
  }
  return true;
}

export function tickPersonal(s, dt) {
  const all = actors(s);
  for (const j of [0, 1]) {
    const a = all[j],
      place = placeOf(s, j);
    const job = s.activities.flow;
    a.still = place === "moving" || job?.actor === j ? 0 : Math.min(1, a.still + dt);
    const exclusive =
      (s.daily && !(s.daily.solo && j===1) && (!s.daily.lounge || !["settling", "doing"].includes(s.daily.phase))) ||
      s.reading ||
      s.wantBook ||
      (s.hug && !visitingReader(s, j)) ||
      s.nearPair ||
      s.places?.after === "read" ||
      s.places?.after === "hug" ||
      s.objects?.owner === j;
    if (a.playOnArrival && place === "desk") {
      if (!a.book) a.task = "game";
      a.playOnArrival = false;
    }
    if (a.playOnArrival && s.places?.roles[j].want !== "desk") a.playOnArrival = false;
    if (
      exclusive ||
      (a.task !== "read" &&
        a.task !== "idle" &&
        !canFocus(s, j, a.task) &&
        s.sofa?.pillow?.guest !== j)
    )
      a.task = "idle";
    tickObserved(a, dt, exclusive || place === "moving" || job?.actor === j);
    // A closed volume in a remote hand is not a local request to put it down.
    if (j === 1 && s.house && !s.house.local && a.book?.phase === "hold" &&
        s.house.held === a.book.id && a.task === "idle") continue;
    tickBook(s, j, dt);
  }
}
export function personalSnapshot(s) {
  const all = actors(s);
  const people = all.map((a, j) => {
    const prop = currentBook(s, j),
      mark = bookmark(s, prop),
      b = mark ? prop : null,
      place = placeOf(s, j);
    return {
      task: a.task,
      listening: a.listening,
      place,
      focus: Object.keys(tasks).filter((k) => canFocus(s, j, k)),
      seated: !!s.places?.roles[j]?.seat || (!s.places && place === "desk"),
      moving: place === "moving",
      following: readSource(s, j) !== j,
      phase: b?.phase,
      carrying: b?.phase === "carry",
      reader: !!prop && !b,
      title: b?.title,
      page: b?.page,
      lines: b?.lines,
      index: b?.id,
      count: b ? spreadCount(b.id) : 0,
      pin: mark?.pin ?? null,
      turning: b ? !!b.newLines || b.open < 1 || b.phase !== "read" : false,
    };
  });
  const i = topBook(library(s));
  return {
    people,
    top: i == null ? "" : volume(i).title,
    locked: blocked(s) || !!s.activities.flow,
    note: s.now < s.activities.until ? s.activities.note : "",
  };
}
