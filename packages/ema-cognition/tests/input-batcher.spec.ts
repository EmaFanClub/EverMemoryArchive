import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished, vi } from "vitest";
import { EmaChannelDeferManager } from "../src/channel-defer.js";
import { SimpleEmaInputBatcher } from "../src/input-batcher.js";

const input = (world: string) => ({
  world, id: "local-id", partId: "room", sender: { id: "sender", name: "fixture" },
  content: world, timestamp: 1,
});

it("routes attachments and acknowledgements by World without rewriting message IDs", async () => {
  const queue = new SimpleEmaInputBatcher();
  const one = input("one"), two = input("two");
  const media = [{ kind: "image", url: "image:two" }] as const;
  try {
    expect(queue.push(one)).toBe(true);
    queue.push(two);
    expect(queue.push({ ...one, partId: "elsewhere" })).toBe(false); // same World
    expect(queue.peekPending({ world: "two", partId: "room", limit: 1 }))
      .toMatchObject([{ world: "two", id: two.id }]);
    expect(queue.attachToPending(two.id, media)).toBe(false);
    expect(queue.attachToPending({ ...two, partId: "elsewhere" }, media)).toBe(false);
    expect(queue.attachToPending(two, media)).toBe(true);
    queue.markCompleted([two.id]); // ambiguous legacy ID
    const drained = await queue.flush();
    expect(drained.map(({ world, id, attachments }) => [world, id, attachments])).toEqual([
      ["one", one.id, undefined], ["two", two.id, media],
    ]);
    queue.requeue([one.id]);
    expect(queue.peekPending()).toEqual([]);
    queue.requeue([one]);
    expect(queue.attachToPending(one.id, media)).toBe(false); // even with only one pending
    expect(await queue.flush()).toMatchObject([one]);
  } finally { queue.dispose(); }
});

it("requires a consumer for each deferred partition, even when a listener detaches mid-page", async () => {
  const queue = new SimpleEmaInputBatcher({ deferredAck: true });
  try {
    queue.push(input("one"));
    queue.push(input("two"));
    expect(await queue.flush()).toEqual([]);
    const first = queue.onBatch(() => first.dispose());
    expect(await queue.flush()).toMatchObject([input("one")]);
    expect(queue.peekPending().map(row => row.world)).toEqual(["two"]);
    queue.onBatch(() => {});
    expect(await queue.flush()).toMatchObject([input("two")]);
  } finally { queue.dispose(); }
});

it("hands off B while A is busy, keeping A's follow-ups together and open to late media", async () => {
  const queue = new SimpleEmaInputBatcher({ deferredAck: true, attention: {
    classify: m => ({ actor: m.partId, mode: "prompt", basis: "direct" }), record() {},
  } });
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const seen: string[] = [];
  const a = { ...input("one"), partId: "A" }, b = { ...a, id: "other", partId: "B" };
  try {
    queue.onBatch(async batch => {
      seen.push(batch.map(m => m.id).join("+"));
      if (batch[0].id === a.id) await gate;
      seen.push("done " + queue.recipient(batch));
    });
    queue.push(a);
    const first = queue.flush();
    const next = { ...a, id: "next" };
    queue.push(next);
    queue.push(b);
    expect(await queue.flush()).toMatchObject([b]);
    expect(seen).toEqual([a.id, "other", "done B"]);
    expect(queue.hasUnanswered("one", "B")).toBe(false);
    expect(queue.hasUnanswered("one", "A")).toBe(true);
    const media = [{ kind: "image", url: "image:A" }] as const;
    expect(queue.attachToPending(next, media)).toBe(true);
    queue.push({ ...a, id: "last" });
    release();
    expect(await first).toMatchObject([a, { ...next, attachments: media }, { id: "last" }]);
    expect(seen.slice(-3)).toEqual(["done A", "next+last", "done A"]);
  } finally { release(); queue.dispose(); }
});

