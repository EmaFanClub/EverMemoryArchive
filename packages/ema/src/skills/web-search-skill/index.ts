import { z } from "zod";
import { Skill } from "../base";
import type { ToolContext, ToolResult } from "../../tools/base";

const TAVILY_ENDPOINT = "https://api.tavily.com/search";
const TAVILY_EXTRACT_ENDPOINT = "https://api.tavily.com/extract";
const DEFAULT_TOPIC = "general" as const;
const DEFAULT_DAYS = 7;
const DEFAULT_MAX_RESULTS = 5;
const MAX_CONTENT_LENGTH = 500;
const MAX_SEARCHES_PER_RUN = 2;
const MAX_PAGES_PER_RUN = 3;
const MAX_EXTRACTED_CHARS_PER_RUN = 6000;
const MAX_RUN_DURATION_MS = 90_000;

const SearchWebSchema = z
  .object({
    action: z.literal("search"),
    query: z.string().min(1).describe("要搜索的具体问题或主题"),
    topic: z
      .enum(["general", "news", "finance"])
      .optional()
      .default(DEFAULT_TOPIC)
      .describe("搜索主题"),
    days: z
      .number()
      .int()
      .min(1)
      .max(30)
      .optional()
      .default(DEFAULT_DAYS)
      .describe("仅在 news 主题下使用的最近天数"),
    max_results: z
      .number()
      .int()
      .min(1)
      .max(10)
      .optional()
      .default(DEFAULT_MAX_RESULTS)
      .describe("返回结果数量上限"),
  })
  .strict();

const ExtractWebSchema = z
  .object({
    action: z.literal("extract"),
    url: z
      .string()
      .url()
      .refine((value) => {
        const protocol = new URL(value).protocol;
        return protocol === "http:" || protocol === "https:";
      }, "Only HTTP(S) URLs are allowed")
      .describe("要展开读取的网页地址"),
    query: z
      .string()
      .min(1)
      .optional()
      .describe("可选，用于让 Tavily 按该意图挑选更相关的内容片段"),
    extract_depth: z
      .enum(["basic", "advanced"])
      .optional()
      .default("basic")
      .describe("提取深度"),
    format: z
      .enum(["markdown", "text"])
      .optional()
      .default("markdown")
      .describe("返回格式"),
    actor_reflection: z
      .string()
      .min(1)
      .max(1000)
      .optional()
      .describe("可选：角色对所读内容的独立感想；提供时会保存为网络发现"),
    related_interest_ids: z
      .array(z.number().int().positive())
      .max(10)
      .optional(),
    reliability: z
      .enum(["unknown", "low", "medium", "high"])
      .optional()
      .default("unknown"),
    discovered_place: z
      .object({
        name: z.string().min(1).max(120),
        kind: z.string().max(80).optional(),
        description: z.string().max(1000).optional(),
        tags: z.array(z.string().max(40)).max(20).optional(),
        weather_exposure: z.enum(["indoor", "outdoor", "mixed"]).optional(),
      })
      .strict()
      .optional()
      .describe("可选：将网页中发现的地点保存为 rumored 候选，而非亲历"),
  })
  .strict();

const WebSearchSkillSchema = z.discriminatedUnion("action", [
  SearchWebSchema,
  ExtractWebSchema,
]);

type WebSearchSkillInput = z.infer<typeof WebSearchSkillSchema>;

interface TavilySearchResponse {
  results?: Array<{
    title?: unknown;
    url?: unknown;
    content?: unknown;
    score?: unknown;
    published_date?: unknown;
    published_at?: unknown;
  }>;
}

interface TavilyExtractResponse {
  results?: Array<{
    title?: unknown;
    url?: unknown;
    content?: unknown;
    raw_content?: unknown;
  }>;
}

function truncateText(value: string, maxLength: number): string {
  return value.length <= maxLength
    ? value
    : `${value.slice(0, maxLength - 1)}…`;
}

/**
 * Web search skill backed by Tavily.
 */
