import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";

const page = readFileSync(new URL("./page.tsx", import.meta.url), "utf8");

describe("RB2 S1 sandbox display boundary", () => {
  test("fails closed without rendering the engineering fixture", () => {
    expect(page).toContain('import { notFound } from "next/navigation"');
    expect(page).toMatch(/S1SandboxPage\(\)[\s\S]*notFound\(\)/u);
    expect(page).not.toContain("S1GroundedConversation");
  });

  test("does not claim Safety/Lite replaces Full G2", () => {
    expect(page).toContain("does not replace Full G2, G3, or G4");
  });
});
