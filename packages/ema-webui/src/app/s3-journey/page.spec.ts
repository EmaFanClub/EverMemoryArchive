import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
const page = readFileSync(new URL("./page.tsx", import.meta.url), "utf8");
describe("S3 route", () => {
  test("is explicit session-only experimental default-deny", () => {
    expect(page).toContain('query.experimental === "1"');
    expect(page).toContain("Session-only synthetic authenticated");
    expect(page).not.toMatch(
      /\bfetch\s*\(|localStorage|sessionStorage|production/u,
    );
  });
});
