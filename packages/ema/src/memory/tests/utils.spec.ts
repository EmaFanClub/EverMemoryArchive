import { describe, expect, test } from "vitest";

import { buildPromptFromBufferMessage, isAllowedIndex1 } from "../utils";

describe("memory utils", () => {
  test("人物画像 allows self as index1", () => {
    expect(isAllowedIndex1("人物画像", "self")).toBe(true);
  });

  test("formats keep_silence actor messages as hidden self actions", () => {
    const prompt = buildPromptFromBufferMessage(
      {
        kind: "actor",
        msgId: 42,
        keep_silence: true,
        think:
          "群里这轮没有明确问我，继续接话会刷屏；如果后面有人点名或提出具体问题，再参与。",
        contents: [],
        time: new Date(2026, 4, 18, 18, 30, 0).getTime(),
      } as any,
      null,
    );

    expect(prompt).toBe(
      '- [2026-05-18 18:30:00][speaker="self" msg_id="42" action="keep_silence" think="群里这轮没有明确问我，继续接话会刷屏；如果后面有人点名或提出具体问题，再参与。"]',
    );
  });
});

describe("short-term memory date validation", () => {
  test("validates canonical dates by kind including real calendar days", async () => {
    const { isValidShortTermMemoryDate } = await import("../utils");
    expect(isValidShortTermMemoryDate("activity", "2026-07-24")).toBe(true);
    expect(isValidShortTermMemoryDate("day", "2024-02-29")).toBe(true);
    expect(isValidShortTermMemoryDate("day", "2026-02-29")).toBe(false);
    expect(isValidShortTermMemoryDate("activity", "remediation:key")).toBe(
      false,
    );
    expect(isValidShortTermMemoryDate("month", "2026-07")).toBe(true);
    expect(isValidShortTermMemoryDate("month", "2026-13")).toBe(false);
    expect(isValidShortTermMemoryDate("year", "2026")).toBe(true);
    expect(isValidShortTermMemoryDate("year", "2026-07")).toBe(false);
  });
});
