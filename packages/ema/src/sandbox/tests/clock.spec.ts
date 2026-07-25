import { describe, expect, test, vi } from "vitest";
import { boundedSandboxTick, SandboxDomainClock } from "../clock";
describe("sandbox domain clock", () => {
  test("does not patch Date.now and enforces forward boundary", async () => {
    const dateNow = Date.now;
    const clock = new SandboxDomainClock(100);
    expect(clock.advanceBy(20)).toBe(120);
    expect(Date.now).toBe(dateNow);
    expect(() => clock.set(119)).toThrow("cannot move backwards");
    expect(() => clock.advanceBy(-1)).toThrow("non-negative");
    const projector = vi.fn(async (_now, budget) => ({
      projected: budget,
      remaining: true,
    }));
    await expect(
      boundedSandboxTick(clock, 200, projector, 20),
    ).resolves.toEqual({ from: 120, to: 200, projected: 20, remaining: true });
    expect(projector).toHaveBeenCalledWith(200, 20);
    await expect(
      boundedSandboxTick(
        clock,
        201,
        async () => ({ projected: 21, remaining: false }),
        20,
      ),
    ).rejects.toThrow("exceeded");
    expect(() => clock.set(200)).toThrow("cannot move backwards");
  });
});
