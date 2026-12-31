import { expect, it } from "vitest";
import { describeWorldFacts } from "@prism-shadow/EverMemoryArchive/world-sdk";
import { hd0Book, hd0Fixture, hd0House, hd0ObservationFacts, hd0Shared, hd0SkillObject, matchesHD0Target } from "../src/hd0-actions.js";
import { remoteActivityHint } from "../src/hd0-view.js";
import * as house from "../src/resident.js";

const epoch = 1_800_000_000;
const home = () => house.initial(epoch);

it("uses one catalog for leases, projections, observed changes and outcomes", () => {
  expect(Object.keys(house.durations).sort()).toEqual(hd0House.map(x => x.id).sort());
  for (const { id } of hd0Shared) expect(house.effect(id), id).toBeTruthy();
  for (const id of ["lamp_fake", "water_break", "cook_more", "__proto__", "private", null])
    expect(house.effect(id)).toBeNull();
  const w = home();
  for (const id of house.choices(w, epoch, false)) {
    const copy = structuredClone(w);
    const lease = house.begin(copy, id, epoch, 43200, false, {});
    expect(lease.end - epoch).toBe(house.durations[id]);
    expect(house.project(copy, epoch, false).available).toEqual([]);
    expect(() => house.begin(copy, id, epoch, 60, false, {})).toThrow();
    house.validate(copy, epoch);
    expect(house.finish(copy, lease.end - 1, false)).toBeNull();
    expect(house.finish(copy, lease.end + 500, false)).toBeTruthy();
    expect(house.finish(copy, lease.end + 500, false)).toBeNull();
    expect(copy.last).toMatchObject({ id, at: lease.end, status: "completed" });
    house.validate(copy, lease.end + 500);
  }
});

it("reads legacy flags without inventing a visitor and rejects impossible leases", () => {
  const w = home();
  w.kitchen = "dirty";
  w.tea = 1;
  expect(house.summary(w, epoch)).toMatchObject({ myPlate: 2, otherPlate: 2, myCupMl: 150, otherCupMl: 0 });
  expect(house.choices(w, epoch, false)).not.toContain("refill");
  expect(w.sips).toBeUndefined();
  w.current = { id: "drink", start: epoch, end: epoch + 12, origin: "timer", key: 7 };
  house.validate(w, epoch);
  for (const bad of [{ id: "meal" }, { id: "refill" }, { end: epoch + 1 }, { end: epoch + 13 }])
    expect(() => house.validate({ ...w, current: { ...w.current!, ...bad } }, epoch)).toThrow();
  expect(() => house.validate(w, epoch, true)).toThrow();
  house.finish(w, epoch + 20, false);
  expect(w.sips).toEqual([0, epoch + 12]);
  expect(w.last).toMatchObject({ id: "drink", key: 7, at: epoch + 12 });
});

it("guards the original cool-down and plant thresholds independent of ticks", () => {
  const d = home();
  d.washAt = d.water = d.showerAt = d.pots.living.dust = epoch;
  const offers = (elapsed: number) => house.choices(d, epoch + elapsed, false);
  for (const [action, threshold] of [["water_break", 300], ["wash", 1801], ["shower", 3601],
    ["wipe_living", 94 * 36 * 49.5]] as const) {
    expect(offers(threshold - 1)).not.toContain(action);
    expect(offers(threshold)).toContain(action);
  }
  expect(offers(82 * 36 * 55)).not.toContain("water_desk");
  expect(offers(82 * 36 * 56)).toContain("water_desk");
  house.begin(d, "wash", epoch + 1800.5, 60, false, { origin: "studio" });
  house.validate(d, epoch + 1801);
});

it("offers a refill for a cup that was drunk from, not an empty legacy slot or a new serving", () => {
  const w = home();
  expect(house.choices(w, epoch, false)).not.toContain("refill");
  house.serve(w, epoch, "brew");
  expect(house.choices(w, epoch, false)).not.toContain("refill");
  const sip = epoch + 1;
  house.serve(w, sip, "drink");
  for (const elapsed of [1199, 1200, 8000]) {
    const view = house.project(w, sip + elapsed, false);
    expect(view.cups).toEqual([100, 0]);
    expect(view.available).toContain("refill");
    expect(view.visitor).not.toContain("refill");
  }
  const later = sip + 8000;
  const job = house.begin(w, "refill", later, 90, false, {});
  house.validate(w, later);
  house.finish(w, job.end, false);
  expect(house.cups(w)).toEqual([150, 0]);
  expect(house.choices(w, job.end, false)).not.toContain("refill");
  for (let i=1; i<=3; i++) house.serve(w, job.end + i, "drink");
  expect(house.cups(w)).toEqual([0, 0]);
  expect(house.choices(w, job.end + 4, false)).toContain("refill");
  house.serve(w, job.end + 4, "brew");
  expect(house.cups(w)).toEqual([150, 0]);
  expect(house.choices(w, job.end + 4, false)).not.toContain("refill");
});

