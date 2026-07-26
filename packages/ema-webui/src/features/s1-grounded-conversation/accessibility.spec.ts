import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";

const component = readFileSync(
  new URL("./S1GroundedConversation.tsx", import.meta.url),
  "utf8",
);
const model = readFileSync(new URL("./model.ts", import.meta.url), "utf8");

describe("S1 sandbox UI safety and accessibility contract", () => {
  test("exposes semantic labels, pressed state, live feedback, and status", () => {
    expect(component).toContain('aria-labelledby="page-title"');
    expect(component).toContain('aria-label="回答内容"');
    expect(component).toContain("aria-pressed=");
    expect(component).toContain('aria-live="polite"');
    expect(component).toContain('role="status"');
  });

  test("does not submit Enter during IME composition", () => {
    expect(component).toContain("!event.nativeEvent.isComposing");
    expect(component).toContain("event.keyCode !== 229");
  });

  test("contains no API, fetch, provider, channel, or storage implementation", () => {
    const executable = `${component}\n${model}`;
    expect(executable).not.toMatch(
      /\bfetch\s*\(|localStorage|sessionStorage|indexedDB|WebSocket|EventSource/u,
    );
    expect(model).toContain("providerAttempts: 0");
  });
});