it.each(["handoff", "posted", "uncertain"] as const)("persists %s before the listener returns, only for the exact batch", async stage => {
  const db = new DatabaseSync(":memory:");
  const events: string[] = [];
  const queue = new SimpleEmaInputBatcher({ db, deferredAck: true, attention: {
    classify: () => ({ actor: "a", mode: "prompt", basis: "direct" }), record(e) { events.push(e.stage); },
  } });
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const status = () => db.prepare("SELECT status FROM input_queue").get()?.status;
  try {
    let before: unknown;
    queue.onBatch(async batch => {
      if (stage === "handoff") expect(() => queue.note([...batch], stage)).toThrow();
      else queue.note([...batch], stage);
      before = status();
      queue.note(batch, "handoff");
      if (stage !== "handoff") {
        queue.note(batch, stage);
        queue.note(batch, "refused"); // a later rejection cannot undo the first send
      }
      await gate;
    });
    queue.push(input("one"));
    const flight = queue.flush();
    expect(before).toBe("batched");
    expect(status()).toBe(stage === "handoff" ? "handoff" : "completed");
    expect(queue.hasUnanswered("one", "room")).toBe(stage === "handoff");
    expect(events).toEqual(stage === "posted" ? ["queued", "batched", "posted"] : ["queued", "batched"]);
    const reopened = new SimpleEmaInputBatcher({ db });
    try {
      expect(status()).toBe("completed");
      expect(await reopened.flush()).toEqual([]);
    } finally { reopened.dispose(); }
    release();
    await flight;
  } finally { release(); queue.dispose(); db.close(); }
});

it.each(["full", "reopened"])("blocks POST if the whole batch cannot be claimed: %s", async failure => {
  const db = new DatabaseSync(":memory:");
  const queue = new SimpleEmaInputBatcher({ db, deferredAck: true, attention: {
    classify: () => ({ actor: "a", mode: "prompt", basis: "direct" }), record() {},
  } });
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const send = vi.fn();
  try {
    if (failure === "full") db.exec(`CREATE TRIGGER fail BEFORE UPDATE ON input_queue
      WHEN NEW.status='handoff' AND NEW.id='last' BEGIN SELECT RAISE(ABORT,'full'); END`);
    queue.onBatch(batch => {
      if (failure === "reopened" && !log.mock.calls.length) new SimpleEmaInputBatcher({ db }).dispose();
      queue.note(batch, "handoff");
      send();
    });
    queue.push(input("one"));
    queue.push({ ...input("one"), id: "last" });
    await queue.flush();
    expect(send).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledOnce();
    expect(log.mock.calls[0][1]).toMatchObject({ message: failure === "full" ? "full" : "Inbox batch no longer owned" });
    expect(queue.peekPending().map(m => m.id)).toEqual(["local-id", "last"]);
  } finally { queue.dispose(); db.close(); log.mockRestore(); }
});

it("remembers arrival order, not completion order, while stopping two actors", async () => {
  vi.useFakeTimers();
  const queue = new SimpleEmaInputBatcher({ deferredAck: true, attention: {
    classify: m => ({ actor: m.id, mode: "prompt", basis: "direct" }), record() {},
  } });
  const channel = "one:room";
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const settled: string[] = [];
  try {
    queue.onBatch(async batch => {
      const actor = queue.recipient(batch)!;
      if (actor === "old") await gate;
      queue.note(batch, "posted");
      settled.push(actor);
    });
    const old = { ...input("one"), partId: channel, id: "old" };
    queue.push(old);
    queue.push({ ...old, id: "new", timestamp: 0 });
    expect(queue.push(old)).toBe(false);
    expect(queue.latestRecipient(undefined, channel)).toBe("new");
    expect(queue.latestRecipient("two", channel)).toBeUndefined();
    const flight = queue.flush();
    const done = queue.stop()!.then(() => settled.push("stopped"));
    expect(queue.push({ ...old, id: "late" })).toBe(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).toEqual(["new"]);
    expect(queue.hasUnanswered("one", channel)).toBe(true);
    release();
    await Promise.all([flight, done]);
    expect(settled).toEqual(["new", "old", "stopped"]);
    expect(queue.latestRecipient("one", channel)).toBe("new");
    vi.advanceTimersByTime(3600001);
    expect(queue.latestRecipient("one", channel)).toBeUndefined();
  } finally { release(); queue.dispose(); vi.useRealTimers(); }
});

