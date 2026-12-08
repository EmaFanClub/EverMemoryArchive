import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  MemoryPointerActivator,
  appendColdArchiveRecord,
  tokenizeForMemorySearch,
  type SceneMemoryIndexItem,
} from "../src/index.js";

const tempDirs: string[] = [];
function makeTmpDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ema-pointer-activator-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("Memory Step 2: MemoryPointerActivator", () => {
  it("tokenizes English stems and CJK bigrams cleanly", () => {
    const tokens = tokenizeForMemorySearch("Caroline visited the LGBTQ support groups 昨天去吃了抹茶冰淇淋");
    expect(tokens).toContain("caroline");
    expect(tokens).toContain("visit");
    expect(tokens).toContain("lgbtq");
    expect(tokens).toContain("抹茶");
    expect(tokens).toContain("冰淇");
  });

  it("activates cold-archive turns via LM pointer selection + BM25 neighbors, preserving chronological order and 私域 provenance", async () => {
    const dir = makeTmpDir();
    const archiveDbPath = path.join(dir, "cold-archive.sqlite");

    appendColdArchiveRecord(archiveDbPath, {
      archiveId: "arc_s1",
      sceneId: "session_1",
      title: "Session 1",
      setting: "1:56 pm on 8 May, 2023",
      items: [
        {
          turnId: "D1:1",
          sceneId: "session_1",
          turnIndexInScene: 0,
          inputText: "[1:56 pm on 8 May, 2023] Caroline: Hey Mel! Good to see you!",
          committedOS: "",
          gtActionText: "",
        },
        {
          turnId: "D1:2",
          sceneId: "session_1",
          turnIndexInScene: 1,
          inputText: "[1:56 pm on 8 May, 2023] Melanie: How was your weekend?",
          committedOS: "",
          gtActionText: "",
        },
        {
          turnId: "D1:3",
          sceneId: "session_1",
          turnIndexInScene: 2,
          inputText: "[1:56 pm on 8 May, 2023] Caroline: I went to a LGBTQ support group yesterday and it was so powerful.",
          committedOS: "",
          gtActionText: "",
        },
      ],
    });

    appendColdArchiveRecord(archiveDbPath, {
      archiveId: "arc_s2",
      sceneId: "session_2",
      title: "Private DM",
      setting: "9:10 pm on 12 May, 2023",
      items: [
        {
          turnId: "D2:1",
          sceneId: "session_2",
          turnIndexInScene: 0,
          inputText: "[9:10 pm on 12 May, 2023] Caroline: Just between us, I am terrified about tomorrow's job interview.",
          committedOS: "",
          gtActionText: "",
        },
      ],
    });

    const memoryIndex: SceneMemoryIndexItem[] = [
      {
        sceneId: "session_1",
        order: 1,
        chapter: "locomo",
        title: "Session 1",
        setting: "1:56 pm on 8 May, 2023",
        summary: "Caroline caught up with Melanie about attending a community group.",
        innerOSArc: "warm",
        keyFacts: ["Caroline met Melanie on 8 May 2023"],
        archiveRef: "archive://L0/session_1",
        scope: "qqbot:group:G1",
      },
      {
        sceneId: "session_2",
        order: 2,
        chapter: "locomo",
        title: "Private DM",
        setting: "9:10 pm on 12 May, 2023",
        summary: "Caroline confided about her upcoming interview.",
        innerOSArc: "anxious",
        keyFacts: ["Job interview on 13 May 2023"],
        archiveRef: "archive://L0/session_2",
        scope: "qqbot:c2c:OWNER",
      },
    ];

    const fakeLlm = {
      async complete() {
        return {
          text: JSON.stringify({
            sceneIds: ["session_2", "session_1"],
            keywords: ["LGBTQ support group", "interview"],
          }),
          metrics: { latencyMs: 1, promptTokens: 10, cachedTokens: 0, thoughtsTokens: 0, responseTokens: 10, totalTokens: 20, costUsd: 0 },
        };
      },
    };

    const activator = new MemoryPointerActivator({
      archiveDbPath,
      memoryIndex,
      llmClient: fakeLlm,
      maxSelectedScenes: 2,
      neighborWindow: 1,
      maxEvidenceTokens: 2000,
    });

    const res = await activator.activate("When did Caroline go to the LGBTQ support group and what is she nervous about?");
    expect(res.usedLmPointerSelection).toBe(true);
    expect(res.selectedSceneIds).toEqual(["session_2", "session_1"]);
    // Chronological order preserved: session_1 comes before session_2 in renderedContext
    const idx1 = res.renderedContext.indexOf("session_1");
    const idx2 = res.renderedContext.indexOf("session_2");
    expect(idx1).toBeGreaterThan(-1);
    expect(idx2).toBeGreaterThan(idx1);
    // Private provenance preserved without hard-hiding
    expect(res.renderedContext).toContain("私域");
    expect(res.renderedContext).toContain("terrified about tomorrow's job interview");
    expect(res.renderedContext).toContain("LGBTQ support group yesterday");
  });

  it("degrades gracefully to pure BM25 lexical retrieval when no LLM client is configured", async () => {
    const dir = makeTmpDir();
    const archiveDbPath = path.join(dir, "cold-archive.sqlite");
    appendColdArchiveRecord(archiveDbPath, {
      archiveId: "arc_1",
      sceneId: "s1",
      title: "Matcha",
      setting: "2026-12-01",
      items: [
        {
          turnId: "t1",
          sceneId: "s1",
          turnIndexInScene: 0,
          inputText: "We ate Uji matcha parfait at Kyoto Cafe.",
          committedOS: "",
          gtActionText: "",
        },
      ],
    });

    const activator = new MemoryPointerActivator({
      archiveDbPath,
      memoryIndex: [],
      includeMemoryIndexOverview: false,
    });
    const res = await activator.activate("Where did we eat Uji matcha?");
    expect(res.usedLmPointerSelection).toBe(false);
    expect(res.evidence).toHaveLength(1);
    expect(res.renderedContext).toContain("Kyoto Cafe");
  });

  it("prevents oversized assistant essays in scene #1 from starving later multi-session scenes", async () => {
    const dir = makeTmpDir();
    const archiveDbPath = path.join(dir, "cold-archive.sqlite");
    const giantEssay = "assistant: " + "Here is a very long recipe list with detailed steps. ".repeat(120);

    for (const [sid, userFact] of [
      ["s1", "[2023/05/01] user: I spent $60 at Publix this week."],
      ["s2", "[2023/05/05] user: I spent $80 at Trader Joe's with my sister."],
      ["s3", "[2023/05/09] user: By the way I placed a $120 order at Thrive Market."],
    ] as const) {
      appendColdArchiveRecord(archiveDbPath, {
        archiveId: `arc_${sid}`,
        sceneId: sid,
        title: sid,
        setting: sid,
        items: [
          { turnId: `${sid}_0`, sceneId: sid, turnIndexInScene: 0, inputText: giantEssay, committedOS: "", gtActionText: "" },
          { turnId: `${sid}_1`, sceneId: sid, turnIndexInScene: 1, inputText: giantEssay, committedOS: "", gtActionText: "" },
          { turnId: `${sid}_2`, sceneId: sid, turnIndexInScene: 2, inputText: userFact, committedOS: "", gtActionText: "" },
        ],
      });
    }

    const fakeLlm = {
      async complete() {
        return {
          text: JSON.stringify({ sceneIds: ["s1", "s2", "s3"], keywords: ["grocery", "spent", "order"] }),
          metrics: { latencyMs: 1, promptTokens: 10, cachedTokens: 0, thoughtsTokens: 0, responseTokens: 10, totalTokens: 20, costUsd: 0 },
        };
      },
    };

    const activator = new MemoryPointerActivator({
      archiveDbPath,
      memoryIndex: ["s1", "s2", "s3"].map((sid, i) => ({
        sceneId: sid,
        order: i + 1,
        chapter: "test",
        title: sid,
        setting: sid,
        summary: sid,
        innerOSArc: "",
        keyFacts: [],
        archiveRef: `archive://L0/${sid}`,
      })),
      llmClient: fakeLlm,
      maxSelectedScenes: 3,
      maxEvidenceTokens: 900,
      maxSingleTurnChars: 600,
    });

    const res = await activator.activate("Which grocery store did I spend the most money at?");
    expect(res.renderedContext).toContain("Publix");
    expect(res.renderedContext).toContain("Trader Joe's");
    expect(res.renderedContext).toContain("Thrive Market");
  });
});
