/** Short-lived associations, never tasks. A resident can author a wish; an
 * interrupted activity is only a fact. Previewing either consumes nothing. */
type Dict = Record<string, unknown>;
type Anchor = { place?: string; book?: number; version?: number; target?: string };
type Note = Anchor & { born: number; linked?: boolean; seen?: boolean };
type Wish = Note & { kind: "wish"; text: string };
type Pause = Note & { kind: "pause" } & ({ paused: "desk" } |
  { paused: "reading"; edition: string; page: number; row: number });
type Entry = Wish | Pause;
export type LingeringMemory = Record<string, Entry>;
type World = { places: Record<string, string>; catalog: { version: number; title: string }[]; targets?: ReadonlySet<string> };
type Scene = { at: string; activity: string; held: number | null; close: number[]; edition: string | null };
type Reader = { page: number; row: number; offset: number; clock: number; end: boolean; canNext: boolean };
type Observation = { memory: LingeringMemory; scene: Scene; trace: Pause | null; concern: Wish | null };

const spans = { wish: 86400, pause: 43200 };
const limits = { wish: 3, pause: 2 };
// A scene's object vocabulary is local. Only explicit defaults apply without one.
const targets = new Set<string>();
const target = (id: unknown, w: World): id is string =>
  typeof id === "string" && (w.targets ?? targets).has(id);
const record = (x: unknown): x is Dict => !!x && typeof x === "object" && !Array.isArray(x);
const positive = (n: unknown) => typeof n === "number" && Number.isSafeInteger(n) && n >= 1;
const paper = (i: unknown, w: World): i is number =>
  typeof i === "number" && Number.isInteger(i) && i >= 0 && i < w.catalog.length;

export function lingeringText(text: unknown): string | null {
  if (typeof text !== "string" || /[\p{C}\u2028\u2029<>{}\[\]\x60\\/]/u.test(text)) return null;
  const line = text.trim(), n = [...line].length;
  if (n < 2 || n > 42 || /www\.|https?:|[\p{L}\p{N}_.-]@[\p{L}\p{N}_.-]|[a-z0-9_\u0130\u0131-]{20}/iu.test(line))
    return null;
  return line;
}

function valid(x: unknown, now: number, w: World): x is Entry {
  if (!record(x) || (x.kind !== "wish" && x.kind !== "pause") ||
      typeof x.born !== "number" || !Number.isSafeInteger(x.born) || now < x.born || now - x.born >= spans[x.kind])
    return false;
  if ("place" in x && (typeof x.place !== "string" || !Object.hasOwn(w.places, x.place))) return false;
  if ("book" in x && (!paper(x.book, w) || w.catalog[x.book].version !== x.version)) return false;
  if (x.kind === "wish") return (!("target" in x) || target(x.target, w)) &&
    !!lingeringText(x.text);
  if (x.paused === "desk") return x.place === "desk";
  return x.paused === "reading" && typeof x.edition === "string" && positive(x.page) && positive(x.row);
}

function live(input: unknown, now: number, w: World): LingeringMemory {
  const out: LingeringMemory = {};
  if (!record(input)) return out;
  for (const kind of ["wish", "pause"] as const) {
    const rows: [string, Entry][] = [];
    for (const [k, x] of Object.entries(input))
      if (/^[wp][0-9a-f]{1,14}$/.test(k) && valid(x, now, w) && x.kind === kind) rows.push([k, x]);
    // Only excess entries need an eviction order. Never rank what is shown.
    if (rows.length > limits[kind]) rows.sort(([a, x], [b, y]) =>
      y.born - x.born || Number(BigInt("0x" + b.slice(1)) - BigInt("0x" + a.slice(1))));
    for (const [k, x] of rows.slice(0, limits[kind])) out[k] = { ...x };
  }
  return out;
}

function linked(x: Entry, s: Scene) {
  if (s.activity === "reading" && x.book !== s.held) return false;
  if (x.book !== undefined) return s.close.includes(x.book);
  if (x.kind === "pause" && x.paused === "reading") return x.edition === s.edition && s.activity !== "browsing";
  return x.place !== undefined ? x.place === s.at : s.activity === "resting";
}

function present(x: Entry, now: number, w: World) {
  const hint: Dict = {};
  if (x.kind === "wish") {
    hint.wish = x.text;
    if (x.target !== undefined) hint.target = x.target;
    const age = now - x.born;
    hint.when = age < 900 ? "刚才" : age < 14400 ? "先前" : "好几个小时前";
  } else {
    hint.paused = x.paused;
    if (x.paused === "reading") Object.assign(hint, { page: x.page, row: x.row });
  }
  if (x.book !== undefined) Object.assign(hint, { book: x.book, title: w.catalog[x.book].title });
  if (x.place !== undefined) hint.place = x.place;
  return hint;
}

