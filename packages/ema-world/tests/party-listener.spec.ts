import { describe, it, expect } from "vitest";
import { createPartyListener } from "../src/worlds/party.js";
const t = 1760000000000;
const note = { room: "a", key: "123", at: t, now: t, author: "member" as const };
const msg = { room: "a", reply: "123", at: t + 200, now: t + 210 };
describe("Party's evidence-only listener", () => {
  it("uses the cited speaker, never the most recent talker or another room", () => {
    const x = createPartyListener();
    x.observe(note);
    x.observe({ ...note, key: "124", author: "companion" });
    x.observe({ ...note, room: "b", author: "companion" });
    expect(x.decide(msg)).toEqual({ action: "context", reason: "addressed_elsewhere" });
    expect(x.decide({ ...msg, reply: "124" })).toEqual({
      action: "consider",
      audience: "companion",
    });
    expect(x.decide({ ...msg, room: "b" })).toEqual({ action: "consider", audience: "companion" });
    expect(x.decide({ ...msg, room: "c" })).toEqual({ action: "consider", audience: "unresolved" });
  });
  it("does not make uncertainty or a lack of mentions into a veto", () => {
    const x = createPartyListener();
    x.observe(note);
    expect(x.decide({ ...msg, reply: undefined })).toEqual({
      action: "consider",
      audience: "unspecified",
    });
    for (const reply of [null, "", "i-dont-know"]) {
      expect(x.decide({ ...msg, reply })).toEqual({ action: "consider", audience: "unresolved" });
    }
    expect(x.decide({ ...msg, at: t - 1 })).toEqual({ action: "consider", audience: "unresolved" });
    x.observe({ ...note, author: "companion" });
    expect(x.decide(msg)).toEqual({ action: "consider", audience: "unresolved" });
  });
  it("keeps a 120-second candidate but not an old replay; expiring references never close the floor", () => {
    const x = createPartyListener();
    x.observe({ ...note, author: "companion" });
    expect(x.decide({ ...msg, now: msg.at + 120000 }).action).toBe("consider");
    expect(x.decide({ ...msg, now: msg.at + 120001 })).toEqual({
      action: "context",
      reason: "stale",
    });
    const now = t + 3600000;
    expect(x.decide({ ...msg, at: now, now })).toEqual({
      action: "consider",
      audience: "unresolved",
    });
  });
  it("bounds both dimensions, clears at teardown, and isolates two adapters", () => {
    const x = createPartyListener(),
      y = createPartyListener();
    x.observe(note);
    expect(y.decide(msg).action).toBe("consider");
    for (let i = 0; i < 128; i++) x.observe({ ...note, key: "x" + i });
    expect(x.decide(msg).action).toBe("consider");
    expect(x.decide({ ...msg, reply: "x127" }).action).toBe("context");
    for (let i = 0; i < 64; i++) x.observe({ ...note, room: "r" + i });
    expect(x.decide({ ...msg, reply: "x127" }).action).toBe("consider");
    expect(x.decide({ ...msg, room: "r63" }).action).toBe("context");
    x.dispose();
    expect(x.decide({ ...msg, room: "r63" }).action).toBe("consider");
  });
});
