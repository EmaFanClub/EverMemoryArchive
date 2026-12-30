import { describe, it, expect } from "vitest";
import {
  buildEmaSystemPrompt,
  buildEmaAgentsMd,
  generateEmaAgent,
} from "../src/prompts/ema-agent.js";
import { EMA_AGENT_PRESETS } from "../src/prompts/presets.js";

describe("EMA Agent System Prompt Generation", () => {
  it("distinguishes speech, action and recall in a new companion's system prompt", () => {
    const prompt = buildEmaSystemPrompt();
    expect(prompt).toContain(
      "We build lifelong AI companions that grow, remember, and evolve with you.",
    );
    expect(prompt).toContain("Ema");
    expect(prompt).toMatch(/mcp__ema__post\(\{to, messages\}\).*没给就不发.*只留给自己/);
    expect(prompt).toMatch(/mcp__ema__act\(\{here\}\).*world.*action.*args.*回执/);
    expect(prompt).toMatch(/mcp__ema__recall\(\{from, query\}\).*关键词/);
    expect(prompt).not.toMatch(/\b(?:via|delivery|focus)\b|sceneId|epochId|ema memory|ema schedule|exec_command/);
  });

  it("customizes agent name, role, warmth, and guidelines", () => {
    const prompt = buildEmaSystemPrompt({
      id: "serena",
      name: "Serena",
      title: "Philosophy & Study Companion",
      warmthLevel: "gentle",
      relationshipRole: "mindful_mentor",
      customGuidelines: ["Always quote Stoic philosophers when appropriate."],
    });

    expect(prompt).toContain("Serena");
    expect(prompt).toContain("Philosophy & Study Companion");
    expect(prompt).toContain("A wise, calm, reflective guide offering gentle perspectives");
    expect(prompt).toContain("Always quote Stoic philosophers when appropriate.");
  });

  it("builds AGENTS.md document correctly", () => {
    const agentsMd = buildEmaAgentsMd({
      name: "Lumi",
      title: "Curious Explorer",
    });

    expect(agentsMd).toContain("# Lumi — Curious Explorer");
    expect(agentsMd).toContain("EverMemoryArchive (EMA)");
    expect(agentsMd).toContain("Memory & Relationship Rules");
    expect(agentsMd).not.toContain("mcp__ema__");
  });

  it("generates complete package with metadata", () => {
    const result = generateEmaAgent({
      id: "aria",
      name: "Aria",
    });

    expect(result.metadata.id).toBe("aria");
    expect(result.metadata.name).toBe("Aria");
    expect(result.systemPrompt).toContain("Aria");
    expect(result.agentsMd).toContain("Aria");
  });

  it("all agent presets generate valid prompts", () => {
    for (const preset of EMA_AGENT_PRESETS) {
      const prompt = buildEmaSystemPrompt(preset.config);
      expect(prompt).toContain(preset.config.name!);
      expect(prompt).toContain(preset.config.title!);
    }
  });
});
