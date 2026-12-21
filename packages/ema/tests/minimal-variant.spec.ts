import { describe, it, expect } from "vitest";
import {
  DEFAULT_MINIMAL_SYSTEM_PROMPT,
  assertAgentIdentity,
  parseWatchDuration,
} from "../src/minimal.js";

describe("Minimal EMA Prototype Variant", () => {
  it("defines default minimal system prompt with no persona and no memory", () => {
    expect(DEFAULT_MINIMAL_SYSTEM_PROMPT).toContain("minimal assistant prototype");
    expect(DEFAULT_MINIMAL_SYSTEM_PROMPT).toContain("Do not adopt a persona or emotional tone");
    expect(DEFAULT_MINIMAL_SYSTEM_PROMPT).toContain(
      "EverMemoryArchive memory storage and retrieval are disabled",
    );
  });

  describe("assertAgentIdentity Guard", () => {
    it("returns agentId when PENGUIN_AGENT_ID is present and trimmed", () => {
      const id = assertAgentIdentity({ PENGUIN_AGENT_ID: " emafanclub_ema_dev " });
      expect(id).toBe("emafanclub_ema_dev");
    });

    it("throws clear error when PENGUIN_AGENT_ID is unset", () => {
      expect(() => assertAgentIdentity({})).toThrow(
        "refusing to dispatch without an agent identity; channel send would run as the server owner",
      );
    });

    it("throws clear error when PENGUIN_AGENT_ID is empty or whitespace", () => {
      expect(() => assertAgentIdentity({ PENGUIN_AGENT_ID: "   " })).toThrow(
        "refusing to dispatch without an agent identity; channel send would run as the server owner",
      );
    });
  });

  it("parses watch duration correctly", () => {
    expect(parseWatchDuration("4h")).toBe(4 * 60 * 60 * 1000);
    expect(parseWatchDuration("30m")).toBe(30 * 60 * 1000);
    expect(parseWatchDuration("45s")).toBe(45 * 1000);
    expect(parseWatchDuration("500ms")).toBe(500);
    expect(parseWatchDuration(60000)).toBe(60000);
    expect(parseWatchDuration("")).toBe(4 * 60 * 60 * 1000); // Default 4h
  });
});
