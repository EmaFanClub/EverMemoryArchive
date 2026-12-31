import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { EmaActivityStore } from "@prism-shadow/ema-action/delivery-store.js";
import { readSelfSchedules } from "../src/services/activity-archive.js";

const route = { world: "qqbot", channelId: "qqbot:group:example", scope: "friends" };

function temporaryDatabase() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ema-schedule-history-"));
  return {
    file: path.join(dir, "activities.sqlite"),
    remove: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
}

describe("Historical self-schedules", () => {
  it("does not create a database on inspection or install legacy clock tables for a new contact", () => {
    const { file, remove } = temporaryDatabase();
    try {
      expect(readSelfSchedules(file)).toEqual([]);
      expect(fs.existsSync(file)).toBe(false);
      const store = new EmaActivityStore(file);
      try {
        store.recordUserInbound({ ...route, nowMs: 100 });
        expect(readSelfSchedules(file)).toEqual([]);
        expect(store.cancelSelfSchedule("missing")).toBe(false);
      } finally {
        store.dispose();
      }
      const db = new DatabaseSync(file, { readOnly: true });
      try {
        expect(db.prepare("SELECT name FROM sqlite_schema WHERE name IN ('activity_ticks','self_schedules','seen_social_items')").all())
          .toEqual([]);
      } finally {
        db.close();
      }
    } finally {
      remove();
    }
  });

  it("keeps past-due notes inert across inbound and only cancels the requested pending record", () => {
    const { file, remove } = temporaryDatabase();
    try {
      // This is the historical on-disk format, not a live scheduling API.
      const db = new DatabaseSync(file);
      try {
        db.exec(`
          CREATE TABLE self_schedules (
            id TEXT PRIMARY KEY, persona_id TEXT, world TEXT, channel_id TEXT, scope TEXT,
            kind TEXT, fire_at_ms INTEGER, note TEXT, cancel_on_user_reply INTEGER, status TEXT,
            created_at_ms INTEGER, updated_at_ms INTEGER, fired_at_ms INTEGER, review_count INTEGER
          );
          INSERT INTO self_schedules VALUES
            ('a','fish','qqbot','qqbot:group:example','friends','thought',10,'旧念头',1,'pending',1,1,NULL,0),
            ('b','fish','qqbot','qqbot:group:example','other','commitment',20,'另一处',0,'pending',2,2,NULL,1),
            ('c','fish','qqbot','qqbot:group:example','friends','commitment',30,'已完成',0,'fired',3,31,31,0);
        `);
      } finally {
        db.close();
      }
      const pending = readSelfSchedules(file, { ...route, pending: true });
      expect(pending).toMatchObject([{ id: "a", note: "旧念头", fireAtMs: 10, cancelOnUserReply: true }]);
      const store = new EmaActivityStore(file);
      try {
        store.recordUserInbound({ ...route, nowMs: 100 });
        expect(readSelfSchedules(file, { ...route, pending: true })).toEqual(pending);
        expect(store.getDeliveryStats(0, 1000, route).personaSentTodayCount).toBe(0);
        expect(store.cancelSelfSchedule("c", 101)).toBe(false);
        expect(store.cancelSelfSchedule("a", 102)).toBe(true);
        expect(store.cancelSelfSchedule("a", 103)).toBe(false);
      } finally {
        store.dispose();
      }
      expect(readSelfSchedules(file)).toMatchObject([
        { id: "a", status: "cancelled", updatedAtMs: 102, firedAtMs: null },
        { id: "b", status: "pending", reviewCount: 1 },
        { id: "c", status: "fired", firedAtMs: 31 },
      ]);
    } finally {
      remove();
    }
  });
});
