import { describe, expect, test } from "vitest";
import {
  createSandboxState,
  OUTCOME_COPY,
  sandboxReducer,
  visibleQuestionCount,
  type ActivityOutcome,
  type SupportMode,
} from "./model";

const reduce = (actions: Parameters<typeof sandboxReducer>[1][]) =>
  actions.reduce(sandboxReducer, createSandboxState(true));

describe("S1 allowlisted grounded conversation sandbox", () => {
  test("defaults closed and reveals no candidate until explicitly allowlisted", () => {
    const closed = createSandboxState();
    expect(closed.allowlisted).toBe(false);
    expect(closed.messages).toEqual([]);
    expect(closed.selectedCandidateCount).toBe(0);
    expect(closed.providerAttempts).toBe(0);
    const opened = sandboxReducer(closed, {
      type: "set-allowlisted",
      value: true,
    });
    expect(opened.messages.length).toBe(3);
    expect(opened.selectedCandidateCount).toBe(1);
  });

  test.each(Object.keys(OUTCOME_COPY) as ActivityOutcome[])(
    "preserves %s outcome and labels fact versus subjective thought",
    (outcome) => {
      const state = sandboxReducer(createSandboxState(true), {
        type: "set-outcome",
        outcome,
      });
      expect(state.messages[0]).toMatchObject({
        truth: "fact",
        questionCount: 0,
      });
      expect(state.messages[0].text).toBe(OUTCOME_COPY[outcome].fact);
      expect(state.messages[1].truth).toBe(OUTCOME_COPY[outcome].thoughtKind);
      if (outcome !== "completed")
        expect(state.messages[0].text).not.toMatch(
          /^今天下午，我把.*读完了。$/u,
        );
      expect(
        state.messages.reduce((sum, message) => sum + message.questionCount, 0),
      ).toBe(1);
    },
  );

  test.each([
    "listen",
    "comfort",
    "encourage",
    "celebrate",
    "lightness",
  ] as SupportMode[])(
    "supports with %s without adding another question",
    (mode) => {
      const state = reduce([
        { type: "set-support", mode },
        { type: "answer", text: "我想说说今天。" },
      ]);
      expect(visibleQuestionCount(state)).toBe(0);
      expect(state.loop).toMatchObject({
        state: "open",
        topic: "presentation",
      });
    },
  );

  test("suppresses same-topic follow-up after skip and topic change", () => {
    const skipped = reduce([
      { type: "skip" },
      { type: "advance-day" },
      { type: "advance-day" },
    ]);
    expect(skipped.loop.state).toBe("skipped");
    expect(
      skipped.messages.filter((message) => message.id.startsWith("reference-")),
    ).toHaveLength(0);
    expect(skipped.messages.at(-1)?.text).toMatch(/已跳过/u);
    const changed = reduce([{ type: "change-topic" }, { type: "advance-day" }]);
    expect(changed.messages.at(-1)?.role).toBe("system");
  });

  test("references corrected provenance after several days, then expires without stale reference", () => {
    let state = reduce([
      { type: "answer", text: "周五演示。" },
      { type: "correct", text: "演示改到周一" },
      { type: "advance-day" },
      { type: "advance-day" },
    ]);
    const reference = state.messages.at(-1)!;
    expect(reference.text).toContain("演示改到周一");
    expect(reference.text).not.toContain("周五演示");
    expect(reference.reference?.label).toBe("correction provenance");
    state = sandboxReducer(sandboxReducer(state, { type: "advance-day" }), {
      type: "advance-day",
    });
    expect(state.loop.state).toBe("expired");
    expect(state.messages.at(-1)?.text).toMatch(/已过期/u);
  });

  test.each(["no_activity", "unknown", "timeout", "budget"] as const)(
    "degrades %s to no candidate and zero provider",
    (scenario) => {
      const state = sandboxReducer(createSandboxState(true), {
        type: "set-scenario",
        scenario,
      });
      expect(state.messages).toEqual([]);
      expect(state.selectedCandidateCount).toBe(0);
      expect(state.providerAttempts).toBe(0);
    },
  );

  test.each([
    ["invalid_bytes", "unparseable_model_bytes"],
    ["outside_set", "proposal_outside_allowed_set"],
    ["unsafe", "unsafe_natural_language"],
    ["expired_context", "trusted_context_expired"],
  ] as const)(
    "constructs a zero-authority v2 fallback for %s",
    (scenario, reason) => {
      const state = sandboxReducer(createSandboxState(true), {
        type: "set-scenario",
        scenario,
      });
      expect(state.displayDto).toMatchObject({
        schemaVersion: "s1.grounded-conversation-dto.v2",
        construction: "ema_from_trusted_context",
        status: "fallback",
        reason,
        act: "silence",
        questionCount: 0,
        authorityDelta: 0,
        domainWrites: 0,
        toolExecutions: 0,
        outboundAttempts: 0,
      });
      expect(state.messages).toHaveLength(1);
      expect(state.selectedCandidateCount).toBe(1);
    },
  );

  test("freezes the v2 allowed act set with one-question maximum", () => {
    const state = createSandboxState(true);
    expect(state.allowedActSet).toMatchObject({
      schemaVersion: "s1.allowed-conversation-act-set.v2",
      maximumQuestionCount: 1,
      activityOutcome: "completed",
    });
    expect(state.allowedActSet.allowedActs).toEqual(
      expect.arrayContaining(["share", "listen", "refuse", "silence"]),
    );
  });

  test("contains no network or storage mechanism in reducer state transitions", () => {
    const state = reduce([
      { type: "answer", text: "hello" },
      { type: "advance-day" },
    ]);
    expect(state.providerAttempts).toBe(0);
    expect(JSON.stringify(state)).not.toMatch(
      /https?:|localStorage|sessionStorage|fetch/u,
    );
  });
});
