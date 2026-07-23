import { afterEach, describe, expect, test, vi } from "vitest";

import WebSearchSkill from "..";

describe("web-search-skill", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  test("returns error when Tavily API key is missing", async () => {
    const skill = new WebSearchSkill(".", "web-search-skill");

    const res = await skill.execute(
      { action: "search", query: "今天适合看什么新闻" },
      {
        actorId: 1,
        server: {
          dbService: {
            getActorWebSearchConfig: vi.fn().mockResolvedValue({
              enabled: false,
              tavilyApiKey: "",
            }),
          },
        } as any,
      },
    );

    expect(res.success).toBe(false);
    expect(res.content).toContain("Web search is not configured");
  });

  test("returns error when Tavily API key is invalid", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 401,
      } satisfies Partial<Response>),
    );
    const skill = new WebSearchSkill(".", "web-search-skill");

    const res = await skill.execute(
      { action: "search", query: "最近有什么有趣新闻" },
      {
        actorId: 1,
        server: {
          dbService: {
            getActorWebSearchConfig: vi.fn().mockResolvedValue({
              enabled: true,
              tavilyApiKey: "bad-key",
            }),
          },
        } as any,
      },
    );

    expect(res.success).toBe(false);
    expect(res.content).toContain("Invalid Tavily API key");
  });

  test("returns trimmed search results for the current actor", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        results: [
          {
            title: "第一条结果",
            url: "https://example.com/a",
            content: "A".repeat(520),
            score: 0.98,
            published_date: "2026-04-09",
          },
          {
            title: "第二条结果",
            url: "https://example.com/b",
            content: "简短摘要",
          },
        ],
      }),
    } satisfies Partial<Response>);
    vi.stubGlobal("fetch", fetchMock);
    const skill = new WebSearchSkill(".", "web-search-skill");

    const res = await skill.execute(
      {
        action: "search",
        query: "最近关于猫耳魔女的有趣话题",
        topic: "news",
        days: 3,
        max_results: 2,
      },
      {
        actorId: 1,
        server: {
          dbService: {
            getActorWebSearchConfig: vi.fn().mockResolvedValue({
              enabled: true,
              tavilyApiKey: "good-key",
            }),
          },
        } as any,
      },
    );

    expect(res.success).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.tavily.com/search",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          Authorization: "Bearer good-key",
        }),
      }),
    );
    const [, request] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(String(request.body))).toMatchObject({
      query: "最近关于猫耳魔女的有趣话题",
      topic: "news",
      days: 3,
      max_results: 2,
      search_depth: "basic",
      include_answer: false,
      include_raw_content: false,
    });
    expect(JSON.parse(res.content!)).toEqual({
      action: "search",
      query: "最近关于猫耳魔女的有趣话题",
      results: [
        {
          title: "第一条结果",
          url: "https://example.com/a",
          content: `${"A".repeat(499)}…`,
          score: 0.98,
          published_at: "2026-04-09",
        },
        {
          title: "第二条结果",
          url: "https://example.com/b",
          content: "简短摘要",
        },
      ],
      budget: {
        searches: 1,
        pages: 0,
        extracted_chars: 504,
        limits: {
          searches: 2,
          pages: 3,
          extracted_chars: 6000,
          duration_ms: 90000,
        },
      },
    });
  });

  test("extracts a specific url after search", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        results: [
          {
            title: "展开后的文章",
            url: "https://example.com/article",
            raw_content: "B".repeat(520),
          },
        ],
      }),
    } satisfies Partial<Response>);
    vi.stubGlobal("fetch", fetchMock);
    const skill = new WebSearchSkill(".", "web-search-skill");

    const res = await skill.execute(
      {
        action: "extract",
        url: "https://example.com/article",
        query: "文章里和魔女设定有关的内容",
        extract_depth: "advanced",
        format: "markdown",
      },
      {
        actorId: 1,
        server: {
          dbService: {
            getActorWebSearchConfig: vi.fn().mockResolvedValue({
              enabled: true,
              tavilyApiKey: "good-key",
            }),
          },
        } as any,
      },
    );

    expect(res.success).toBe(true);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.tavily.com/extract",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          Authorization: "Bearer good-key",
        }),
      }),
    );
    const [, request] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(String(request.body))).toMatchObject({
      urls: ["https://example.com/article"],
      query: "文章里和魔女设定有关的内容",
      extract_depth: "advanced",
      format: "markdown",
    });
    expect(JSON.parse(res.content!)).toEqual({
      action: "extract",
      url: "https://example.com/article",
      results: [
        {
          title: "展开后的文章",
          url: "https://example.com/article",
          content: `${"B".repeat(499)}…`,
        },
      ],
      budget: {
        searches: 0,
        pages: 1,
        extracted_chars: 500,
        limits: {
          searches: 2,
          pages: 3,
          extracted_chars: 6000,
          duration_ms: 90000,
        },
      },
    });
  });

  test("persists source, excerpt and actor reflection separately", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          results: [
            {
              title: "一篇文章",
              url: "https://example.com/read",
              content: "网页原文摘录",
            },
          ],
        }),
      }),
    );
    const recordWebDiscovery = vi.fn().mockResolvedValue(42);
    const skill = new WebSearchSkill(".", "web-search-skill");

    const res = await skill.execute(
      {
        action: "extract",
        url: "https://example.com/read",
        actor_reflection: "我想再查证这个观点。",
        reliability: "medium",
        related_interest_ids: [7],
      },
      {
        actorId: 1,
        server: {
          dbService: {
            getActorWebSearchConfig: vi.fn().mockResolvedValue({
              enabled: true,
              tavilyApiKey: "key",
            }),
          },
          lifeService: { recordWebDiscovery },
        } as any,
      },
    );

    expect(res.success).toBe(true);
    expect(recordWebDiscovery).toHaveBeenCalledWith({
      actorId: 1,
      sourceUrl: "https://example.com/read",
      title: "一篇文章",
      excerpt: "网页原文摘录",
      actorReflection: "我想再查证这个观点。",
      reliability: "medium",
      relatedInterestIds: [7],
    });
    expect(JSON.parse(res.content!).discovery_id).toBe(42);
  });

  test("stores an extracted place as a web-sourced rumor", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          results: [
            {
              title: "旧书店介绍",
              url: "https://example.com/bookshop",
              content: "文章介绍了一家旧书店。",
            },
          ],
        }),
      }),
    );
    const discoverPlace = vi.fn().mockResolvedValue({ id: 17 });
    const skill = new WebSearchSkill(".", "web-search-skill");

    const res = await skill.execute(
      {
        action: "extract",
        url: "https://example.com/bookshop",
        discovered_place: {
          name: "旧书店",
          kind: "bookshop",
          description: "一家文章中提到的旧书店",
          tags: ["书"],
          weather_exposure: "indoor",
        },
      },
      {
        actorId: 1,
        server: {
          dbService: {
            getActorWebSearchConfig: vi.fn().mockResolvedValue({
              enabled: true,
              tavilyApiKey: "key",
            }),
          },
          worldExpansionService: { discoverPlace },
        } as any,
      },
    );

    expect(res.success).toBe(true);
    expect(discoverPlace).toHaveBeenCalledWith({
      actorId: 1,
      name: "旧书店",
      kind: "bookshop",
      description: "一家文章中提到的旧书店",
      tags: ["书"],
      weatherExposure: "indoor",
      source: "web",
      sourceId: "https://example.com/bookshop",
      sourceDescription: "网页 旧书店介绍 中提到的地点",
    });
    expect(JSON.parse(res.content!)).toMatchObject({
      place_id: 17,
      place_status: "rumored",
    });
  });

  test("rejects non-http extraction URLs", async () => {
    const skill = new WebSearchSkill(".", "web-search-skill");
    const res = await skill.execute(
      { action: "extract", url: "file:///etc/passwd" },
      { actorId: 1 },
    );
    expect(res.success).toBe(false);
    expect(res.content).toContain("Only HTTP(S) URLs");
  });

  test("enforces the per-run search budget", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({ results: [] }),
      }),
    );
    const skill = new WebSearchSkill(".", "web-search-skill");
    const context = {
      actorId: 1,
      data: {},
      server: {
        dbService: {
          getActorWebSearchConfig: vi
            .fn()
            .mockResolvedValue({ enabled: true, tavilyApiKey: "key" }),
        },
      } as any,
    };
    expect(
      (await skill.execute({ action: "search", query: "a" }, context)).success,
    ).toBe(true);
    expect(
      (await skill.execute({ action: "search", query: "b" }, context)).success,
    ).toBe(true);
    const blocked = await skill.execute(
      { action: "search", query: "c" },
      context,
    );
    expect(blocked.success).toBe(false);
    expect(blocked.content).toContain("maximum 2");
  });
});
