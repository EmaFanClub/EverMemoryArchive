import { test } from "node:test";
import assert from "node:assert/strict";
import {
  initial,
  applyRealWorld,
  realWorldSnapshot,
  windowDisplay,
  setWindowPreview,
  windowOutlook,
} from "../scene/entry.mjs";
const real = (time) => ({
  connected: true,
  permissions: { time: "granted", weather: "granted" },
  data: { time: { time, date: "2026-12-18" }, weather: { source: "model", condition: "rain" } },
});
test("window preview works offline across the 24h clock and six skies", () => {
  const s = initial();
  for (const time of ["00:00", "06:20", "12:30", "18:40", "23:59"]) {
    for (const condition of ["clear", "cloudy", "snow", "storm", "rain", "fog"]) {
      assert.ok(setWindowPreview(s, { time, condition }));
      const sky = windowOutlook(windowDisplay(s));
      assert.equal(sky.condition, condition);
      assert.equal(sky.clock, time);
      assert.equal(sky.snow, condition === "snow");
      assert.equal(sky.rain, ["storm", "rain"].includes(condition));
    }
  }
  assert.deepEqual(realWorldSnapshot(s).data, {});
});
test("preview is visual only, ending it reveals the most recent feed, including revocation", () => {
  const s = initial();
  applyRealWorld(s, real("07:32"));
  const before = structuredClone(s);
  assert.ok(setWindowPreview(s, { time: "18:40", condition: "fog" }));
  const { windowPreview, ...rest } = s;
  assert.deepEqual(rest, before);
  applyRealWorld(s, real("07:33"));
  assert.deepEqual(realWorldSnapshot(s), real("07:33"));
  assert.equal(windowOutlook(windowDisplay(s)).phase, "傍晚");
  setWindowPreview(s, null);
  assert.deepEqual(windowDisplay(s), real("07:33").data);
  setWindowPreview(s, { time: "11:12", condition: "cloudy" });
  applyRealWorld(s, { connected: false });
  setWindowPreview(s, null);
  assert.deepEqual(windowDisplay(s), {});
  assert.ok(!s.windowPreview);
});
test("reject invalid preview input, never activate during rehearsal", () => {
  const s = initial();
  for (const value of [
    { time: "24:00", condition: "rain" },
    { time: "13:60", condition: "rain" },
    { time: "12:01", condition: "constructor" },
    {},
  ]) {
    assert.equal(setWindowPreview(s, value), false);
  }
  setWindowPreview(s, { time: "10:05", condition: "rain" });
  s.rehearsal = { home: {} };
  assert.equal(windowDisplay(s), undefined);
  assert.equal(setWindowPreview(s, { time: "12:00", condition: "fog" }), false);
});
test("normal room is not a debug window", () => {
  const s = initial();
  applyRealWorld(s, real("10:25"));
  globalThis.location = { hash: "#debug" };
  try {
    assert.ok(setWindowPreview(s, { time: "23:10", condition: "snow" }));
    globalThis.location.hash = "";
    assert.equal(setWindowPreview(s, { time: "00:00", condition: "storm" }), false);
    assert.deepEqual(windowDisplay(s), real("10:25").data);
  } finally {
    delete globalThis.location;
  }
});
