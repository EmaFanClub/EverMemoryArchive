import { describe, expect, it, vi } from "vitest";
vi.mock("../studio/state.js", () => ({ state: { currentId: "sample" }, escapeHtml: String }));
vi.mock("../studio/personas.js", () => ({}));
import { getWorldSummaryAndStatus, renderWorldConfigFields, worldState } from "../studio/worlds.js";

describe("worlds / Party", () => {
  it("keeps companion binding outside the QQ connection form", () => {
    const form = renderWorldConfigFields("qqbot", {});
    expect(form).toContain("qqbot-app-id");
    expect(form).not.toContain("qqbot-persona");
  });

  it("shows decision counts for the current run only when listening is enabled", () => {
    const previous = worldState.live;
    const cfg = { qqbot: { appId: "example", hasAppSecret: true, defaultPersona: "sample" } };
    const show = (enabled: boolean) => {
      const party = { enabled, toCompanion: 2, toOthers: 3, unresolved: 4, stale: 5 };
      worldState.live = { qqbot: { gatewayState: "ready", observer: { active: true, party } } };
      return getWorldSummaryAndStatus("qqbot", cfg).summary;
    };
    try {
      expect(show(true)).toContain(
        "Party 本次运行：引用回复角色 2，回复别人 3，引用不明 4，过时跳过 5",
      );
      expect(show(false)).not.toContain("Party");
    } finally {
      worldState.live = previous;
    }
  });
});
