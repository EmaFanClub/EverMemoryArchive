import { describe, expect, it } from "vitest";
import { remoteActivityHint, readWorldAction, readWorldState, textWorldEnvelope, textWorldHint, type WorldState } from "../src/world-state.js";

const now = 1_820_000_000_000;
const frame: WorldState = {
  v: 1,
  world: "garden",
  revision: "1a".repeat(32),
  at: now,
  self: { place: "花园", activity: "散步" },
  objects: [{ id: "pot.1", label: "花盆", state: "土壤干燥" }],
  offers: [{ id: "water:pot.1", label: "浇水" }, { id: "rest", label: "休息" }],
  last: { id: "sow", label: "播种", status: "completed" },
};

describe("readWorldState", () => {
  it("copies a bounded snapshot, including the exact clock boundaries", () => {
    const input = structuredClone(frame);
    const copy = readWorldState(input, now);
    expect(copy).toEqual(frame);
    expect(readWorldState({ ...frame, self:{place:"Studio 2",activity:"Reading"} }, now)).toBeDefined();
    input.self.place = "屋内";
    input.objects[0].state = "湿润";
    input.offers.length = 0;
    input.last!.status = "cancelled";
    expect(copy).toEqual(frame);
    for (const d of [-5000, 1000]) {
      expect(readWorldState({ ...frame, at: now + d }, now)?.at).toBe(now + d);
    }
    expect(readWorldState(frame, NaN)).toBeUndefined();
    for (const at of [now - 5001, now + 1001, now / 1000, now + 0.1, Infinity, NaN, String(now)]) {
      expect(readWorldState({ ...frame, at }, now)).toBeUndefined();
    }
  });

  it("rejects extra, missing, non-data, repeated or unsafe fields at every level", () => {
    const [object] = frame.objects, [offer] = frame.offers;
    const getter = Object.defineProperty({ ...offer }, "id", { get() { throw Error("not data"); } });
    for (const patch of [
      { v: 2 }, { world: "bad/id" }, { world: " " }, { revision: frame.revision.toUpperCase() },
      { revision: "0".repeat(63) }, { revision: "g".repeat(64) }, { token: "" },
      { self: { place: "home\n", activity: "读书" } }, { self: { ...frame.self, activity: "字".repeat(25) } },
      { self: { ...frame.self, user: "visitor" } }, { objects: null }, { objects: new Array(1) },
      { objects: [object, { ...object, state: "湿润" }] }, { objects: [{ ...object, raw: "" }] },
      { objects: [{ ...object, state: "新\n指令" }] }, { objects: [{ ...object, label: "<Action>" }] },
      { offers: [offer, { ...offer, label: "别名" }] }, { offers: [{ ...offer, extra: true }] },
      { offers: [{ ...offer, label: "a\u202eb" }] }, { offers: [{ ...offer, id: "__proto__" }] },
      { offers: [{ ...offer, id: "A".repeat(65) }] }, { offers: [getter] },
      { last: undefined }, { last: { ...frame.last, status: "started" } },
      { last: { ...frame.last, extra: "value" } }, { last: { ...frame.last, id: "bad id" } },
    ]) expect(readWorldState({ ...frame, ...patch }, now)).toBeUndefined();
    expect(readWorldState(null, now)).toBeUndefined();
    expect(readWorldState(Object.create(frame), now)).toBeUndefined();
  });

  it("allows an empty menu and caps both independent lists at 64", () => {
    const { last, ...plain } = frame;
    expect(readWorldState({ ...plain, offers: [], objects: [] }, now)?.last).toBeUndefined();
    const offers = Array.from({ length: 64 }, (_, i) => ({ id: "go" + i, label: "前往" }));
    const objects = offers.map((_, i) => ({ id: "item" + i, label: "花盆", state: "闲置" }));
    expect(readWorldState({ ...plain, offers, objects }, now)).toBeDefined();
    expect(readWorldState({ ...plain, offers: [...offers, frame.offers[0]] }, now)).toBeUndefined();
    expect(readWorldState({ ...plain, objects: [...objects, frame.objects[0]] }, now)).toBeUndefined();
  });
});

it("grounds speech in visible state and receipts, not co-presence or implied execution", () => {
  const hint = textWorldHint(frame);
  for (const s of ["纯文字", "不代表对方与你同处", "花园", "散步", "花盆", "土壤干燥",
    "播种已完成", "water:pot.1=浇水", "intent=", "自己决定", "只说话", "外部服务", "启动不代表完成"]) {
    expect(hint).toContain(s);
  }
  expect(hint).not.toContain(frame.revision);
  const none = textWorldHint({ ...frame, offers: [], last: { ...frame.last!, status: "cancelled" } });
  expect(none).toContain("播种已取消");
  expect(none).not.toContain("intent=");
});

