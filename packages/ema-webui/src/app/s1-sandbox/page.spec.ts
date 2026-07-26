import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";

const page = readFileSync(new URL("./page.tsx", import.meta.url), "utf8");

describe("S1 allowlisted sandbox route", () => {
  test("renders the session-only fixture and opens only with explicit query allowlist", () => {
    expect(page).toContain("S1GroundedConversation");
    expect(page).toContain('query.allowlisted === "1"');
    expect(page).not.toMatch(
      /\bfetch\s*\(|notFound\(|localStorage|sessionStorage/u,
    );
  });

  test("describes the synthetic session sandbox without release claims", () => {
    expect(page).toContain("Session-only synthetic");
    expect(page).not.toMatch(/production|真实用户/u);
  });
});
