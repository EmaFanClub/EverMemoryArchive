import { describe, expect, it, vi } from "vitest";
vi.mock("../workbenches/ema/ui/src/state.js", () => ({ state: {} }));
import { lastLine } from "../workbenches/ema/ui/src/theatre.js";

describe("Live2D dialogue overlay", () => {
  const line = { role: "companion", speaker: "a", text: "Good evening.", id: "1", os: "private" };
  it("uses only the newest dialogue text and voice id from this speaker", () => {
    const messages = [
      line,
      { ...line, id: "2", text: "Hello." },
      { ...line, speaker: "b" },
      { role: "user", text: "Good morning!" },
    ];
    expect(lastLine(messages, "a")).toEqual({ id: "2", text: "Hello." });
  });
  it("does not render a placeholder line or turn a user message into dialogue", () => {
    expect(lastLine([], "a")).toBeUndefined();
    expect(
      lastLine(
        [
          { ...line, text: "  " },
          { ...line, role: "user" },
          { ...line, speaker: "b" },
        ],
        "a",
      ),
    ).toBeUndefined();
  });
  it("keeps text available even when there is no playable message id", () => {
    expect(lastLine([{ ...line, id: undefined }], "a")).toEqual({ id: undefined, text: line.text });
  });
});
