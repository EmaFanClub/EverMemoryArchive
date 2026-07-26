import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";

const page = readFileSync(new URL("./page.tsx", import.meta.url), "utf8");

describe("S2 light-world route", () => {
  test("is fail-closed unless experimental disclosure is explicit", () => {
    expect(page).toContain('query.experimental === "1"');
    expect(page).toContain("S2LightWorld");
  });

  test("is a session-only route without data transports or storage", () => {
    expect(page).toContain("Session-only synthetic");
    expect(page).not.toMatch(
      /\bfetch\s*\(|WebSocket|EventSource|localStorage|sessionStorage|indexedDB/u,
    );
  });
});