it.each([true, false])("retries just the failed World with deferred ack, scheduling=%s", async scheduled => {
  const queue = new SimpleEmaInputBatcher({
    deferredAck: true,
    attention: scheduled ? {
      classify: () => ({ actor: "fixture", basis: "direct", mode: "prompt" }), record() {},
    } : undefined,
  });
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  let failed = false;
  try {
    queue.onBatch(([entry]) => {
      if (entry.world === "one" && !failed) {
        failed = true;
        throw Error("retry one");
      }
    });
    queue.push(input("one"));
    queue.push(input("two"));
    expect((await queue.flush()).map(m => m.world)).toEqual(["one", "two"]);
    expect(queue.hasUnanswered("two", "room")).toBe(false);
    expect(await queue.flush()).toMatchObject([input("one")]);
    expect(await queue.flush()).toEqual([]);
    expect(log).toHaveBeenCalledOnce();
  } finally { queue.dispose(); log.mockRestore(); }
});

it.each(["posted", "uncertain", "unsent", "refused"] as const)("retries only undelivered input when a flush overlaps: %s", async stage => {
  vi.useFakeTimers();
  const queue = new SimpleEmaInputBatcher({ deferredAck: true, maxBatchSize: 1, debounceMs: 1, maxWaitMs: 3 });
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const seen: string[] = [];
  try {
    queue.onBatch(batch => {
      seen.push(batch[0].id);
      if (seen.length !== 1) return;
      queue.push({ ...input("one"), id: "next" });
      vi.advanceTimersByTime(4);
      if (stage !== "unsent") {
        queue.note(batch, "handoff");
        queue.note(batch, stage);
        if (stage !== "refused") queue.note(batch, "refused");
      }
      throw Error("stream lost");
    });
    queue.push(input("one"));
    await queue.flush();
    const retry = stage === "unsent" || stage === "refused";
    if (retry) {
      expect(seen).toEqual(["local-id"]);
      await vi.advanceTimersByTimeAsync(250);
    }
    expect(seen).toEqual(retry ? ["local-id", "local-id", "next"] : ["local-id", "next"]);
    expect(queue.peekPending()).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  } finally { queue.dispose(); log.mockRestore(); vi.useRealTimers(); }
});

it("upgrades a shared queue once, preserving row order, metadata, tickets and recovery state", () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(`
      CREATE TABLE other(value TEXT);
      INSERT INTO other VALUES ('kept');
      CREATE TABLE input_queue (
        id TEXT PRIMARY KEY, world TEXT, part_id TEXT, sender_id TEXT, sender_name TEXT,
        content TEXT, timestamp INTEGER, status TEXT, created_at INTEGER,
        is_owner INTEGER DEFAULT 0, reply_to TEXT, metadata TEXT, attachments TEXT, inbox_ticket TEXT
      );
      CREATE INDEX idx_input_queue_status ON input_queue(status,timestamp);
      INSERT INTO input_queue(rowid,id,world,part_id,sender_id,sender_name,content,timestamp,status,
                              created_at,metadata,attachments,inbox_ticket) VALUES
        (91,'first','one','room','a','A','a',1,'batched',10,'{}','[{"kind":"image"}]','{"actor":"fixture"}'),
        (97,'second','one','room','b','B','b',1,'pending',10,null,null,null),
        (98,'old','one','room','c','C','c',0,'completed',0,null,null,null);
    `);
    const before = db.prepare("SELECT rowid,* FROM input_queue ORDER BY rowid").all();
    new SimpleEmaInputBatcher({ db }).dispose();
    const version = db.prepare("PRAGMA schema_version").get();
    const queue = new SimpleEmaInputBatcher({ db });
    try {
      expect(db.prepare("PRAGMA schema_version").get()).toEqual(version);
      expect(db.prepare("SELECT * FROM other").get()).toEqual({ value: "kept" });
      expect(db.prepare("SELECT rowid,* FROM input_queue ORDER BY rowid").all())
        .toMatchObject([{ ...before[0], status: "pending" }, ...before.slice(1)]);
      queue.push({ ...input("two"), id: "first" });
      expect(queue.peekPending().map(m => [m.world, m.id, m.attachmentsCount]))
        .toEqual([["one","first",1], ["one","second",0], ["two","first",0]]);
    } finally { queue.dispose(); }
  } finally { db.close(); }
});

