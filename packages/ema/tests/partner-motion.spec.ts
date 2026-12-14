import { describe, expect, it } from "vitest";
import { createPartnerMotion } from "../src/expression/index.js";
const held = { near: 0.7, bearing: -0.8, left: 0.8, right: 0.8 };
const empty = { near: 0, bearing: 0, left: 0, right: 0 };

describe("interruptible upper-body motion", () => {
  it("looks first, needs two sustained hands and stops as soon as one leaves", () => {
    const f = createPartnerMotion();
    f(0, empty);
    expect(f(80, { ...held, left: 0, right: 0 }).lookX).toBeLessThan(0);
    for (let i = 100; i < 1000; i += 20) expect(f(i, { ...held, left: 0 }).reach).toBe(0);
    expect(f(1000, held).phase).toBe("notice");
    expect(f(1199, held).reach).toBe(0);
    expect(f(1200, held).phase).toBe("offer");
    const a = f(1500, held);
    expect(a.reach).toBeGreaterThan(0.6);
    const stop = f(1533, { ...held, right: 0 });
    expect(stop.phase).toBe("release");
    expect(stop.reach).toBeLessThan(a.reach);
    expect(f(1800, held).reach).toBeLessThan(0.05);
    expect(f(2200, empty).reach).toBe(0);
  });
  it("never loops a sustained signal, even with threshold jitter", () => {
    const f = createPartnerMotion();
    let starts = 0,
      active = false;
    for (let i = 0; i < 8000; i += 20) {
      const v = f(i, { ...held, left: i > 420 && i % 100 === 0 ? 0.3 : 0.8 });
      if (v.phase === "offer" && !active) starts++;
      active = v.phase === "offer";
    }
    expect(starts).toBe(1);
    expect(active).toBe(false);
    f(8000, empty);
    f(8200, held);
    expect(f(8420, held).phase).toBe("offer");
  });
  it("ignores fleeting contact and hands without a focus", () => {
    const f = createPartnerMotion();
    for (let i = 0; i < 5000; i += 20) {
      const x = i % 200 < 80 ? held : { ...held, near: 0 };
      expect(f(i, x).reach).toBe(0);
    }
  });
  it("resets safely on a stalled or invalid clock and bounds untrusted floats", () => {
    const f = createPartnerMotion();
    f(0, held);
    f(250, held);
    for (const t of [2000, 1800, NaN]) {
      expect(f(t, held)).toEqual({ phase: "idle", reach: 0, lookX: 0, lookY: 0 });
    }
    expect(f(0, { ...held, near: NaN, bearing: Infinity }).phase).toBe("idle");
    expect(f(200, { ...held, bearing: 1000 }).lookX).toBeLessThanOrEqual(0.73);
  });
});
