import { describe, it, expect } from "vitest";
import { createDialogueMotion } from "../src/expression/dialogue.js";

describe("dialogue pose clock", () => {
  it("looks before a reply and makes room for another turn without reviving late audio", () => {
    const p = createDialogueMotion();
    expect(p.at(0).phase).toBe("read");
    expect(p.push({ type: "listen", id: 1 }, 80)).toBe(true);
    expect(p.at(315).focus).toBeGreaterThan(p.at(315).attend);
    p.push({ type: "reply", id: 1, ms: 2100, cue: "joy.clear", voice: true }, 1200);
    expect(p.at(1510).mouth).toBe(0);
    p.push({ type: "sound", id: 1, ms: 355, mouth: 0.7 }, 1555);
    expect(p.at(1555).mouth).toBe(0.7);
    expect(p.at(1770).mouth).toBe(0);
    const prev = p.at(1800);
    p.push({ type: "listen", id: 2 }, 1800);
    expect(p.at(1800).smile).toBeCloseTo(prev.smile);
    expect(p.push({ type: "sound", id: 1, ms: 736, mouth: 1 }, 1936)).toBe(false);
    expect(p.push({ type: "end", id: 1 }, 1996)).toBe(false);
    expect(p.at(2000)).toMatchObject({ phase: "listen", mouth: 0 });
    p.push({ type: "stop", id: 2 }, 2050);
    expect(p.at(4970)).toMatchObject({ phase: "read", attend: 0, mouth: 0 });
  });
  it("never opens the jaw on text or applies a second reply to a completed turn", () => {
    const p = createDialogueMotion();
    p.push({ type: "listen", id: 1 }, 0);
    p.push({ type: "reply", id: 1, ms: 6500, cue: "care.soft", beats: [3000] }, 1500);
    expect(p.at(4500)).toMatchObject({ mouth: 0, phase: "answer" });
    expect(p.at(4500).nod).toBeGreaterThan(0.45);
    expect(p.at(10000)).toMatchObject({ phase: "read", mouth: 0 });
    expect(p.push({ type: "reply", id: 1, ms: 660, voice: true }, 10100)).toBe(false);
  });
  it("allows a gaze interruption without teleporting or double-booking the hand", () => {
    const p = createDialogueMotion();
    p.push({ type: "activity", id: 1, action: "headphones" }, 0);
    const f = p.at(1800);
    expect(f.hand).toBeGreaterThan(0.1);
    p.push({ type: "listen", id: 2 }, 1800);
    expect(p.at(1800).hand).toBeCloseTo(f.hand);
    expect(p.push({ type: "activity", id: 3, action: "page" }, 1900)).toBe(false);
    expect(p.at(3220).hand).toBe(0);
    expect(p.push({ type: "activity", id: 3, action: "page" }, 3220)).toBe(true);
    const before = p.at(5080);
    p.push({ type: "listen", id: 4 }, 5080);
    expect(p.at(5180).leaf).toBeGreaterThan(before.leaf);
    expect(p.at(6180).phase).toBe("listen");
  });
  it("expires a missing reply and bounds untrusted time and face inputs", () => {
    const p = createDialogueMotion();
    p.push({ type: "listen", id: 1 }, 0);
    expect(p.at(49000)).toMatchObject({ phase: "read", focus: 0 });
    p.push({ type: "listen", id: 2 }, 50000);
    expect(p.push({ type: "reply", id: 2, ms: NaN }, 50100)).toBe(false);
    p.push({ type: "reply", id: 2, ms: 653, voice: true }, 50200);
    p.push({ type: "sound", id: 2, ms: 310, mouth: Infinity, face: [NaN, 3, -2, 3] }, 50510);
    expect(p.at(50510)).toMatchObject({ mouth: 0, smile: 1, gaze: -1, lids: 1 });
    expect(p.push({ type: "sound", id: 2, ms: 224, mouth: 0.73 }, 50562)).toBe(false);
  });
});
