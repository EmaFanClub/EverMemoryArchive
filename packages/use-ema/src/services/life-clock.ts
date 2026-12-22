import { existsSync, lstatSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  actorDigest, beginResident, CONTINUOUS_WINDOW_MS, finishResident, hd0Fixture, hd0Labels,
  newResident, readEpisodeFeed, residentDurations, residentView, type ActorBinding,
  type EpisodeReceipt, type LifeCourse, type ResidentWorld, type SemanticGraph,
} from "@prism-shadow/EverMemoryArchive";
import type { Decision, LifeAnswer } from "./life-model.js";

// One committed checkpoint per actor, including the terminal receipts. The two
// Studio files are projections: after a crash they can be rebuilt without a turn.
type Receipt = Omit<EpisodeReceipt, "actor" | "space" | "source">;
type Wish = { kind: "wish"; text: string; born: number; place?: string; target?: string;
  seen?: boolean; linked?: boolean };
type Snapshot = ResidentWorld & {
  source: string; next: number; pending: boolean; prevent?: boolean; errors: number; fault?: string;
  activity: "resting"; turn: number; receipts: Receipt[]; course?: LifeCourse; associations?: SemanticGraph;
  lingering: Record<string, Wish>; history: { at: number; what: string }[];
  reflections: { at: number; text: string }[];
};

function read(file: string, limit: number) {
  if (!existsSync(file)) return;
  const st = lstatSync(file);
  if (!st.isFile() || st.nlink !== 1 || st.size > limit) throw Error("invalid_binding");
  return JSON.parse(readFileSync(file, "utf8"));
}
function save(file: string, value: object) {
  const tmp = file + "." + crypto.randomUUID();
  writeFileSync(tmp, JSON.stringify(value), { flag: "wx", mode: 0o600, flush: true });
  renameSync(tmp, file);
}

const seconds = () => Math.floor(Date.now() / 1000);
const phrase = (s: unknown): s is string => typeof s === "string" &&
  [...s.trim()].length >= 2 && [...s].length <= 42 && !/[\p{C}<>{}\[\]\x60\\/\u2028\u2029]|https?:|www\.|\S+@\S+|[\w-]{20}/iu.test(s);

function load(home: string, binding: ActorBinding, now: number): Snapshot {
  const file = join(home, "resume.json");
  const saved = read(file, 1024 * 1024);
  const defaults = { activity: "resting" as const, next: now + 5, errors: 0, pending: false, history: [],
    source: binding.source, turn: 0, lingering: {}, receipts: [], reflections: [] };
  if (saved === undefined) {
    if (["continuous-life.json", "experience.json"].some(name => existsSync(join(binding.privateDir, name))))
      throw Error("missing checkpoint");
    return { ...defaults, ...newResident(now) };
  }
  // Never treat a bad checkpoint as a first boot. A previously managed
  // unstocked checkpoint can be opened in place, but not a standalone reader.
  if (!saved || !Number.isSafeInteger(saved.next) || typeof saved.pending !== "boolean" ||
      saved.activity !== "resting" || saved.edition || saved.link ||
      (saved.source !== undefined && saved.source !== binding.source)) throw Error("invalid_binding");
  residentView(saved, now);
  if (!saved.source) {
    const { persona: actor, space, source } = binding;
    const feed = readEpisodeFeed(read(join(binding.privateDir, "continuous-life.json"), 512 * 1024),
      { actor, space, source }, now * 1000 + 999);
    saved.receipts = feed?.events.map(({actor, space, source, ...receipt}) => receipt) ?? [];
    const last = Math.max(0, ...saved.receipts.map((r: Receipt) =>
      /^life:\d{1,14}$/.test(r.id) ? Number(r.id.slice(5)) : 0));
    const job = saved.dwelling.current;
    saved.turn = Math.max(saved.habitat.revision, last + (job ? 1 : 0),
      Number.isSafeInteger(job?.key) ? job.key : 0);
  }
  if (!Number.isSafeInteger(saved.turn) || saved.turn < 0 || !Array.isArray(saved.receipts) ||
      !Array.isArray(saved.history) || !Number.isSafeInteger(saved.errors) || saved.errors < 0)
    throw Error("invalid checkpoint");
  if (saved.pending) {
    saved.next = Math.max(saved.next, now + 300);
    saved.pending = false;
    saved.fault = "interrupted";
  }
  return { ...defaults, ...saved };
}

