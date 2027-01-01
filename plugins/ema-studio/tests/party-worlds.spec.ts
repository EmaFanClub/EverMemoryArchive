import { expect, it, vi } from "vitest";
vi.mock("../studio/state.js", () => ({}));
import { qqStatus } from "../studio/worlds.js";

it("shows Party decision counts for the current run only when listening is enabled", () => {
  const show = (enabled: boolean) => {
    const party = { enabled, toCompanion: 2, toOthers: 3, unresolved: 4, stale: 5 };
    return qqStatus({ gatewayState: "ready", observer: { active: true, party } }).text;
  };
  expect(show(true)).toContain("Party 本次运行：引用回复角色 2，回复别人 3，引用不明 4，过时跳过 5");
  expect(show(false)).not.toContain("Party");
});
