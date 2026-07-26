import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import S3Journey, { shouldSubmit } from "./S3Journey";
describe("S3 journey UI", () => {
  test("closed view discloses no journey fact", () => {
    const html = renderToStaticMarkup(
      <S3Journey initialExperimental={false} />,
    );
    expect(html).toContain("experimental default-deny");
    expect(html).not.toContain("短篇集");
  });
  test("labels distinct truth classes and live feedback", () => {
    const html = renderToStaticMarkup(<S3Journey initialExperimental />);
    for (const text of [
      "Goal · 角色内在目标",
      "Proposal · 尚非事实",
      "用户 open loop · 非 Goal 证据",
      "committed 才回指",
    ])
      expect(html).toContain(text);
    expect(html).toContain('aria-live="polite"');
  });
  test.each([
    [true, false, 13, false],
    [false, false, 229, false],
    [false, true, 13, false],
    [false, false, 13, true],
  ] as const)("IME safe", (isComposing, shiftKey, keyCode, want) =>
    expect(shouldSubmit({ key: "Enter", shiftKey, isComposing, keyCode })).toBe(
      want,
    ),
  );
});