function remember(s: Snapshot, wish: unknown, now: number, view: ReturnType<typeof residentView>,
                  shown: Record<string, unknown>) {
  const memory = s.lingering;
  for (const [key, w] of Object.entries(memory)) {
    if (Object.hasOwn(shown, key)) w.seen = true;
    w.linked = !w.place || w.place === view.habitat.at;
  }
  if (!wish || typeof wish !== "object") return;
  const { text, ref, place, target, drop } = wish as Record<string, unknown>;
  if (ref !== undefined && (typeof ref !== "string" || !Object.hasOwn(shown, ref))) return;
  if (drop === true && typeof ref === "string") { delete memory[ref]; return; }
  if (!phrase(text) || drop !== undefined || "book" in wish ||
      (place !== undefined && (typeof place !== "string" || !Object.hasOwn(view.habitat.places, place))) ||
      (target !== undefined && (typeof target !== "string" || !hd0Fixture(target) || place !== undefined)) ||
      Object.values(memory).some(w => w.text === text)) return;
  const key = ref ?? ("w" + s.turn.toString(16));
  memory[key] = { kind: "wish", born: now, text, place, target };
  const oldest = Object.keys(memory).sort((a,b) => memory[a].born - memory[b].born);
  if (oldest.length > 3) delete memory[oldest[0]];
}

