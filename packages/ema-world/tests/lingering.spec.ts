import { expect, it } from "vitest";
import { concerns, lingeringText, type LingeringMemory } from "../src/cognition/lingering.js";

const now = 1_800_000_000;
const places = { desk: "书桌", bed: "床边", shelf: "书架" };
const world = { places, catalog: [{ title: "测试册", version: 1 }], targets: new Set(["tea"]) };
const rest = { at: "desk", activity: "resting", close: [], held: null, edition: null };
const reading = { at: "bed", activity: "reading", close: [0], held: 0, edition: "first" };
const reader = { page: 2, row: 3, offset: 7, clock: 0, end: false, canNext: true };
const { before, commit, recall, live } = concerns;

it("recalls a concern in a quiet moment and again on reentry, without refreshing its age", () => {
  const note = {text:"想看看窗外", place:"bed"};
  const memory = commit(before({}, rest, now, world, note), rest, now, world, 1);
  const shown = recall(memory, rest, now, world);
  expect(shown).toEqual({w1:{wish:note.text, place:"bed", when:"刚才"}});
  const seen = commit(before(memory, rest, now+1, world, note, shown), rest, now+1, world, 2);
  expect(memory.w1.seen).toBeUndefined();
  expect(recall(seen, rest, now+2, world)).toEqual({});
  expect(seen.w1.born).toBe(now);
  expect(recall(seen, {...rest,at:"bed"}, now+14400, world).w1).toMatchObject({when:"好几个小时前"});
  expect(live(seen, now+86400, world)).toEqual({});
});

it("a real interruption follows a returned book until resumed, not a page copy or inferred wish", () => {
  const span = "甲乙丙丁戊己庚辛壬癸";
  const observation = before({}, reading, now, world, {text:span}, {}, reader, span);
  expect(JSON.stringify(observation)).not.toContain(span);
  const held = {...reading,activity:"resting"};
  const paused = commit(observation, held, now, world, 1);
  const shelf = {...rest, at:"shelf", close:[0]};
  const returned = commit(before(paused, held, now, world), rest, now, world, 2);
  const memory = commit(before(returned, rest, now, world), shelf, now, world, 3);
  expect(recall(memory, shelf, now, world)).toEqual({
    p1:{paused:"reading", book:0, title:"测试册", place:"desk", page:2, row:4},
  });
  expect(commit(before(memory, shelf, now, world), reading, now, world, 4)).toEqual({});
  expect(live(memory, now+43200, world)).toEqual({});
  expect(live(memory, now, {places,catalog:[]})).toEqual({});
  for (const point of [{...reader, end:true, canNext:false}, {...reader, offset:0}]) {
    const stop = before({}, reading, now, world, undefined, {}, point);
    expect(commit(stop, held, now, world, 5)).toEqual({});
  }
});

it("accepts no edit commands or actions in a memory and only keeps recent distinct notes", () => {
  for (const text of ["空", "一".repeat(43), "有\n事", "a@b", "https://example.org"])
    expect(lingeringText(text)).toBeNull();
  for (const extra of [{book:0}, {place:"constructor"}, {action:"move"}, {drop:true},
    {ref:"w1"}, {target:"unknown"}, {place:"desk",target:"tea"}])
    expect(before({}, rest, now, world, {text:"试试",...extra}).concern).toBeNull();
  let memory: LingeringMemory = {};
  for (let revision = 1; revision <= 4; revision++) {
    const note = {text:"试试"+revision, target:"tea"};
    memory = commit(before(memory, rest, now, world, note), rest, now, world, revision);
  }
  expect(Object.keys(memory).sort()).toEqual(["w2","w3","w4"]);
  const other = { ...world, targets: new Set(["bell"]) };
  expect(live(memory, now, other)).toEqual({});
  expect(before({}, rest, now, other, {text:"试试",target:"tea"}).concern).toBeNull();
  expect(before({}, rest, now, other, {text:"试试",target:"bell"}).concern?.target).toBe("bell");
  const update = before(memory, rest, now, world, {ref:"w2",drop:true});
  expect(commit(update, rest, now, world, 5).w2).toMatchObject({text:"试试2"});
});

it("records an open tab without its contents and clears it on reentry", () => {
  const scene = {...rest, activity:"browsing"};
  const memory = commit(before({}, scene, now, world), {...rest,at:"bed"}, now, world, 1);
  expect(recall(memory, rest, now, world)).toEqual({p1:{paused:"desk", place:"desk"}});
  expect(commit(before(memory, rest, now, world), scene, now, world, 2)).toEqual({});
});
