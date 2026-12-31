import { expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { placeStatus, receivePlaceGuidance } from "@prism-shadow/ema-world/reading/places.js";
import { pollPlaceGuides, telegramPlaceInputs } from "../src/cli.js";

const pin = {
  world: "qqbot", channelId: "qqbot:group:lab", scope: "lab", publicShelf: true,
  placeGuides: [
    { world: "web", channelId: "desk", senderId: "a" },
    { world: "telegram", channelId: "12", senderId: "12" },
  ],
  interests: { topics: [], bilibiliEnabled: true },
};
const now = Date.parse("2026-12-14T12:00:00+08:00");
const update = (text: string, extra: object = {}, id = 42) => ({
  update_id: id,
  message: {
    chat: { type: "private", id: 12 },
    from: { id: 12, is_bot: false },
    text,
    date: now / 1000,
    ...extra,
  },
});

it("accepts only private, direct, current Telegram requests and advances offsets without sending text to an actor", async ({ onTestFinished }) => {
  const d = mkdtempSync(join(tmpdir(), "ema-places-test-"));
  onTestFinished(() => rmSync(d, { recursive: true, force: true }));
  const line = "/pause B站";
  const bad = [
    { chat: { id: 12, type: "group" } },
    { forward_origin: {} },
    { via_bot: {} },
    { reply_to_message: {} },
    { from: { id: 12, is_bot: true } },
    { from: { id: 15, is_bot: false } },
    { date: now / 1000 - 1 },
  ];
  expect(
    telegramPlaceInputs(
      bad.map((x) => update(line, x)),
      now / 1000,
    ),
  ).toEqual([]);
  const unknown = update(line, {
    from: { id: 13, is_bot: false },
    chat: { type: "private", id: 13 },
  });
  expect(receivePlaceGuidance(d, pin, telegramPlaceInputs([unknown]))).toEqual([]);
  let calls = 0;
  const poll = async (r: { allowed_updates: string[] }) => {
    calls++;
    expect(r.allowed_updates).toEqual(["message"]);
    return [update(line)];
  };
  const step = await pollPlaceGuides(d, pin, poll, now / 1000);
  expect(step).toEqual({ offset: 43, handled: 1 });
  expect(placeStatus(d, pin).paused).toEqual(["B站"]);
  expect((await pollPlaceGuides(d, pin, poll, now / 1000, step.offset)).handled).toBe(0);
  await expect(pollPlaceGuides(d, { ...pin, placeGuides: [] }, poll, 0)).rejects.toThrow(
    /No private/,
  );
  expect(calls).toBe(2);
  receivePlaceGuidance(d, pin, [{
    id: "restore", world: "web", partId: "desk", sender: { id: "a", name: "" },
    content: "恢复：B站", timestamp: now,
  }]);
  expect(placeStatus(d, pin).paused).toEqual([]);
});
