import { afterEach, describe, expect, it, vi } from "vitest";
import { petEngine, PetUnavailable } from "../workbenches/ema/ui/src/pet-engine.js";

const core = "/api/plugins/@penguinharness/pet-live2d-cubism/vendor/live2dcubismcore.js";
describe("Studio local Pet runtime adapter", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
  it("looks on this Penguin host, not the remote EMA machine, and stops if no driver is present", async () => {
    const request = vi.fn(async () => new Response(null, { status: 404 }));
    vi.stubGlobal("fetch", request);
    await expect(petEngine()).rejects.toThrow(PetUnavailable);
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith(
      core,
      expect.objectContaining({
        credentials: "same-origin",
        mode: "same-origin",
        redirect: "error",
        referrerPolicy: "no-referrer",
      }),
    );
  });
  it("does not trust a successful status for unknown JavaScript", async () => {
    const request = vi.fn(async () => new Response("another build"));
    vi.stubGlobal("fetch", request);
    await expect(petEngine()).rejects.toThrow("版本不匹配");
    expect(request).toHaveBeenCalledTimes(1);
  });
  it("refuses oversized core files before reading them", async () => {
    const response = new Response("unexpected", { headers: { "Content-Length": "1048576" } });
    vi.stubGlobal("fetch", async () => response);
    await expect(petEngine()).rejects.toThrow(PetUnavailable);
    expect(response.bodyUsed).toBe(false);
  });
  it("can retry after a transient failure without losing the model picker", async () => {
    const request = vi
      .fn()
      .mockRejectedValueOnce(new Error("disconnected"))
      .mockResolvedValueOnce(new Response("not a runtime"));
    vi.stubGlobal("fetch", request);
    await expect(petEngine()).rejects.toThrow("不可用");
    await expect(petEngine()).rejects.toThrow("版本不匹配");
    expect(request).toHaveBeenCalledTimes(2);
  });
});
