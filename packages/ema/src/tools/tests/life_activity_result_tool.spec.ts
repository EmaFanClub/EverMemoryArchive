import { describe, expect, test } from "vitest";

import { LifeActivityResultTool } from "../life_activity_result_tool";

describe("LifeActivityResultTool", () => {
  test("stores an evidence-bound partial result without committing domain state", async () => {
    const context = { data: { lifeActivityId: 7 } };
    const result = await new LifeActivityResultTool().execute(
      {
        outcome: "partial",
        progress: "读取了文章摘要和部分正文，尚未确认读完全文",
        evidence: [
          {
            type: "web_extract",
            summary: "提取到相关正文片段",
            url: "https://example.com/article",
            extractedCharacters: 2158,
          },
        ],
      },
      context,
    );

    expect(result.success).toBe(true);
    expect(context.data).toEqual(
      expect.objectContaining({
        lifeActivityId: 7,
        lifeActivityAttemptResult: expect.objectContaining({
          outcome: "partial",
        }),
      }),
    );
  });

  test("rejects use outside a structured life activity", async () => {
    const result = await new LifeActivityResultTool().execute(
      {
        outcome: "failed",
        error: "network timeout",
        retryable: true,
      },
      { data: {} },
    );

    expect(result).toMatchObject({ success: false });
  });

  test("requires evidence for completed and partial outcomes", async () => {
    const result = await new LifeActivityResultTool().execute(
      { outcome: "completed", result: "读完了全文", evidence: [] },
      { data: { lifeActivityId: 7 } },
    );

    expect(result).toMatchObject({ success: false });
  });
});