it("rolls an incompatible upgrade back without discarding the original queue", () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(`CREATE TABLE input_queue(id TEXT PRIMARY KEY, world TEXT, extra TEXT);
             INSERT INTO input_queue VALUES ('old','one','kept')`);
    expect(() => new SimpleEmaInputBatcher({ db })).toThrow(/extra/);
    expect(db.prepare("SELECT * FROM input_queue").all()).toEqual([{ id:"old", world:"one", extra:"kept" }]);
    expect(db.prepare("PRAGMA table_info(input_queue_v2)").all()).toEqual([]);
  } finally { db.close(); }
});

it.each([
  ["handoff", "before close", ["two"]],
  ["posted", "drain", ["two"]],
  ["uncertain", "drain", ["two"]],
  ["posted", "before close", ["two"]],
  ["uncertain", "before close", ["two"]],
  ["posted", "after close", ["one", "two"]],
] as const)("retains only recoverable input on restart: %s during %s", async (stage, when, expected) => {
  const db = new DatabaseSync(":memory:");
  const queue = new SimpleEmaInputBatcher({ db, deferredAck: true });
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  let resume!: () => void;
  const gate = new Promise<void>(resolve => { resume = resolve; });
  try {
    queue.onBatch(async batch => {
      if (when === "before close") queue.note(batch, stage);
      await gate;
      if (when !== "before close") queue.note(batch, stage);
      if (when === "drain") throw Error("stream lost after hand-off");
    });
    queue.push(input("one"));
    queue.push(input("two")); // Same ID, another FIFO partition not yet handed to the listener.
    const flight = queue.flush();
    const drain = queue.stop();
    expect(drain).toBeInstanceOf(Promise);
    if (when === "drain") {
      resume();
      await drain;
    }
    queue.dispose();
    const next = new SimpleEmaInputBatcher({ db });
    try {
      expect(next.peekPending().map(row => row.world)).toEqual(expected);
      resume();
      expect((await flight).map(row => row.world)).toEqual(["one"]);
      expect(next.peekPending().map(row => row.world)).toEqual(expected);
      expect(log).toHaveBeenCalledTimes(when === "drain" ? 1 : 0);
    } finally { next.dispose(); }
  } finally { resume(); queue.dispose(); log.mockRestore(); db.close(); }
});

function batchDbPath() {
  const dir = mkdtempSync(join(tmpdir(), "ema-batcher-"));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, "batcher.sqlite");
}

