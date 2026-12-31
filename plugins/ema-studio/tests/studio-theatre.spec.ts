import { describe, expect, it, vi } from "vitest";
vi.mock("../studio/state.js", () => ({ state: {} }));
import { lastLine } from "../studio/theatre.js";

describe("Live2D dialogue overlay", () => {
  const line = { role: "companion", speaker: "a", text: "Good evening.", id: "1", os: "private" };
  const ignored = [
    { ...line, world: "qqbot", channel: "qqbot:group:test" },
    { ...line, world: "hd0", channel: "hd0:room" },
    { ...line, world: "studio", channel: "studio:chat" },
    { ...line, world: "webui" },
    { ...line, text: "  " },
    { ...line, role: "user" },
    { ...line, speaker: "b" },
  ];
  it("takes the latest Studio line, not the same speaker's later post or Room reply", () => {
    const latest = { ...line, id: "2", text: "Hello.", world: "webui", channel: "webui:chat" };
    expect(lastLine([line, latest, ...ignored], "a")).toEqual({ id: "2", text: "Hello." });
  });
  it("does not render a placeholder line or turn a user message into dialogue", () => {
    expect(lastLine([], "a")).toBeUndefined();
    expect(lastLine(ignored, "a")).toBeUndefined();
  });
  it("keeps text available even when there is no playable message id", () => {
    expect(lastLine([{ ...line, id: undefined }], "a")).toEqual({ id: undefined, text: line.text });
  });
});
