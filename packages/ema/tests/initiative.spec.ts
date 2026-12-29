import { describe, expect, it } from "vitest";
import { EmaActivityStore, evaluateProactiveOutbound } from "../src/activities/index.js";
import { parseActivitiesConfig } from "../src/config-parsers.js";

const scope = "qqbot:group:example";
const route = { world: "qqbot", channelId: scope, scope };
const hour = 3600_000;

describe("Opt-in initiative and delivery policy", () => {
  it("preserves the default; reads and validates explicit policy and initiative", () => {
    const parse = (extra: object) =>
      parseActivitiesConfig(
        {
          personas: {
            fish: { world: route.world, channel_id: scope, ...extra },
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

  it.each([
    { unanswered: 2, blockedHours: 8, unlockHours: 24, reason: "allowed_graceful_decay_checkin" },
    { unanswered: 3, blockedHours: 24, unlockHours: 48, reason: "allowed_nightlight_checkin" },
    { unanswered: 4, blockedHours: 48, unlockHours: 72, reason: "allowed_nightlight_checkin" },
    { unanswered: 5, blockedHours: 48, unlockHours: 72, reason: "allowed_nightlight_checkin" },
  ])("allows another check-in after $unlockHours hours for $unanswered unanswered deliveries",
    ({ unanswered, blockedHours, unlockHours, reason }) => {
      const store = new EmaActivityStore(":memory:");
      const lastSent = Date.parse("2026-12-09T10:00:00+08:00");
      const policy = {
        timeZone: "Asia/Shanghai", dailyProactiveCap: 4, maxConsecutiveUnanswered: 2, minCooldownMinutes: 90,
        unansweredDecayHours: 24, nightlightIntervalHours: 48,
      };
      const gate = (at: number) => evaluateProactiveOutbound(store, route, { policy }, at);
      try {
        store.recordUserInbound({ ...route, nowMs: lastSent - 4 * hour });
        for (let i = 0; i < unanswered; i++) {
          store.commitProactiveDelivery({
            ...route, adapterMessageId: "ack-" + i, messagePreview: "早呀", nowMs: lastSent - i * 60_000,
          });
        }
        const unlock = lastSent + unlockHours * hour;
        expect(gate(lastSent + blockedHours * hour)).toMatchObject({
          allow: false, reason: expect.stringContaining("unanswered_suppressed"), nextAllowedAtMs: unlock,
        });
        expect(gate(unlock - 1).allow).toBe(false);
        expect(gate(unlock)).toMatchObject({ allow: true, reason });
      } finally {
        store.dispose();
      }
    },
  );
});