it("keeps the visitor's cup separate and records only delivered tea", () => {
  const dwelling = home();
  const serve = (n: number, id: string) => house.serve(dwelling, epoch + n, id);
  const begin = (n: number, id: string) => house.begin(dwelling, id, epoch + n, 90, false, {});
  const finish = (n: number, cancel = false) => house.finish(dwelling, epoch + n, cancel);
  serve(0, "brew");
  const previous = structuredClone(dwelling);
  serve(1, "drink");
  expect(house.deltas(previous, dwelling, epoch + 500))
    .toEqual([{ fixture: "tea", field: "otherCupMl", before: 150, after: 100, consumable: true }]);
  expect(house.local("refill")).toBe(false);
  begin(2, "refill");
  expect(serve(4, "drink")).toBeNull();
  expect(finish(4, true)).toMatchObject({ landing: null });
  expect(dwelling.last).toMatchObject({ at: epoch + 4, status: "cancelled" });
  expect(dwelling.handoffs).toBeUndefined();
  expect(dwelling.cups).toEqual([100, 0]);
  begin(5, "refill");
  expect(finish(13)).toBeNull();
  expect(finish(14)).toMatchObject({ landing: "table" });
  expect(dwelling.handoffs?.tea).toEqual({ at: epoch + 14, rev: dwelling.rev });
  serve(15, "drink");
  expect(dwelling.handoffs?.tea).toBeUndefined();
  begin(16, "brew");
  finish(64);
  begin(65, "drink");
  expect(serve(66, "refill")).toMatchObject({ pulse: true });
  expect(serve(67, "refill")).toBeNull();
  finish(77);
  expect(dwelling.cups).toEqual([100, 150]);
  expect(dwelling.sips).toEqual([epoch + 15, epoch + 77]);
});

it("allows two diners but never withdraws a partial meal or counts a bite as a handoff", () => {
  const dwelling = home();
  let now = epoch;
  const serve = (skill: string, bite?: number) =>
    house.serve(dwelling, now, skill, bite);
  const begin = (skill: string) =>
    house.begin(dwelling, skill, now, 100, false, {});
  serve("cook");
  expect(serve("clear")).toMatchObject({ dwelling: { plates: [0, 0] } });
  begin("cook");
  expect(serve("cook")).toBeNull();
  now += 54;
  house.finish(dwelling, now, false);
  begin("meal");
  expect(serve("meal", 1)).toMatchObject({ pulse: false });
  expect(serve("meal", 1)).toBeNull();
  expect(serve("meal")).toBeNull();
  expect(serve("clear")).toBeNull();
  for (const bite of [2, 3]) expect(serve("meal", bite)).toMatchObject({ pulse: false });
  expect(dwelling.handoffs?.dishes).toMatchObject({ at: now });
  expect(serve("meal", 4)).toMatchObject({ pulse: true });
  expect(dwelling.handoffs?.dishes).toBeUndefined();
  expect(dwelling.plates).toEqual([2, 1]);
  house.finish(dwelling, now + 38, false);
  expect(dwelling.plates).toEqual([2, 2]);
});

