import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  EmaActivityStore,
  PERSONA_STYLE_ANCHOR_END,
  PERSONA_STYLE_ANCHOR_START,
  buildPersonaStyleAnchorBlock,
  createInitialPersonalityTemplate,
  extractPreservedProtocolBlocks,
  fetchHttpsPublicPinned,
  isPublicIpAddress,
  syncCompanionAgentState,
  validatePublicHttpsFeedUrl,
} from "../src/index.js";

const tmpDirs: string[] = [];

function makeTmpDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ema-social-style-"));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("Persona Style Anchor & Protocol Block Identity", () => {
  it("embeds persona.toml style anchor, deduplicates stale duplicates, and preserves custom blocks mentioning anchor text", () => {
    const dir = makeTmpDir();
    const personaTomlPath = path.join(dir, "persona.toml");
    fs.writeFileSync(
      personaTomlPath,
      [
        `[persona]`,
        `id = "sakana-kawaii"`,
        `name = "大肥鱼"`,
        ``,
        `[speech_style]`,
        `tone = "自然、轻柔、克制的现代中文即时聊天口语"`,
        `rhythm = "简单打招呼或日常闲聊用 5～22 字轻快短句即可；颜文字与称呼保持约 15%～25%"`,
        `forbidden_quirks = [".｡oO 与密集省略号/感叹号", "共情+动作+鸡汤承诺的三段式AI咨询师模板腔"]`,
        `pronouns_self = ["我", "鱼鱼（15%～25%）"]`,
        `pronouns_target = ["你", "主人（15%～25%）"]`,
        ``,
        `[invariants]`,
        `no_stage_brackets = "严禁使用（...）舞台括号描写动作"`,
      ].join("\n"),
      "utf8",
    );

    const anchor = buildPersonaStyleAnchorBlock(personaTomlPath);
    expect(anchor).toContain(PERSONA_STYLE_ANCHOR_START);
    expect(anchor).toContain("5～22 字轻快短句");
    expect(anchor).toContain("密集省略号");

    const personality = createInitialPersonalityTemplate({ name: "大肥鱼 (鱼鱼)", protagonistName: "主人" });
    const agentStateDir = path.join(dir, "agents", "sakana_kawaii", "agent_state");
    fs.mkdirSync(agentStateDir, { recursive: true });
    const agentsMdPath = path.join(agentStateDir, "AGENTS.md");

    // Seed an AGENTS.md containing TWO stale style anchors + a custom protocol block that mentions the anchor marker inline!
    fs.writeFileSync(
      agentsMdPath,
      [
        `# stale`,
        PERSONA_STYLE_ANCHOR_START,
        `old anchor 1`,
        PERSONA_STYLE_ANCHOR_END,
        PERSONA_STYLE_ANCHOR_START,
        `old anchor 2`,
        PERSONA_STYLE_ANCHOR_END,
        `<!-- EMA_CUSTOM_CHANNEL_PROTOCOL_START -->`,
        `Custom note referencing ${PERSONA_STYLE_ANCHOR_START} inline.`,
        `<!-- EMA_CUSTOM_CHANNEL_PROTOCOL_END -->`,
      ].join("\n"),
      "utf8",
    );

    // 1. Sync WITH personaTomlPath: replaces duplicates with exactly ONE fresh anchor + preserves custom block
    syncCompanionAgentState({
      personality,
      memoryIndex: [],
      agentId: "sakana_kawaii",
      protagonistName: "主人",
      appDataDir: dir,
      personaTomlPath,
    });
    const firstMd = fs.readFileSync(agentsMdPath, "utf8");
    const blocks1 = extractPreservedProtocolBlocks(firstMd);
    expect(blocks1).toHaveLength(2);
    expect(firstMd.split(PERSONA_STYLE_ANCHOR_START).length - 1).toBe(2); // 1 standalone + 1 inline reference inside custom block
    expect(firstMd).toContain("5～22 字轻快短句");
    expect(firstMd).toContain("<!-- EMA_CUSTOM_CHANNEL_PROTOCOL_START -->");
    expect(firstMd).not.toContain("old anchor 1");
    expect(firstMd).not.toContain("old anchor 2");

    // 2. Sync WITHOUT personaTomlPath (or broken/missing TOML): keeps exact single anchor & custom block
    const brokenToml = path.join(dir, "broken.toml");
    fs.writeFileSync(brokenToml, "[[[broken toml", "utf8");
    syncCompanionAgentState({
      personality,
      memoryIndex: [],
      agentId: "sakana_kawaii",
      protagonistName: "主人",
      appDataDir: dir,
      personaTomlPath: brokenToml,
    });
    const secondMd = fs.readFileSync(agentsMdPath, "utf8");
    const blocks2 = extractPreservedProtocolBlocks(secondMd);
    expect(blocks2).toHaveLength(2);
    expect(secondMd).toContain("5～22 字轻快短句");
    expect(secondMd).toContain("<!-- EMA_CUSTOM_CHANNEL_PROTOCOL_START -->");
  });
});

