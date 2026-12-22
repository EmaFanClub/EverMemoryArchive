import { expect, it } from "vitest";
import { lingeringCommand, lingeringText, observeLingering, rememberLingering } from "../src/cognition/lingering.js";

const now = 1_800_000_000;
const places = { desk: "书桌", bed: "床边", shelf: "书架" };
const desk = { at: "desk", places }, bed = { at: "bed", places };
const world = { places, catalog: [{ title: "测试册", version: 1 }] };
const rest = { at: "desk", activity: "resting", close: [], held: null, edition: null };
const reading = { at: "bed", activity: "reading", close: [0], held: 0, edition: "first" };
const reader = { page: 2, row: 3, offset: 7, clock: 0, end: false, canNext: true };
const run = (op: string, data: object) => lingeringCommand({ op, now, world, ...data });

it("uses the same offered references, quiet moment, reentry and expiry in both hosts", () => {
  const wish = { text: "想看看窗外", place: "bed" };
  const memory = rememberLingering({}, desk, now, 1, wish, {});
  const observation = run("before", { memory: {}, scene: rest, wish });
  expect(run("commit", { observation, scene: rest, revision: 1 })).toEqual(memory);
  const { onMind } = observeLingering(memory, desk, now);
  expect(onMind).toEqual(run("question", { memory, scene: rest }));
  expect(onMind).toEqual({ w1: { wish: wish.text, place: "bed", when: "刚才" } });
  const seen = rememberLingering(memory, desk, now + 1, 2, wish, onMind);
  expect(memory.w1.seen).toBeUndefined();
  expect(observeLingering(seen, desk, now + 2).onMind).toEqual({});
  const drop = { ref: "w1", drop: true };
  expect(rememberLingering(seen, desk, now + 3, 3, drop, {})).toEqual(seen);
  const later = observeLingering(seen, bed, now + 14400).onMind;
  expect(later.w1).toMatchObject({ when: "好几个小时前" });
  expect(rememberLingering(seen, bed, now + 14400, 4, drop, later)).toEqual({});
  expect(observeLingering(seen, bed, now + 86400).memory).toEqual({});
});

it("a real interruption follows a returned book until resumed, not a page copy or inferred wish", () => {
  const span = "甲乙丙丁戊己庚辛壬癸";
  const observation = run("before", { memory: {}, scene: reading, reader, wish: { text: span }, span });
  expect(JSON.stringify(observation)).not.toContain(span);
  const held = { ...reading, activity: "resting" };
  const paused = run("commit", { observation, scene: held, revision: 1 });
  const shelf = { ...rest, at: "shelf", close: [0] };
  const put = run("before", { memory: paused, scene: held });
  const returned = run("commit", { observation: put, scene: rest, revision: 2 });
  const leave = run("before", { memory: returned, scene: rest });
  const memory = run("commit", { observation: leave, scene: shelf, revision: 3 });
  expect(run("question", { memory, scene: shelf })).toEqual({
    p1: { paused: "reading", book: 0, title: "测试册", place: "desk", page: 2, row: 4 },
  });
  const resume = run("before", { memory, scene: shelf });
  expect(run("commit", { observation: resume, scene: reading, revision: 4 })).toEqual({});
  expect(run("live", { memory, now: now + 43200 })).toEqual({});
  expect(run("live", { memory, world: { places, catalog: [] } })).toEqual({});
  for (const options of [{ wish: { drop: true } }, { reader: { ...reader, end: true, canNext: false } },
    { reader: { ...reader, offset: 0 } }]) {
    const stop = run("before", { memory: {}, scene: reading, reader, ...options });
    expect(run("commit", { observation: stop, scene: held, revision: 5 })).toEqual({});
  }
});

it("rejects unsafe annotations and keeps only the three newest distinct wishes", () => {
  for (const text of ["\u{1f36c}好", "🎵好"]) expect(lingeringText(text)).toBe(text);
  for (const text of ["空", "一".repeat(43), "有\n事", "a@b", "https://example.org"])
    expect(lingeringText(text)).toBeNull();
  for (const extra of [{ book: 0 }, { place: "constructor" }, { action: "move" },
    { target: "unknown" }, { place: "desk", target: "tea" }])
    expect(rememberLingering({}, desk, now, 1, { text: "试试", ...extra }, {})).toEqual({});
  let memory = {};
  for (let revision = 1; revision <= 4; revision++)
    memory = rememberLingering(memory, desk, now, revision, { text: "试试" + revision, target: "tea" }, {});
  expect(Object.keys(memory).sort()).toEqual(["w2", "w3", "w4"]);
});

it("records an open tab without its contents and clears it on reentry", () => {
  const scene = { ...rest, activity: "browsing" };
  const observation = run("before", { memory: {}, scene });
  const memory = run("commit", { observation, scene: { ...rest, at: "bed" }, revision: 1 });
  expect(run("question", { memory, scene: rest })).toEqual({ p1: { paused: "desk", place: "desk" } });
  const resume = run("before", { memory, scene: rest });
  expect(run("commit", { observation: resume, scene, revision: 2 })).toEqual({});
});

it("inherits only an offered anchor and never refreshes an unchanged line", () => {
  const wish = { text: "泡杯茶吧", target: "tea" };
  const memory = rememberLingering({}, desk, now, 1, wish, {});
  const shown = observeLingering(memory, desk, now).onMind;
  const repeat = rememberLingering(memory, desk, now + 90, 2, { ref: "w1", text: wish.text }, shown);
  expect(repeat.w1.born).toBe(now);
  const revise = rememberLingering(memory, desk, now + 90, 2, { ref: "w1", text: "茶凉了吗" }, shown);
  expect(revise).toEqual({ w2: { kind: "wish", text: "茶凉了吗", born: now + 90, target: "tea" } });
});
