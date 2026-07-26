import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";

const component = readFileSync(
  new URL("./S2LightWorld.tsx", import.meta.url),
  "utf8",
);
const model = readFileSync(new URL("./model.ts", import.meta.url), "utf8");

describe("S2 UI safety and accessibility", () => {
  test("has semantic navigation, live status, labels and image alternatives", () => {
    expect(component).toContain("aria-current=");
    expect(component).toContain('aria-live="polite"');
    expect(component).toContain('role="status"');
    expect(component).toContain('role="img"');
    expect(component).toContain('htmlFor="s2-message"');
  });

  test("contains no network, storage, provider, channel or authority implementation", () => {
    expect(`${component}\n${model}`).not.toMatch(
      /\bfetch\s*\(|WebSocket|EventSource|localStorage|sessionStorage|indexedDB|navigator\.sendBeacon/u,
    );
  });
});