export default class WebSearchSkill extends Skill {
  description =
    "此技能用于使用 Tavily 搜索外部网页信息，在需要了解最新信息或搜索某个具体主题时使用。";

  parameters = WebSearchSkillSchema.toJSONSchema();

  /**
   * Executes a Tavily web search scoped to the current actor owner.
   * @param args - Search parameters.
   * @param context - Tool context containing server and actor scope.
   * @returns Search result payload.
   */
  async execute(args: unknown, context?: ToolContext): Promise<ToolResult> {
    let payload: WebSearchSkillInput;
    try {
      payload = WebSearchSkillSchema.parse(args ?? {});
    } catch (err) {
      return {
        success: false,
        content: `Invalid web-search-skill input: ${(err as Error).message}. Use get_skill to check the required parameters and their formats.`,
      };
    }

    const server = context?.server;
    const actorId = context?.actorId;
    if (!server) {
      return {
        success: false,
        content: "Missing server in skill context.",
      };
    }
    if (!actorId) {
      return {
        success: false,
        content: "Missing actorId in skill context.",
      };
    }

    const budget = getBrowsingBudget(context);
    const budgetError = claimBrowsingBudget(budget, payload.action);
    if (budgetError) {
      return { success: false, content: budgetError };
    }

    const webSearchConfig =
      await server.dbService.getActorWebSearchConfig(actorId);
    const apiKey = webSearchConfig.tavilyApiKey.trim();
    if (!webSearchConfig.enabled || !apiKey) {
      return {
        success: false,
        content: "Web search is not configured for current actor.",
      };
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20_000);
    try {
      const response = await fetch(
        payload.action === "search" ? TAVILY_ENDPOINT : TAVILY_EXTRACT_ENDPOINT,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${apiKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            ...(payload.action === "search"
              ? {
                  query: payload.query,
                  topic: payload.topic,
                  ...(payload.topic === "news" ? { days: payload.days } : {}),
                  max_results: payload.max_results,
                  search_depth: "basic",
                  include_answer: false,
                  include_raw_content: false,
                }
              : {
                  urls: [payload.url],
                  ...(payload.query ? { query: payload.query } : {}),
                  extract_depth: payload.extract_depth,
                  format: payload.format,
                }),
          }),
          signal: controller.signal,
        },
      );

      if (response.status === 401 || response.status === 403) {
        return {
          success: false,
          content: "Invalid Tavily API key for current actor.",
        };
      }
      if (!response.ok) {
        return {
          success: false,
          content: `Tavily request failed with status ${response.status}.`,
        };
      }

      if (payload.action === "search") {
        const data = (await response.json()) as TavilySearchResponse;
        const results = Array.isArray(data.results)
          ? data.results.map((item) => ({
              title:
                typeof item.title === "string" && item.title.trim().length > 0
                  ? item.title.trim()
                  : "Untitled",
              url: typeof item.url === "string" ? item.url : "",
              content:
                typeof item.content === "string"
                  ? truncateText(item.content.trim(), MAX_CONTENT_LENGTH)
                  : "",
              ...(typeof item.score === "number" ? { score: item.score } : {}),
              ...(() => {
                const publishedAt =
                  typeof item.published_date === "string"
                    ? item.published_date
                    : typeof item.published_at === "string"
                      ? item.published_at
                      : null;
                return publishedAt ? { published_at: publishedAt } : {};
              })(),
            }))
          : [];

        budget.extractedChars += results.reduce(
          (sum, item) => sum + item.content.length,
          0,
        );
        if (budget.extractedChars > MAX_EXTRACTED_CHARS_PER_RUN) {
          return {
            success: false,
            content: "Browsing extracted-character budget exceeded.",
          };
        }
        return {
          success: true,
          content: JSON.stringify({
            action: "search",
            query: payload.query,
            results,
            budget: publicBudget(budget),
          }),
        };
      }

