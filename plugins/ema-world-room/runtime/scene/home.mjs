// Stable facts in this room, not a schedule. The inspector and future
// planners get metadata. Reading the words is a separate, explicit action.
export const zones = {
  floor: ["沙发落地灯", "柔光", "阅读", 2],
  entry: ["玄关", "留灯", "照亮", 2],
  kitchen: ["厨房", "微光", "备餐", 2],
  bath: ["洗手间", "夜灯", "明亮", 0],
  balcony: ["阳台", "微光", "照亮", 0],
  counter: ["台面灯", "微光", "操作", 1],
};
export const memoPoints = [
  [2.742, 0.677, -6.177],
  [2.89, 0.626, -6.177],
];
export const memoActions = {
  post: "贴留言",
  done: "勾掉留言",
  open: "取消勾选",
  remove: "取下留言",
};
const key = "hd0.home.v1.";
const layout = Object.keys(zones).join(":");
const person = (n) => n === 0 || n === 1;
const level = (n) => Number.isInteger(n) && n >= 0 && n <= 2;
export function cleanMemo(value) {
  if (typeof value !== "string") return "";
  const text = value
    .replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]+/gu, " ")
    .trim();
  return Array.from(text).length <= 32 ? text : "";
}
function decode(v) {
  if (!v || !person(v.by) || !cleanMemo(v.text)) return null;
  const done = v.done === true && person(v.checkedBy);
  return { text: cleanMemo(v.text), by: v.by, done, checkedBy: done ? v.checkedBy : null };
}
export function home(s) {
  if (s.household?.layout === layout) return s.household;
  // A live rig may gain a circuit without losing the current in-memory notes.
  const h = (s.household ??= { levels: {}, volatile: false });
  h.layout = layout;
  function read(id) {
    if (s.rehearsal) return null;
    try {
      return JSON.parse(globalThis.localStorage?.getItem(key + id) ?? "null");
    } catch {
      h.volatile = true;
      return null;
    }
  }
  for (const [id, settings] of Object.entries(zones)) {
    if (level(h.levels[id])) continue;
    const n = read(id);
    h.levels[id] = level(n) ? n : settings[3];
  }
  h.memos ??= [0, 1].map((i) => decode(read("paper" + i)));
  return h;
}
// The resident owns only the reading lamp. Keep local switches and drafts intact.
export function visibleHousehold(s) {
  const h = s.house, dwelling = h?.dwelling;
  if (!dwelling || h.local || s.rehearsal) return { household: s.household };
  const local = s.household ?? home({ rehearsal: true });
  return { dwelling, household: { ...local, levels: { ...local.levels, floor: dwelling.state[4] } } };
}
function save(s, id, v) {
  if (s.rehearsal) return;
  try {
    if (v == null) globalThis.localStorage?.removeItem(key + id);
    else globalThis.localStorage?.setItem(key + id, JSON.stringify(v));
  } catch {
    home(s).volatile = true;
  }
}
export function homeSnapshot(s) {
  const h = home(s);
  return {
    levels: { ...h.levels },
    memos: h.memos.map((m) => m && { by: m.by, done: m.done, checkedBy: m.checkedBy }),
    volatile: h.volatile,
  };
}
export const readMemo = (s, i) => (person(i) ? (home(s).memos[i]?.text ?? "") : "");
export function lightIntent(s, cmd) {
  if (!cmd.startsWith("home:")) return false;
  const match = /^home:light:([a-z]+):([012]|toggle)$/.exec(cmd);
  if (!match || !Object.hasOwn(zones, match[1])) return true;
  const [, id, choice] = match,
    h = home(s);
  const n = choice === "toggle" ? (h.levels[id] ? 0 : 2) : Number(choice);
  h.levels[id] = n;
  save(s, id, n);
  return true;
}
export function prepareMemo(s, { actor, slot, op, text } = {}) {
  if (!person(actor) || !person(slot) || typeof op !== "string" || !Object.hasOwn(memoActions, op))
    return null;
  const old = home(s).memos[slot];
  if (op === "post") {
    const body = cleanMemo(text);
    if (!body || old) return null;
    return { actor, slot, op, value: { text: body, by: actor, done: false, checkedBy: null } };
  }
  if (!old || (op === "done" && old.done) || (op === "open" && !old.done)) return null;
  const value =
    op === "remove"
      ? null
      : { ...old, done: op === "done", checkedBy: op === "done" ? actor : null };
  return { actor, slot, op, value };
}
export function commitMemo(s, job) {
  if (job.committed || job.phase !== "memo") return;
  job.committed = true;
  home(s).memos[job.slot] = job.value;
  save(s, "paper" + job.slot, job.value);
}
