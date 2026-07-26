import { describe, expect, test } from "vitest";

import { isRb2SafetyLitePath } from "./middleware";

describe("RB2 Safety/Lite WebUI boundary", () => {
  test.each([
    "/s1-sandbox",
    "/s1-sandbox/case-1",
    "/api/v1beta1/actors/actor-1/g2-lite",
    "/api/v1beta1/actors/actor-1/g2-lite/",
  ])("blocks %s before user display or backend access", (pathname) => {
    expect(isRb2SafetyLitePath(pathname)).toBe(true);
  });

  test.each([
    "/dashboard",
    "/api/v1beta1/actors/actor-1",
    "/api/v1beta1/actors/actor-1/conversations/main",
    "/api/v1beta1/actors/actor-1/g2-lite/extra",
  ])("does not broaden the block to %s", (pathname) => {
    expect(isRb2SafetyLitePath(pathname)).toBe(false);
  });
});