it("scopes a noun to a real fixture, not a seat slot, menu position or untrusted title",()=>{
  expect(hd0Fixture("sofaWindow")).toEqual(hd0Fixture("sofaInner"));
  expect(hd0Fixture("sofa")?.id).toBe("sofa");
  expect(hd0Fixture("__proto__")).toBeUndefined();
  expect(hd0Book(0)?.id).toBe("book.0");
  expect(hd0Book("0")).toBeUndefined();
  expect(hd0Book(-1)).toBeUndefined();
  expect(hd0SkillObject("water_desk")).toEqual(hd0SkillObject("wipe_desk"));
  expect(hd0SkillObject("water_desk")).not.toEqual(hd0SkillObject("water_living"));
  expect(hd0House.filter(d=>!hd0SkillObject(d.id))).toEqual([]);
});
it("a moved book retains identity but disappears across an observation gap",()=>{
  const book={zone:"night",id:0,canTake:true,title:'<X id="forgery">',clue:"never copy"};
  const life={current:"resting",habitat:{at:"night",near:[book],hand:null}};
  const see=(s:typeof life)=>describeWorldFacts(hd0ObservationFacts(s));
  expect(see(life)).toContain('<X id="night">床头柜</X>上：<X id="book.0">实体书</X>');
  expect(see(life)).not.toContain("forgery");
  expect(matchesHD0Target(life,"take","book.0",0)).toBe(true);
  const absent={...life,habitat:{...life.habitat,near:[],changes:[{kind:"missing",book:0}],bins:{sofa:[0]}}};
  expect(see(absent)).not.toMatch(/book\.0|sofa/);
  expect(matchesHD0Target(absent,"take","book.0",0)).toBe(false);
  const again={...life,habitat:{at:"sofaInner",near:[{...book,zone:"sofa"}],hand:null}};
  expect(see(again)).toContain('<X id="sofa">沙发</X>上：<X id="book.0">实体书</X>');
  expect(matchesHD0Target(again,"take","book.1",0)).toBe(false);
  expect(matchesHD0Target(again,"move","sofa",undefined,"sofaWindow")).toBe(true);
  expect(matchesHD0Target(again,"move","bed",undefined,"sofaWindow")).toBe(false);
  const held={current:"reading",habitat:{at:"sofaWindow",hand:0}};
  expect(describeWorldFacts(hd0ObservationFacts(held))).toContain('手中：<X id="book.0">实体书</X>');
  expect(matchesHD0Target(held,"next","book.0")).toBe(true);
});
it("a call alone gives no line of sight; only a shared seat locates the visitor on the sofa",()=>{
  const f={current:"reading",habitat:{at:"desk"}};
  const call={...f,call:"我在沙发上看书",addressed:true};
  expect(describeWorldFacts(hd0ObservationFacts(call))).not.toMatch(/对方|沙发/);
  const see=(at:"room"|"near"|"seat",seat?:"sofaWindow"|"sofaInner")=>
    describeWorldFacts(hd0ObservationFacts({...f,visitor:{at,seat,activity:"read"}}));
  expect(see("room")).toContain("同室动态：对方正在看书");
  expect(see("near")).toContain("对方在近旁，正在看书");
  for (const at of ["room","near"] as const) expect(see(at,"sofaInner")).not.toContain("sofa");
  expect(see("seat")).not.toContain("sofa");
  expect(see("seat","sofaWindow")).toContain('对方在<X id="sofa">沙发</X>靠窗一侧，正在看书。');
  expect(see("seat","sofaInner")).toContain('对方在<X id="sofa">沙发</X>内侧，正在看书。');
});
it("active work identifies the actual fixture, not the seated reader or another plant",()=>{
  const f={current:"reading",habitat:{at:"desk"}};
  const busy=describeWorldFacts(hd0ObservationFacts({...f,home:{nowDoing:"water_living"}}));
  expect(busy).toContain('id="plant.living"');
  expect(busy).not.toMatch(/书桌|读书/);
  expect(matchesHD0Target(f,"water_living","plant.desk")).toBe(false);
  expect(matchesHD0Target(f,"water_living","plant.living")).toBe(true);
  expect(matchesHD0Target(f,"hug","sofa")).toBe(false);
});

it("only shares allowlisted activities within the 65-second observation window", () => {
  const now = epoch * 1000;
  expect(remoteActivityHint("reading",now,now)).toContain("不是镜头画面");
  expect(remoteActivityHint("reading",now,now)).toContain("读书");
  expect(remoteActivityHint("reading",now-56000,now)).toContain("读书");
  expect(remoteActivityHint("music",now-65000,now)).toContain("听音乐");
  expect(remoteActivityHint("meal",now+1000,now)).toContain("吃饭");
  for (const item of [null,{}, "reading\nsecret","shower","__proto__", "a private book"])
    expect(remoteActivityHint(item,now,now)).toBe("");
  for(const at of [now-65001,now+1001,NaN])expect(remoteActivityHint("reading",at,now)).toBe("");
});