      const data = (await response.json()) as TavilyExtractResponse;
      const results = Array.isArray(data.results)
        ? data.results.map((item) => ({
            ...(typeof item.title === "string" && item.title.trim().length > 0
              ? { title: item.title.trim() }
              : {}),
            url: typeof item.url === "string" ? item.url : payload.url,
            content:
              typeof item.content === "string"
                ? truncateText(item.content.trim(), MAX_CONTENT_LENGTH)
                : typeof item.raw_content === "string"
                  ? truncateText(item.raw_content.trim(), MAX_CONTENT_LENGTH)
                  : "",
          }))
        : [];

      budget.extractedChars += results.reduce(
        (sum, item) => sum + item.content.length,
        0,
      );
      if (budget.extractedChars > MAX_EXTRACTED_CHARS_PER_RUN) {
        return {
          success: false,
          content: "Browsing extracted-character budget exceeded.",
        };
      }
      let discoveryId: number | undefined;
      let placeId: number | undefined;
      const first = results[0];
      if (payload.actor_reflection && first) {
        discoveryId = await server.lifeService.recordWebDiscovery({
          actorId,
          sourceUrl: first.url,
          title: first.title ?? first.url,
          excerpt: first.content,
          actorReflection: payload.actor_reflection,
          reliability: payload.reliability,
          relatedInterestIds: payload.related_interest_ids,
        });
      }
      if (payload.discovered_place && first) {
        const place = await server.worldExpansionService.discoverPlace({
          actorId,
          name: payload.discovered_place.name,
          kind: payload.discovered_place.kind,
          description: payload.discovered_place.description,
          tags: payload.discovered_place.tags,
          weatherExposure: payload.discovered_place.weather_exposure,
          source: "web",
          sourceId: first.url,
          sourceDescription: `网页 ${first.title ?? first.url} 中提到的地点`,
        });
        placeId = place.id;
      }
      return {
        success: true,
        content: JSON.stringify({
          action: "extract",
          url: payload.url,
          results,
          ...(discoveryId !== undefined ? { discovery_id: discoveryId } : {}),
          ...(placeId !== undefined
            ? { place_id: placeId, place_status: "rumored" }
            : {}),
          budget: publicBudget(budget),
        }),
      };
    } catch (err) {
      return {
        success: false,
        content: `Tavily request failed: ${(err as Error).message}`,
      };
    } finally {
      clearTimeout(timeout);
    }
  }
}

interface BrowsingBudgetState {
  startedAt: number;
  searches: number;
  pages: number;
  extractedChars: number;
}
function getBrowsingBudget(context?: ToolContext): BrowsingBudgetState {
  const data = context?.data ?? {};
  if (context && !context.data) context.data = data;
  const existing = data.browsingBudget as BrowsingBudgetState | undefined;
  if (existing) return existing;
  const created = {
    startedAt: Date.now(),
    searches: 0,
    pages: 0,
    extractedChars: 0,
  };
  data.browsingBudget = created;
  return created;
}
function claimBrowsingBudget(
  state: BrowsingBudgetState,
  action: "search" | "extract",
): string | null {
  if (Date.now() - state.startedAt > MAX_RUN_DURATION_MS)
    return "Browsing duration budget exceeded.";
  if (action === "search") {
    if (state.searches >= MAX_SEARCHES_PER_RUN)
      return "Browsing search budget exceeded (maximum 2).";
    state.searches += 1;
  } else {
    if (state.pages >= MAX_PAGES_PER_RUN)
      return "Browsing page budget exceeded (maximum 3).";
    state.pages += 1;
  }
  return null;
}
function publicBudget(state: BrowsingBudgetState) {
  return {
    searches: state.searches,
    pages: state.pages,
    extracted_chars: state.extractedChars,
    limits: {
      searches: MAX_SEARCHES_PER_RUN,
      pages: MAX_PAGES_PER_RUN,
      extracted_chars: MAX_EXTRACTED_CHARS_PER_RUN,
      duration_ms: MAX_RUN_DURATION_MS,
    },
  };
}
