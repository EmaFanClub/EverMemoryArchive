import { describe, expect, it, vi } from "vitest";
import { createVrcDesktop, type DesktopHost } from "../src/services/vrc-desktop.js";
const uri = "http://127.0.0.1:17200/api/plugins/@penguinharness/use-ema/desktop/vrc";
function req(verb: string, ticket = "", url = uri, origin = new URL(url).origin) {
  return new Request(url, {
    method: "POST",
    headers: { origin, "sec-fetch-site": "same-origin", "x-ema-vrc": verb, "x-ema-ticket": ticket },
  });
}
function fake() {
  const host: DesktopHost = {
    probe: vi.fn(async () => ({ stage: "primary" as const, launcher: "test-launcher" })),
    open: vi.fn(async () => {}),
  };
  return host;
}
describe("VRC local desktop action", () => {
  it("cannot launch via GET, a forwarded call, foreign page, arguments or replay", async () => {
    const host = fake();
    const door = createVrcDesktop(host);
    const forwarded = req("prepare");
    forwarded.headers.set("x-forwarded-host", "remote");
    for (const r of [
      new Request(uri),
      req("open", "", uri, "https://outside.example"),
      req("prepare", "", "https://outside.example/"),
      req("open", "", uri + "?path=bad"),
      forwarded,
    ]) {
      expect((await door(r)).status).toBe(403);
    }
    expect((await door(req("open"))).status).toBe(409);
    expect(host.probe).not.toHaveBeenCalled();
    expect(host.open).not.toHaveBeenCalled();
  });
  it("issues a bounded single-use grant and does not leak launcher paths", async () => {
    let t = 1;
    const host = fake(),
      door = createVrcDesktop(host, () => t);
    const first = await (await door(req("prepare"))).json();
    expect(first.stage).toBe("primary");
    expect(first.launcher).toBeUndefined();
    expect(first.ticket).toBeTruthy();
    t += 61000;
    expect((await door(req("open", first.ticket))).status).toBe(409);
    const next = await (await door(req("prepare"))).json();
    host.probe = async () => ({ stage: "ready", launcher: "another" });
    expect((await door(req("open", next.ticket))).status).toBe(409);
    expect((await door(req("open", next.ticket))).status).toBe(409);
    expect(host.open).not.toHaveBeenCalled();
  });
  it("does not relaunch an existing client or guess at credentials", async () => {
    for (const stage of [
      "running",
      "missing",
      "unknown",
      "starting",
      "unsupported",
      "conflict",
    ] as const) {
      const host = fake();
      host.probe = async () => ({ stage });
      const response = await (await createVrcDesktop(host)(req("prepare"))).json();
      expect(response).toEqual({ stage });
      expect(host.open).not.toHaveBeenCalled();
    }
  });
  it("serializes clicks, rechecks the client and distinguishes spawn from running", async () => {
    vi.useFakeTimers();
    try {
      const host = fake(),
        door = createVrcDesktop(host);
      const { ticket } = await (await door(req("prepare"))).json();
      const both = await Promise.all([door(req("open", ticket)), door(req("open", ticket))]);
      for (const reply of both) expect((await reply.json()).stage).toBe("starting");
      expect(host.open).toHaveBeenCalledExactlyOnceWith("test-launcher");
      host.probe = async () => ({ stage: "running" });
      await vi.advanceTimersByTimeAsync(2400);
      expect((await (await door(req("status"))).json()).stage).toBe("running");
      expect((await door(req("open", ticket))).status).toBe(409);
      expect(host.open).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
  it("handles launcher failure without retry or exception text", async () => {
    const host = fake();
    host.open = vi.fn(async () => {
      throw Error("private");
    });
    const door = createVrcDesktop(host);
    const { ticket } = await (await door(req("prepare"))).json();
    expect(await (await door(req("open", ticket))).json()).toEqual({ stage: "failed" });
    expect((await door(req("open", ticket))).status).toBe(409);
    expect(host.open).toHaveBeenCalledTimes(1);
  });
});
