import { expect, it, vi } from "vitest";
import { driveLife, lifeDeadline, lifeInterval, pageDeadline, nextPulse, resumeLife, type LifePort } from "../src/life-cycle.js";

const due = { now: 100, next: 100, errors: 0 };
function owner() {
  return {
    frame: vi.fn<LifePort["frame"]>(() => due),
    idle: vi.fn<LifePort["idle"]>(),
    begin: vi.fn<LifePort["begin"]>(() => null),
    choose: vi.fn<LifePort["choose"]>(() => ({ now: 102, action: "read", untilEnd: true })),
    apply: vi.fn<LifePort["apply"]>(() => ({ now: 104.9, reading: 90 })),
    finish: vi.fn<LifePort["finish"]>(),
    wait: vi.fn<LifePort["wait"]>(() => false),
  };
}

it("preserves future alarms and quarantines interrupted turns instead of replaying them", () => {
  expect(resumeLife(100.9)).toBe(105);
  expect(resumeLife(100.9, { next: 90, pending: false })).toBe(102);
  expect(resumeLife(100.9, { next: 90, pending: true })).toBe(400);
  expect(resumeLife(100.9, { next: 800, pending: true })).toBe(800);
  expect(() => resumeLife(100, { next: -1, pending: false })).toThrow();
  expect(nextPulse(due, 55)).toBe(.001);
  expect(nextPulse({ ...due, prevent: true }, 55)).toBe(55);
  expect(nextPulse({ ...due, prevent: true, occupiedUntil: 125 }, 55)).toBe(25);
});

it("shortens only for an audited lease and never truncates reading", () => {
  expect(pageDeadline(101.4, 230, 100)).toBe(160);
  expect(pageDeadline(200, 230, 100)).toBe(201);
  expect(lifeInterval({ action: "next", untilEnd: true })).toBe(60);
  expect(() => lifeInterval({ action: "rest", untilEnd: true })).toThrow();
  const lease = { now: 100, duration: 90 };
  expect(lifeDeadline(300, { ...lease, audit: { duration: 90, delay: 95 } })).toBe(195);
  for (const audit of [{ duration: 91, delay: 95 }, { duration: 90, delay: 89 }])
    expect(lifeDeadline(300, { ...lease, audit })).toBe(400);
});

it("offers exactly one due turn, waits, then stops; a busy reentrant invitation cannot choose", async () => {
  const p = owner();
  p.frame.mockReturnValue({ ...due, errors: 2 });
  p.choose.mockImplementationOnce(async () => {
    await driveLife(p, "invited");
    return { now: 102, action: "read", untilEnd: true };
  });
  await driveLife(p);
  expect(p.frame).toHaveBeenCalledTimes(1);
  expect(p.choose).toHaveBeenCalledTimes(1);
  expect(p.apply).toHaveBeenCalledExactlyOnceWith(60);
  expect(p.finish).toHaveBeenCalledExactlyOnceWith({ next: 194, errors: 0, stage: "ok", fault: null });
  expect(p.wait).toHaveBeenCalledTimes(1);
});

it("serializes even two simultaneous free frames and refuses a leased invitation", async () => {
  const p = owner();
  await Promise.all([driveLife(p, "tick"), driveLife(p, "invited")]);
  p.frame.mockReturnValue({ ...due, occupiedUntil: 120 });
  await driveLife(p, "invited");
  expect(p.idle).toHaveBeenCalledTimes(1);
  expect(p.apply).toHaveBeenCalledTimes(1);
});

it("skips early ticks, permits an invitation, and leaves a stopped turn pending", async () => {
  const p = owner();
  p.frame.mockReturnValue({ ...due, next: 500 });
  await driveLife(p, "tick");
  expect(p.begin).not.toHaveBeenCalled();
  p.choose.mockReturnValueOnce(null);
  await driveLife(p, "invited");
  expect(p.begin).toHaveBeenCalledTimes(1);
  expect(p.apply).not.toHaveBeenCalled();
  expect(p.finish).not.toHaveBeenCalled();
  expect(p.wait).not.toHaveBeenCalled();
});

it("a declined reservation waits for renewal without charging another failure", async () => {
  const p = owner();
  p.begin.mockReturnValue({ now: 100, error: "budget_limit", renew: 999.8 });
  await driveLife(p, "tick");
  expect(p.choose).not.toHaveBeenCalled();
  expect(p.finish).toHaveBeenCalledExactlyOnceWith({ next: 1001, errors: 0, stage: "budget", fault: "budget_limit" });
});

it("backs off from failure time, caps by fault, and never retries a failed effect", async () => {
  const p = owner();
  p.choose.mockReturnValueOnce({ now: 102, action: "rest", seconds: 59 });
  await driveLife(p, "tick");
  expect(p.apply).not.toHaveBeenCalled();
  expect(p.finish).toHaveBeenLastCalledWith({ next: 402, errors: 1, stage: "deferred", fault: "action" });
  p.frame.mockReturnValue({ ...due, errors: 8 });
  p.choose.mockReturnValueOnce({ now: 105, error: "auth" });
  await driveLife(p, "tick");
  expect(p.finish).toHaveBeenLastCalledWith({ next: 21705, errors: 9, stage: "deferred", fault: "auth" });
  p.apply.mockReturnValueOnce({ now: 110, error: "usage", blocked: true });
  await driveLife(p, "tick");
  expect(p.apply).toHaveBeenCalledTimes(1);
  expect(p.finish).toHaveBeenLastCalledWith({ next: 21710, errors: 9, stage: "blocked", fault: "usage" });
});
