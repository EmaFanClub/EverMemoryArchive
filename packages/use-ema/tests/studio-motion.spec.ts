import { expect, it, vi } from "vitest";
import { motionWindow } from "../workbenches/ema/ui/src/motion-window.js";

it("opens only on demand and pairs only the requested window at the loopback origin", () => {
  const origin = "http://127.0.0.1:17367",
    popup = { postMessage: vi.fn(), closed: false };
  const browser = {
    open: vi.fn(() => popup),
    setInterval: vi.fn(() => 1),
    clearInterval: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  };
  const send = vi.fn(),
    port1 = { postMessage: send, close: vi.fn(), onmessage: null as any };
  vi.stubGlobal("window", browser);
  vi.stubGlobal(
    "MessageChannel",
    class {
      port1 = port1;
      port2 = {};
    },
  );
  const relay = motionWindow();
  try {
    expect(relay.listen()).toBeUndefined();
    expect(browser.open).not.toHaveBeenCalled();
    relay.toggle({} as HTMLElement);
    const ready = browser.addEventListener.mock.calls.find((x) => x[0] === "message")![1];
    ready({ source: {}, origin, data: "ema-ready/v1" });
    ready({ source: popup, origin: "https://other.invalid", data: "ema-ready/v1" });
    expect(popup.postMessage).not.toHaveBeenCalled();
    ready({ source: popup, origin, data: "ema-ready/v1" });
    expect(relay.listen()).toBeUndefined();
    port1.onmessage({ data: "ready" });
    const turn = relay.listen()!;
    turn.reply("joy.soft", "private words, more words.");
    expect(send.mock.calls[1][0]).toMatchObject({
      type: "reply",
      id: 1,
      cue: "joy.soft",
      voice: false,
    });
    expect(JSON.stringify(send.mock.calls)).not.toContain("private");
    const next = relay.listen()!;
    const n = send.mock.calls.length;
    turn.cancel();
    turn.end();
    turn.sound(77, 0.3);
    turn.reply(undefined, "old");
    expect(send).toHaveBeenCalledTimes(n);
    next.cancel();
    relay.close();
    expect(relay.ready()).toBe(false);
    expect(port1.close).toHaveBeenCalledOnce();
  } finally {
    relay.close();
    vi.unstubAllGlobals();
  }
});
