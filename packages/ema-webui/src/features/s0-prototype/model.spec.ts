import { describe, expect, test } from "vitest";
import { createPrototypeState, parseScenario, parseView, proactivePreview, prototypeReducer } from "./model";

describe("S0 read-only prototype state", () => {
  test("fails closed for unknown URL overrides and reports zero empty candidates", () => {
    expect(parseScenario("made-up")).toBe("default");
    expect(parseView("admin")).toBe("home");
    expect(proactivePreview(createPrototypeState("empty", "home")).candidateCount).toBe(0);
    expect(proactivePreview(createPrototypeState("failed", "home")).candidateCount).toBe(0);
  });

  test("defaults every proactive category to unconsented and produces no interaction", () => {
    const state = createPrototypeState("default", "settings");

    expect(state.categories.every((item) => !item.enabled && item.consent === "unselected")).toBe(true);
    expect(proactivePreview(state)).toEqual({ consentCount: 0, enabledCount: 0, candidateCount: 0, notificationCount: 0 });

    const savedWithoutChoice = prototypeReducer(state, { type: "finish-onboarding" });
    expect(savedWithoutChoice.onboardingComplete).toBe(true);
    expect(proactivePreview(savedWithoutChoice)).toEqual({ consentCount: 0, enabledCount: 0, candidateCount: 0, notificationCount: 0 });
  });

  test("only an explicit category opt-in enables its deterministic preview", () => {
    const state = createPrototypeState("default", "settings");
    const optedIn = prototypeReducer(state, { type: "toggle-category", id: "life" });

    expect(optedIn.categories.find((item) => item.id === "life")).toMatchObject({
      consent: "explicit_opt_in",
      enabled: true,
    });
    expect(proactivePreview(optedIn)).toEqual({ consentCount: 1, enabledCount: 1, candidateCount: 1, notificationCount: 0 });

    const optedOut = prototypeReducer(optedIn, { type: "toggle-category", id: "life" });
    expect(optedOut.categories.find((item) => item.id === "life")).toMatchObject({
      consent: "explicit_opt_out",
      enabled: false,
    });
    expect(proactivePreview(optedOut)).toEqual({ consentCount: 0, enabledCount: 0, candidateCount: 0, notificationCount: 0 });
  });

  test("supports skip, correction, forgetting and closure for an open loop", () => {
    let state = createPrototypeState("default", "home");
    state = prototypeReducer(state, { type: "loop", status: "snoozed" });
    expect(state.loopStatus).toBe("snoozed");
    state = prototypeReducer(state, { type: "loop", status: "corrected", note: "汇报已经结束" });
    expect(state.loopNote).toBe("汇报已经结束");
    state = prototypeReducer(state, { type: "loop", status: "forgotten" });
    expect(state.loopStatus).toBe("forgotten");
    state = prototypeReducer(state, { type: "loop", status: "closed" });
    expect(state.loopStatus).toBe("closed");
  });

  test("pauses or unsubscribes in one action without network authority state", () => {
    const state = prototypeReducer(createPrototypeState("default", "settings"), { type: "toggle-category", id: "life" });
    const snoozed = prototypeReducer(state, { type: "snooze", value: "week" });
    expect(snoozed.allPaused).toBe(true);
    expect(proactivePreview(snoozed).enabledCount).toBe(0);

    const stopped = prototypeReducer(state, { type: "pause-all" });
    expect(stopped.allPaused).toBe(true);
    expect(stopped.categories.every((item) => !item.enabled)).toBe(true);
    expect(proactivePreview(stopped).candidateCount).toBe(0);
  });

  test("chat sends only into deterministic session state", () => {
    const state = createPrototypeState("default", "chat");
    const next = prototypeReducer(state, { type: "send", text: "今天只想聊点轻松的" });
    expect(next.chatMessages.at(-1)).toMatchObject({ role: "user", text: "今天只想聊点轻松的" });
  });
});