it("persists and restores EmaInput attachments across SQLite SimpleEmaInputBatcher flush", async () => {
  const dbPath = batchDbPath();
  const batcher = new SimpleEmaInputBatcher({ dbPath, debounceMs: 5000, maxWaitMs: 5000 });
  try {
    batcher.push({
      id: "img-msg-1",
      world: "qqbot",
      partId: "qqbot:c2c:user1",
      sender: { id: "user1", name: "User" },
      content: "",
      timestamp: 1_700_000_000_000,
      attachments: [
        {
          kind: "image",
          url: "https://cdn.example.com/cat.jpg",
          mimeType: "image/jpeg",
          width: 800,
          height: 600,
        },
      ],
    });
    const flushed = await batcher.flush();
    expect(flushed).toHaveLength(1);
    expect(flushed[0].attachments).toHaveLength(1);
    expect(flushed[0].attachments?.[0].url).toBe("https://cdn.example.com/cat.jpg");
    expect(flushed[0].attachments?.[0].width).toBe(800);
  } finally {
    batcher.dispose();
  }
});

it("supports EmaChannelDeferManager non-blocking expiry, inbound cancellation, and pendingInbound peek", async () => {
  const batcher = new SimpleEmaInputBatcher({
    dbPath: batchDbPath(),
    debounceMs: 5000,
    maxWaitMs: 5000,
  });
  const expired: string[] = [];
  const deferMgr = new EmaChannelDeferManager({
    minSeconds: 0.05,
    peekPending: (channelId) => batcher.peekPending({ partId: channelId }),
    onExpire: (entry) => {
      expired.push(`${entry.channelId}:${entry.reason ?? ""}`);
    },
  });

  try {
    // 1. Schedule defer on quiet channel -> fires after ~60ms
    const res1 = deferMgr.schedule({
      channelId: "qqbot:c2c:u1",
      world: "qqbot",
      seconds: 0.06,
      reason: "等待图片说明",
    });
    expect(res1.scheduled).toBe(true);
    expect(deferMgr.list()).toHaveLength(1);
    await new Promise((r) => setTimeout(r, 120));
    expect(expired).toEqual(["qqbot:c2c:u1:等待图片说明"]);
    expect(deferMgr.list()).toHaveLength(0);

    // 2. Schedule defer -> cancelled before expiry when new inbound arrives
    const res2 = deferMgr.schedule({
      channelId: "qqbot:c2c:u1",
      world: "qqbot",
      seconds: 0.12,
      reason: "等待半截句",
    });
    expect(res2.scheduled).toBe(true);
    expect(deferMgr.cancel("qqbot:c2c:u1")).toBe(true);
    await new Promise((r) => setTimeout(r, 160));
    expect(expired).toHaveLength(1);

    // 3. When unread message is already queued, peekPending detects it and schedule() refuses stale defer
    batcher.push({
      id: "unread-1",
      world: "qqbot",
      partId: "qqbot:c2c:u1",
      sender: { id: "u1", name: "User" },
      content: "你看这个报错",
      timestamp: Date.parse("2026-12-07T09:35:10+08:00"),
    });
    const pending = batcher.peekPending({ partId: "qqbot:c2c:u1" });
    expect(pending).toHaveLength(1);
    expect(pending[0].content).toBe("你看这个报错");

    const res3 = deferMgr.schedule({
      channelId: "qqbot:c2c:u1",
      world: "qqbot",
      seconds: 0.06,
    });
    expect(res3.scheduled).toBe(false);
    expect(res3.cancelledByInbound).toBe(true);
    expect(res3.pendingInbound).toHaveLength(1);
  } finally {
    deferMgr.dispose();
    batcher.dispose();
  }
});

it("handles dispose() cleanly during deferred-ack flush without throwing", async () => {
  const batcher = new SimpleEmaInputBatcher({
    dbPath: ":memory:",
    debounceMs: 5,
    deferredAck: true,
  });
  batcher.onBatch(async () => {
    batcher.dispose();
    throw new Error("listener aborted on shutdown");
  });
  batcher.push({
    id: "m-dispose-1",
    world: "web",
    partId: "web:default",
    sender: { id: "u1", name: "User" },
    content: "hello",
    timestamp: Date.now(),
  });
  await expect(batcher.flush()).resolves.toBeDefined();
});