function recall(memory: LingeringMemory, s: Scene, now: number, w: World, matched?: readonly string[]) {
  const hints: Dict = {};
  for (const [key, x] of Object.entries(memory)) {
    const quiet = x.kind === "wish" && !x.seen && s.activity === "resting" && now - x.born < 14400;
    if (quiet || (!x.linked && linked(x, s)) || (x.kind === "wish" && matched?.includes(key)))
      hints[key] = present(x, now, w);
  }
  return hints;
}

// The actor supplies ordinary inner speech. The chosen World action, not
// free-form output, supplies the anchor. No reference or edit vocabulary.
function impression(raw: unknown, memory: LingeringMemory, s: Scene, now: number,
                    w: World, span?: string): Wish | null {
  if (!record(raw) || Object.keys(raw).some(k => !["text", "book", "place", "target"].includes(k))) return null;
  const text = lingeringText(raw.text);
  if (!text || Object.values(memory).some(x => x.kind === "wish" && x.text === text)) return null;
  // A visible passage is not a new wish. Never return the reader's text.
  if (span && s.edition && (s.held === null || s.activity === "reading")) {
    const chars = [...text];
    for (let i = 0; i + 10 <= chars.length; i++)
      if (span.includes(chars.slice(i, i + 10).join(""))) return null;
  }
  const x: Wish = { kind: "wish", text, born: now };
  if (["book", "place", "target"].filter(k => k in raw).length > 1) return null;
  if ("target" in raw) {
    if (!target(raw.target, w)) return null;
    x.target = raw.target;
  } else if ("book" in raw) {
    if (!paper(raw.book, w) || !s.close.includes(raw.book)) return null;
    x.book = raw.book;
    x.version = w.catalog[x.book].version;
  } else if ("place" in raw) {
    if (typeof raw.place !== "string" || !Object.hasOwn(w.places, raw.place)) return null;
    x.place = raw.place;
  }
  return x;
}

function pause(s: Scene, now: number, w: World, reader?: Reader): Pause | null {
  if (s.activity === "browsing") return { kind: "pause", paused: "desk", born: now, place: "desk" };
  if (s.activity !== "reading" || !s.edition || !reader ||
      !(reader.offset || reader.clock > 0 || reader.end) || (reader.end && !reader.canNext)) return null;
  const x: Pause = { kind: "pause", paused: "reading", born: now,
    edition: s.edition, page: reader.page, row: reader.row + 1, place: s.at };
  if (s.held !== null) Object.assign(x, { book: s.held, version: w.catalog[s.held].version });
  return x;
}

// The pre-action view is read only. A failed action never consumes a cue.
function before(input: unknown, s: Scene, now: number, w: World, note?: unknown, shown?: Dict,
                reader?: Reader, span?: string): Observation {
  const memory = live(input, now, w);
  shown ??= recall(memory, s, now, w);
  for (const [key, x] of Object.entries(memory)) {
    // Moving between tools changes the scene, not the hints actually shown.
    const offered = Object.hasOwn(shown, key);
    x.linked = (offered || !!x.linked) && linked(x, s);
    if (offered) x.seen = true;
  }
  return { memory, scene:s, trace:pause(s, now, w, reader), concern:impression(note, memory, s, now, w, span) };
}

function commit({memory:prior, scene:s, trace, concern}: Observation, dst: Scene, now: number, w: World, revision: number) {
  const memory = live(prior, now, w);
  for (const [key, x] of Object.entries(memory)) {
    if (x.kind !== "pause") continue;
    if (x.paused === "desk") {
      if (dst.activity === "browsing") delete memory[key];
    } else if (dst.activity === "reading" && dst.edition === x.edition) delete memory[key];
    else if (s.held !== null && dst.held === null && x.book === s.held) x.place = dst.at;
  }
  const interrupted = s.activity !== dst.activity || (s.activity === "reading" && s.edition !== dst.edition);
  if (trace && interrupted) memory["p" + revision.toString(16)] = trace;
  return withWish(memory, concern, now, w, revision);
}

function withWish(memory: LingeringMemory, concern: Wish | null, now: number, w: World, revision: number) {
  if (concern) {
    if (concern.book !== undefined) {
      for (const [key, row] of Object.entries(memory))
        if (row.kind === "wish" && row.book === concern.book) delete memory[key];
    }
    memory["w" + revision.toString(16)] = concern;
  }
  return live(memory, now, w);
}

// A later impression can add a wish, never reapply the physical transition.
function wish(input: LingeringMemory, raw: unknown, s: Scene, now: number, w: World, revision: number, span?: string) {
  const memory = live(input, now, w);
  const concern = impression(raw, memory, s, now, w, span);
  return concern && withWish(memory, concern, now, w, revision);
}

export const concerns = { spans, targets, paper, live, recall, before, commit, wish };