describe("SSRF Guard, DNS Rebinding, Bounded Fetch & Linear XML Parser", () => {
  it("blocks private/local/non-443/IPv6-mapped-hex/fe80::/10 targets and DNS rebinding", async () => {
    expect(isPublicIpAddress("1.1.1.1")).toBe(true);
    expect(isPublicIpAddress("2606:4700:4700::1111")).toBe(true);
    expect(isPublicIpAddress("127.0.0.1")).toBe(false);
    expect(isPublicIpAddress("0.0.0.0")).toBe(false);
    expect(isPublicIpAddress("10.0.0.1")).toBe(false);
    expect(isPublicIpAddress("169.254.169.254")).toBe(false);
    expect(isPublicIpAddress("::ffff:127.0.0.1")).toBe(false);
    expect(isPublicIpAddress("::ffff:7f00:1")).toBe(false);
    expect(isPublicIpAddress("febf::1")).toBe(false);
    expect(isPublicIpAddress("fd12:3456::1")).toBe(false);

    expect(() => validatePublicHttpsFeedUrl("http://example.com/rss")).toThrow();
    expect(() => validatePublicHttpsFeedUrl("https://user:pass@example.com/rss")).toThrow();
    expect(() => validatePublicHttpsFeedUrl("https://example.com:8443/rss")).toThrow();
    expect(() => validatePublicHttpsFeedUrl("https://127.0.0.1/rss")).toThrow();
    expect(() => validatePublicHttpsFeedUrl("https://[::ffff:7f00:1]/rss")).toThrow();
    expect(() => validatePublicHttpsFeedUrl("https://[febf::1]/rss")).toThrow();
    expect(validatePublicHttpsFeedUrl("https://example.com:443/feed.xml")).toBe(
      "https://example.com/feed.xml",
    );

    // DNS rebinding defense: hostname resolves to loopback/IPv4-mapped IPv6 -> rejected before connect!
    await expect(
      fetchHttpsPublicPinned("https://rebind.example.com/feed.xml", {
        lookupImpl: async () => [{ address: "127.0.0.1", family: 4 }],
      }),
    ).rejects.toThrow("SSRF_NON_PUBLIC_DNS_TARGET");

    await expect(
      fetchHttpsPublicPinned("https://rebind6.example.com/feed.xml", {
        lookupImpl: async () => [{ address: "::ffff:7f00:1", family: 6 }],
      }),
    ).rejects.toThrow("SSRF_NON_PUBLIC_DNS_TARGET");
  });
});

describe("Remembered social items", () => {
  it("enforces hard row cap eviction in seen_social_items", () => {
    const store = new EmaActivityStore(":memory:");
    const baseMs = Date.UTC(2026, 11, 7, 11, 0);
    store.markSocialItemsSeen(["https://a.test/1"], baseMs + 1, 2);
    store.markSocialItemsSeen(["https://a.test/2", "https://a.test/3"], baseMs + 2, 2);
    expect(store.filterUnseenSocialUrls(["https://a.test/1"], baseMs + 3)).toHaveLength(1);
    expect(store.filterUnseenSocialUrls(["https://a.test/3"], baseMs + 3)).toHaveLength(0);
    store.dispose();
  });
});
