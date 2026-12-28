import { it, expect, vi, afterEach, describe } from "vitest";
import {
  deliveryFrame,
  voiceDelivery,
  isDelivery,
} from "../src/services/delivery.js";
import {
  beginStudioReply,
  connectStage,
  leaveStage,
  stopSpeech,
} from "../studio/sound-stage.js";
import { state } from "../studio/state.js";

const rig = vi.hoisted(() => ({
  pose: vi.fn(),
  mouth: vi.fn(),
  dispose: vi.fn(),
  mounted: vi.fn(),
}));
vi.mock("../studio/state.js", () => ({
  state: { currentId: "a", step: "use", chat: { messages: [] } },
  apiUrl: () => "/persona/voice",
}));
vi.mock("../studio/pet-engine.js", () => ({
  petEngine: async () => ({ kind: "pet" }),
}));
vi.mock("../studio/portrait.js", () => ({
  portraitStore: async () => ({ model: { name: "rig", expressions: [] }, active: [] }),
  portraitKey: () => "test",
}));
vi.mock("../studio/live2d.js", () => ({
  mountLiveStage: () => {
    rig.mounted();
    return rig;
  },
}));

describe("Studio delivery", () => {
  it("only accepts known delivery values, never extracts a cue from speech", () => {
    expect(isDelivery("joy.soft")).toBe(true);
    expect(isDelivery('<Action cue="joy.soft">speech</Action>')).toBe(false);
    for (const bad of [
      "joy",
      "unknown.soft",
      "joy.soft.more",
      "__proto__.soft",
      "JOY.CLEAR",
      "joy.very",
      false,
      null,
      {},
      70,
    ]) {
      expect(isDelivery(bad)).toBe(false);
      expect(voiceDelivery(bad, 1)).toEqual({});
      expect(deliveryFrame(bad, 0.5)).toEqual([0, 0, 0, 0]);
    }
  });
  it("adapts to the configured rate and never opens the mouth", () => {
    expect(voiceDelivery("joy.clear", 1.25)).toEqual({ emotion: "happy", speed: 1.3 });
    expect(voiceDelivery("care.soft", 0.5)).toEqual({ emotion: "calm", speed: 0.5 });
    expect(voiceDelivery("joy.clear", 2).speed).toBe(2);
    expect(deliveryFrame("joy.soft", 0.4)[0]).toBeLessThan(deliveryFrame("joy.clear", 0.4)[0]);
    for (const phase of [Number.NaN, 0, 1, 1.1])
      expect(deliveryFrame("joy.clear", phase)).toEqual([0, 0, 0, 0]);
  });
  it("animates a new silent Studio reply without a fetch and drives replay from the audio clock", async () => {
    const old = {
      role: "companion",
      speaker: "a",
      text: "我记得呀。",
      id: "old",
      delivery: "joy.clear",
    };
    state.chat = { messages: [old] };
    const nodes = new Map();
    const elem = (id: string) => {
      if (!nodes.has(id))
        nodes.set(id, {
          isConnected: true,
          after() {},
          checked: false,
          close() {},
          remove() {},
          setAttribute() {},
          removeAttribute() {},
          replaceChildren() {},
          querySelectorAll() {
            return [];
          },
          insertAdjacentHTML() {
            elem("ema-stage");
          },
        });
      return nodes.get(id);
    };
    const voiceButtons: HTMLElement[] = [];
    const doc = {
      createElement: (type: string) => elem("created-" + type),
      getElementById: (id: string) => (id === "ema-stage" && !nodes.has(id) ? null : elem(id)),
      hidden: false,
      querySelectorAll: () => voiceButtons,
    };
    const source: any = { connect() {}, disconnect() {}, start() {}, stop() {} };
    const ac = {
      state: "running",
      currentTime: 0,
      createBufferSource: () => source,
      decodeAudioData: async () => ({
        getChannelData: () =>
          Float32Array.from({ length: 32000 }, (_, i) => {
            const s = i / 32 - 80;
            return s > 0 && s < 500 ? 0.25 * Math.sin((i * Math.PI) / 80) : 0;
          }),
        sampleRate: 32000,
      }),
      close: async () => {},
    };
    const fetch = vi.fn(
      async () => new Response("fixture", { headers: { "content-type": "audio/mpeg" } }),
    );
    let frame: FrameRequestCallback | undefined;
    vi.stubGlobal("fetch", fetch);
    vi.stubGlobal("document", doc);
    vi.stubGlobal("location", { pathname: "/" });
    vi.stubGlobal(
      "AudioContext",
      class {
        constructor() {
          return ac;
        }
      },
    );
    vi.stubGlobal("requestAnimationFrame", (next: FrameRequestCallback) => {
      frame = next;
      return 5;
    });
    vi.stubGlobal("cancelAnimationFrame", () => {
      frame = undefined;
    });
    try {
      connectStage(elem("use-messages-stream"));
      await vi.waitFor(() => expect(rig.mounted).toHaveBeenCalledOnce());
      beginStudioReply()?.(old);
      expect(frame).toBeUndefined();
      const webui = { world: "webui", channel: "webui:chat" };
      const receive = beginStudioReply();
      const next = { ...old, ...webui, id: "new", delivery: "care.soft" };
      state.chat.messages.push(next);
      receive?.(next);
      expect(frame).toBeTypeOf("function");
      frame?.(performance.now() + 760);
      expect(rig.pose.mock.lastCall?.[0][0]).toBeCloseTo(0.06);
      expect(fetch).not.toHaveBeenCalled();
      stopSpeech();
      expect(frame).toBeUndefined();
      expect(rig.pose).toHaveBeenLastCalledWith([0, 0, 0, 0]);
      elem("ema-auto-speech").checked = true;
      beginStudioReply()?.(next); // Already displayed; not a fresh answer.
      for (const origin of [
        { world: "qqbot", channel: "qqbot:group:test" },
        { world: "hd0", channel: "hd0:room" },
        { world: "studio", channel: "studio:chat" },
        { world: "webui", channel: "web:chatroom:a" },
        { world: "webui" },
        { channel: "webui:chat" },
      ]) {
        const other = { ...old, ...origin, id: "other-" + state.chat.messages.length };
        const deliver = beginStudioReply();
        state.chat.messages.push(other);
        deliver?.(other);
      }
      const mismatch = beginStudioReply();
      state.chat.messages.push({ ...old, id: "mismatch" });
      mismatch?.({ ...old, ...webui, id: "mismatch" });
      const switched = beginStudioReply();
      state.chat.messages.push({ ...old, ...webui, id: "switched", speaker: "b" });
      switched?.({ ...old, ...webui, id: "switched" });
      expect(fetch).not.toHaveBeenCalled();
      const auto = beginStudioReply();
      const voiced = { ...old, ...webui, id: "spoken" };
      state.chat.messages.push(voiced);
      auto?.(voiced);
      await vi.waitFor(() => expect(source.onended).toBeTypeOf("function"));
      expect(fetch).toHaveBeenCalledOnce();
      expect(JSON.parse((fetch.mock.calls[0] as any)[1].body)).toEqual({
        id: "a",
        messageId: "spoken",
      });
      // Audio activity centres at 330 ms, while the fixed centre is 460 ms.
      ac.currentTime = 0.23;
      frame?.(performance.now());
      expect(rig.pose.mock.lastCall?.[0][3]).toBeCloseTo(0.977, 4);
      expect(deliveryFrame("joy.clear", 0.23)[3]).toBeLessThan(0.8);
      ac.currentTime = 0.45;
      frame?.(performance.now());
      expect(rig.pose.mock.lastCall?.[0][3]).toBeCloseTo(0.977, 4);
      expect(rig.mouth.mock.lastCall?.[0]).toBeGreaterThan(0);
      source.onended();
      expect(rig.pose).toHaveBeenLastCalledWith([0, 0, 0, 0]);
      expect(rig.mouth).toHaveBeenLastCalledWith(0);
      // The same verified bubble reuses the decoded buffer and the same clock.
      const stream = { querySelectorAll: () => voiceButtons };
      const button: any = {
        dataset: { playVoice: "spoken" }, isConnected: true, textContent: "native icon",
        setAttribute(name: string, value: string) { this[name] = value; },
      };
      voiceButtons.push(button);
      connectStage(stream as any);
      const click = button.onclick;
      connectStage(stream as any);
      expect(button.onclick).toBe(click);
      expect(button["aria-label"]).toBe("听这句");
      button.onclick();
      await vi.waitFor(() => expect(rig.pose.mock.lastCall?.[0][3]).toBe(0));
      expect(button["aria-label"]).toBe("停止");
      expect(button["aria-pressed"]).toBe("true");
      expect(fetch).toHaveBeenCalledOnce();
      stopSpeech();
      expect(button["aria-pressed"]).toBe("false");
      expect(button.textContent).toBe("native icon");
      expect(rig.pose).toHaveBeenLastCalledWith([0, 0, 0, 0]);
    } finally {
      leaveStage();
      vi.unstubAllGlobals();
    }
  });
});