type Report = { activity: string; nextAt: number; planner: string; reason?: string };
export function startClock(home: string, binding: ActorBinding,
    decide: (view: object) => Promise<Decision>, active: () => boolean,
    report: (status: Report) => void, fail: (reason: string) => void) {
  const path = join(home, "writer.sqlite");
  if (existsSync(path) && !lstatSync(path).isFile()) throw Error("invalid_binding");
  const gate = new DatabaseSync(path);
  // Same process and cross-process contention both fail immediately. The OS
  // releases the lock on a crash. No PID files, polling processes or ports.
  try { gate.exec("BEGIN IMMEDIATE"); }
  catch (err) {
    gate.close();
    throw Error((err as {errcode?:number}).errcode === 5 ? "busy" : "storage");
  }
  let s: Snapshot;
  let timer: NodeJS.Timeout | undefined;
  let closed = false;
  const { persona: actor, space, source, privateDir } = binding;
  const scope = { v: 1, actor, space, source };
  const current = () => s.dwelling.current?.id ?? s.activity;
  function publish(changed: boolean) {
    const at = Date.now();
    if (changed) {
      s.receipts = s.receipts.filter(e => e.at > at - CONTINUOUS_WINDOW_MS).slice(-2048);
      save(join(home, "resume.json"), s);
      save(join(privateDir, "continuous-life.json"),
        { ...scope, asOf: at, truncated: s.receipts.length >= 2048, events: s.receipts });
    }
    const activity = current();
    const events = s.history.slice(-4).map(e => ({ kind: "activity", at: e.at * 1000, text: e.what }));
    for (const e of s.reflections) events.push({ kind: "reflection", at: e.at * 1000, text: e.text });
    save(join(privateDir, "experience.json"), { ...scope, at, current: { place: s.habitat.at, activity }, events });
    report({ activity, nextAt: s.next, planner: s.prevent ? "blocked" : s.pending ? "deciding" :
      s.fault ? "deferred" : "ready", reason: s.fault || undefined });
  }
  function complete(action: string, start: number, end: number) {
    s.receipts.push({ id: "life:" + s.turn, world: "life", startedAt: start * 1000, at: end * 1000,
      action, outcome: "completed", participant: "self" });
    s.history = [...s.history, { at: end, what: "完成：" + hd0Labels[action] }].slice(-10);
  }
  function observe(now: number) {
    const view = residentView(s, now);
    const onMind: Record<string, unknown> = {};
    for (const [key, w] of Object.entries(s.lingering)) {
      const age = now - w.born;
      if (!/^w[\da-f]+$/.test(key) || !phrase(w.text) || age < 0 || age >= 86400) delete s.lingering[key];
      else if ((!w.seen && age < 14400) || (!w.linked && (!w.place || w.place === s.habitat.at)))
        onMind[key] = { wish: w.text, place: w.place, target: w.target };
    }
    const events = s.receipts.slice(-4).map(e => ({ id: Number(e.id.slice(5)), action: e.action,
      ago: now - Math.floor(e.at/1000), status: e.outcome })).filter(e => Number.isSafeInteger(e.id));
    return { ...view, event: "clock", current: s.activity, onMind,
      review: events.length ? {events} : undefined, associationBook: { now, graph: s.associations },
      courseFrame: { now, turn: s.turn, prior: s.course, company: "unknown", spans: residentDurations } };
  }
  function commit(answer: LifeAnswer, view: ReturnType<typeof observe>, now: number) {
    const { plan, lifeUpdate, associationUpdate } = answer;
    beginResident(s, plan, now);
    const job = s.dwelling.current;
    const { duration, delay } = lifeUpdate?.audit ?? {};
    s.next = now + (job && job.end - job.start === duration && typeof delay === "number" &&
      Number.isInteger(delay) && delay >= Math.max(60, duration) && delay <= plan.seconds ? delay : plan.seconds);
    if (!job) complete(plan.action, now, now);
    if (lifeUpdate) s.course = lifeUpdate.course;
    if (associationUpdate) s.associations = associationUpdate.graph;
    remember(s, plan.wish, now, view, view.onMind);
    const review = plan.review;
    if (review?.refs?.length && phrase(review.feeling) &&
        review.refs.every(id => view.review?.events.some(e => e.id === id)))
      s.reflections = [...s.reflections, { at: now, text: review.feeling }].slice(-4);
    s.errors = 0;
    delete s.fault;
  }
  function schedule() {
    // Refresh the private projection without querying a model. Never catch up
    // missed ticks. A lease expiring is not a new decision.
    const due = s.dwelling.current?.end ?? (s.prevent ? Infinity : s.next);
    timer = setTimeout(() => { void tick().catch(() => { if (!closed) fail("storage"); }); },
      Math.max(1, Math.min(55000, due * 1000 - Date.now())));
    timer.unref();
  }
  async function tick() {
    if (closed) return;
    if (!active()) return fail("invalid_binding");
    const now = seconds();
    const job = s.dwelling.current;
    if (job && finishResident(s, now)) {
      complete(job.id, job.start, job.end);
      publish(true);
    } else if (s.next > now || s.prevent) publish(false);
    if (!s.prevent && !s.dwelling.current && s.next <= now) {
      s.pending = true;
      s.turn++;
      const view = observe(now);
      publish(true);
      let answer: Decision;
      try { answer = await decide(view); }
      catch (err) {
        if (!closed) fail(err instanceof Error ? err.message : "model_missing");
        return;
      }
      if (closed) return;
      if (!active()) return fail("invalid_binding");
      const done = seconds();
      if (!("error" in answer)) {
        try { commit(answer, view, done); }
        catch { answer = { error: "action" }; }
      }
      if ("error" in answer) {
        s.fault = answer.error;
        s.errors++;
        s.next = answer.renew ? answer.renew + 2 : done + Math.min(21600, 300 * 2 ** (s.errors - 1));
      }
      s.pending = false;
      publish(true);
    }
    schedule();
  }
  try {
    if (source !== actorDigest(home)) throw Error("invalid_binding");
    s = load(home, binding, seconds());
    const now = seconds();
    const job = s.dwelling.current;
    if (job && finishResident(s, now)) complete(job.id, job.start, job.end);
    if (s.next <= now) s.next = now + 2;
    publish(true);
    schedule();
  } catch {
    gate.close();
    throw Error("storage");
  }
  return () => {
    closed = true;
    clearTimeout(timer);
    gate.close();
  };
}
