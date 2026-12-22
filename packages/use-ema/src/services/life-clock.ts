import { existsSync, lstatSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  actorDigest, beginResident, CONTINUOUS_WINDOW_MS, finishResident, hd0Labels,
  driveLife, nextPulse, resumeLife, observeLingering, rememberLingering, lingeringText, type LingeringMemory,
  newResident, readEpisodeFeed, residentDurations, residentView, type ActorBinding,
  type EpisodeReceipt, type LifeCourse, type ResidentWorld, type SemanticGraph,
} from "@prism-shadow/EverMemoryArchive";
import type { Decision, LifeAnswer } from "./life-model.js";

// One committed checkpoint per actor, including the terminal receipts. The two
// Studio files are projections: after a crash they can be rebuilt without a turn.
type Receipt = Omit<EpisodeReceipt, "actor" | "space" | "source">;
type Snapshot = ResidentWorld & {
  source: string; next: number; pending: boolean; prevent?: boolean; errors: number; fault?: string;
  activity: "resting"; turn: number; receipts: Receipt[]; course?: LifeCourse; associations?: SemanticGraph;
  lingering: LingeringMemory; history: { at: number; what: string }[];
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
function load(home: string, binding: ActorBinding, now: number): Snapshot {
  const file = join(home, "resume.json");
  const saved = read(file, 1024 * 1024);
  const defaults = { activity: "resting" as const, next: resumeLife(now), errors: 0, pending: false, history: [],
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
  saved.next = resumeLife(now, saved);
  if (saved.pending) {
    saved.pending = false;
    saved.fault = "interrupted";
  }
  return { ...defaults, ...saved };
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
  let cancelWait: (() => void) | undefined;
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
    const { memory, onMind } = observeLingering(s.lingering, view.habitat, now);
    s.lingering = memory;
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
    if (!job) complete(plan.action, now, now);
    if (lifeUpdate) s.course = lifeUpdate.course;
    if (associationUpdate) s.associations = associationUpdate.graph;
    s.lingering = rememberLingering(s.lingering, view.habitat, now, s.turn, plan.wish, view.onMind);
    const review = plan.review;
    const feeling = lingeringText(review?.feeling);
    if (review?.refs?.length && feeling &&
        review.refs.every(id => view.review?.events.some(e => e.id === id)))
      s.reflections = [...s.reflections, { at: now, text: feeling }].slice(-4);
    return { now, duration: job && job.end - job.start || undefined, audit: lifeUpdate?.audit };
  }
  function advance(now: number) {
    const job = s.dwelling.current;
    if (job && finishResident(s, now)) {
      complete(job.id, job.start, job.end);
      return true;
    }
    return false;
  }
  try {
    if (source !== actorDigest(home)) throw Error("invalid_binding");
    s = load(home, binding, seconds());
    advance(seconds());
    publish(true);
  } catch {
    gate.close();
    throw Error("storage");
  }

  let selection: LifeAnswer | undefined;
  let view: ReturnType<typeof observe>;
  const pulse = () => ({ now: Date.now()/1000, next: s.next, errors: s.errors, prevent: s.prevent,
    occupiedUntil: s.dwelling.current?.end });
  const check = () => {
    if (!closed && !active()) fail("invalid_binding");
    return !closed;
  };
  // Only project the current state on a heartbeat. The core decides if a
  // turn is due. In particular a timer cannot choose or replay a command.
  void driveLife({
    frame() {
      if (!check()) return null;
      if (advance(seconds())) publish(true);
      return pulse();
    },
    idle() { if (!closed) publish(false); },
    begin() {
      if (!check()) throw Error("disconnected");
      s.pending = true;
      s.turn++;
      view = observe(seconds());
      publish(true);
      return null;
    },
    async choose() {
      if (!check()) return null;
      let answer: Decision;
      try { answer = await decide(view); }
      catch (err) {
        if (!closed) fail(err instanceof Error ? err.message : "model_missing");
        return null;
      }
      if (!check()) return null;
      if ("error" in answer) return { ...answer, now: seconds() };
      selection = answer;
      return { action: answer.plan.action, seconds: answer.plan.seconds, now: seconds() };
    },
    apply() {
      if (!selection || !check()) return null;
      try { return commit(selection, view, seconds()); }
      catch { return { error: "action", now: seconds() }; }
    },
    finish(outcome) {
      if (closed) return;
      selection = undefined;
      s.pending = false;
      s.errors = outcome.errors;
      s.fault = outcome.fault ?? undefined;
      s.next = outcome.next;
      if (outcome.stage === "blocked") s.prevent = true;
      publish(true);
    },
    wait() {
      if (closed) return false;
      return new Promise<boolean>(resolve => {
        const timer = setTimeout(() => { cancelWait = undefined; resolve(true); },
          Math.ceil(nextPulse(pulse(), 55) * 1000));
        timer.unref();
        cancelWait = () => { clearTimeout(timer); resolve(false); };
      });
    },
  }).catch(() => { if (!closed) fail("storage"); });
  return () => {
    closed = true;
    cancelWait?.();
    gate.close();
  };
}