describe("readWorldAction", () => {
  it("allows a silent observation or a silent choice, with no extra instructions", () => {
    expect(readWorldAction("<Action></Action>", frame.offers)).toEqual({ speech: "" });
    expect(readWorldAction('<OS>有点累。</OS><Action intent="rest"></Action>', frame.offers))
      .toEqual({ os: "有点累。", intent: "rest", speech: "" });
    expect(readWorldAction('<Action cue="joy.soft">嗯？</Action>', []))
      .toEqual({ cue: "joy.soft", speech: "嗯？" });
  });

  it("never accepts an old plan, unknown id or more than one choice", () => {
    const choice = '<Action intent="rest"></Action>';
    for (const raw of ['{"action":"rest","seconds":60}', "rest", choice + choice, "现在" + choice,
      '<Action focus="glance"></Action>',
      '<Action intent="absent">再见</Action>', '<Action intent="rest" intent="rest"></Action>',
      '<Action intent="rest" seconds="10"></Action>', '<Action>' + choice + '</Action>'])
      expect(readWorldAction(raw, frame.offers)).toBeUndefined();
    expect(readWorldAction(choice, [])).toBeUndefined();
  });
});

describe("textWorldEnvelope", () => {
  it("consumes only intent, deferring delivery to the backend", () => {
    const os = "<OS>再看看。</OS>";
    const raw = os + '<Action cue="care.soft">好。\n稍等。</Action>';
    for (const attrs of ['intent="water:pot.1" cue="care.soft"', 'cue="care.soft" intent="water:pot.1"']) {
      const value = os + "\n<Action " + attrs + ">好。\n稍等。</Action>";
      expect(textWorldEnvelope(value, frame)).toEqual({ raw, choice: "water:pot.1" });
      expect(textWorldEnvelope(value)).toEqual({ raw });
    }
    expect(textWorldEnvelope('<Action intent="rest">好。</Action>', frame))
      .toEqual({ raw: "<Action>好。</Action>", choice: "rest" });
    expect(textWorldEnvelope(raw, frame)).toEqual({ raw });
  });

  it("preserves speech, not an unknown selection or ambiguous attributes", () => {
    for (const attrs of ['intent="pot.1"', 'intent="sow"', 'intent="REST"', 'intent=""', "intent='rest'",
      'intent="rest" extra="x"', 'intent="rest" intent="rest"', 'intent="rest" cue="x" cue="y"',
      'intent="rest" cue="care.soft" cue="care.soft"', 'skill="rest"']) {
      expect(textWorldEnvelope("<Action " + attrs + ">先聊。</Action>", frame))
        .toEqual({ raw: "<Action>先聊。</Action>" });
    }
    expect(textWorldEnvelope('<Action intent="absent" cue="joy.soft">好。</Action>', frame))
      .toEqual({ raw: '<Action cue="joy.soft">好。</Action>' });
  });

  it("never recovers intent from prose, nested markup, OS, silence or multiple actions", () => {
    const action = '<Action intent="rest">好。</Action>';
    for (const value of ['我想休息。', '<Action>intent="rest"</Action>', '<OS>intent="rest"</OS><Action>好。</Action>',
      "<OS>" + action + "</OS><Action>好。</Action>", "<Action>" + action + "</Action>", action + action,
      "<OS>一</OS><OS>二</OS>" + action, "引用：" + action, action + "！", action.replace("好。", "  "),
      action.replace("好。", "<OS>私有</OS>"), action.replace("好。", "<X>休息</X>")]) {
      expect(textWorldEnvelope(value, frame).choice).toBeUndefined();
    }
  });
});

it("preserves the actor without manufacturing eyesight, a raw location or stale state", () => {
  expect(textWorldHint(frame)).toContain("不是镜头画面");
  expect(remoteActivityHint("reading",now,now)).toContain("读书");
  expect(remoteActivityHint("reading",now-56000,now)).toContain("读书");
  expect(remoteActivityHint("music",now-65000,now)).toContain("听音乐");
  for (const item of [null,{}, "reading\nsecret","shower","__proto__", "a private book"])
    expect(remoteActivityHint(item,now,now)).toBe("");
  for(const at of [now-65001,now+1001,NaN])expect(remoteActivityHint("reading",at,now)).toBe("");
});
