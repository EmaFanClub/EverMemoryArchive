import { describe, expect, it, vi } from "vitest";
vi.mock("../workbenches/ema/ui/src/state.js", () => ({ state: {} }));
vi.mock("../workbenches/ema/ui/src/personas.js", () => ({}));
import { getWorldSummaryAndStatus, worldState } from "../workbenches/ema/ui/src/worlds.js";

describe("worlds / Party", () => {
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
