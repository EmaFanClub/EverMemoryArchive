import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseActivitiesConfig } from "../src/activities.js";
import { getLocalTimeParts } from "@prism-shadow/ema-budget/local-clock.js";
import {
  EmaActivityStore,
  deliveryRoute,
  evaluateProactiveOutbound,
} from "@prism-shadow/ema-action/delivery-store.js";
import { updateEmaActivitiesPersonaSection } from "../src/project-write.js";
import { ensureEmaGlobalConfig, loadEmaGlobalConfig } from "../src/project.js";

describe("Opt-in initiative and delivery policy", () => {
  it("preserves the default; reads and validates explicit policy and initiative", () => {
    const parse = (extra: object) =>
      parseActivitiesConfig(
        {
          personas: {
            fish: { world: "qqbot", channel_id: "qqbot:group:example", ...extra },
          },
        },
        "fixture",
      )!.personas.fish;
    expect(parse({}).initiative).toBeUndefined();
    expect(parse({ initiative: "outgoing", quiet_policy: { mode: "enforce" } })).toMatchObject({
      initiative: "outgoing",
      quietPolicy: { mode: "enforce" },
    });
    expect(() => parse({ initiative: "unknown" })).toThrow();
    expect(() => parse({ quiet_policy: { mode: "unknown" } })).toThrow();
  });

  it("binds a QQ contact by world, channel and private scope, even under advisory policy", ({ onTestFinished }) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ema-activities-test-"));
    onTestFinished(() => fs.rmSync(dir, { recursive: true, force: true }));
    const cfg = ensureEmaGlobalConfig({ dataRoot: dir, emaDataDir: path.join(dir, "ema") });
    const channel = "qqbot:group:example";
    updateEmaActivitiesPersonaSection(cfg.configPath, "sakana-kawaii", () => ({
      world: "qqbot", channel_id: channel, scope: "friends", label: "示例交流群",
      initiative: "outgoing", heartbeat_interval_minutes: 45,
      quiet_policy: { mode: "advisory", daily_proactive_cap: 0 },
    }));
    const pin = loadEmaGlobalConfig(cfg.configPath).activities!.personas["sakana-kawaii"];
    expect(pin).toMatchObject({
      label: "示例交流群", initiative: "outgoing", scope: "friends", heartbeatIntervalMinutes: 45,
    });
    const settings = { pinnedRoute: pin, policy: pin.quietPolicy };
    const route = deliveryRoute("qqbot", channel, pin);
    const dm = deliveryRoute("qqbot", "qqbot:c2c:example", pin);
    expect(route.scope).toBe("friends");
    expect(dm.scope).toBe(dm.channelId);
    expect(deliveryRoute("web", channel, pin).scope).toBe(channel);
    expect(deliveryRoute("qqbot", channel).scope).toBe(channel);

    const now = Date.parse("2026-12-07T02:00:00+08:00");
    const clock = { nowMs: now, ...getLocalTimeParts(now, "Asia/Shanghai") };
    const store = new EmaActivityStore(":memory:");
    try {
      store.recordUserInbound({ ...dm, nowMs: now - 1000 });
      expect(evaluateProactiveOutbound(store, route, settings, clock)).toMatchObject({
        allow: true, reason: "advisory_mechanism_only",
      });
      for (const target of [dm, { ...route, world: "web" }, { ...route, channelId: "other" }, { ...route, scope: "other" }]) {
        expect(evaluateProactiveOutbound(store, target, settings, clock)).toMatchObject({
          allow: false, reason: "route_mismatch",
        });
      }
      const enforce = { pinnedRoute: pin, policy: { timeZone: "Asia/Shanghai" } };
      expect(evaluateProactiveOutbound(store, route, enforce, clock).reason).toBe("quiet_hours");
      store.recordUserInbound({ ...route, nowMs: now - 1000 });
      expect(evaluateProactiveOutbound(store, route, enforce, clock).allow).toBe(true);
      expect(store.getDeliveryStats(clock.dayStartMs, clock.dayEndMs, route).personaSentTodayCount).toBe(0);
    } finally {
      store.dispose();
    }
  });
});
