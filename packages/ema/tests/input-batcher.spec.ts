import { DatabaseSync } from "node:sqlite";
import { expect, it, vi } from "vitest";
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
    queue.push(one);
    queue.push(two);
    queue.push({ ...one, partId: "elsewhere" }); // already received by this World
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

it.each(["posted", "uncertain", "unsent"] as const)("retries only undelivered input when a flush overlaps: %s", async stage => {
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
      if (stage !== "unsent") queue.note(batch, stage);
      throw Error("stream lost");
    });
    queue.push(input("one"));
    await queue.flush();
    if (stage === "unsent") {
      expect(seen).toEqual(["local-id"]);
      await vi.advanceTimersByTimeAsync(250);
    }
    expect(seen).toEqual(stage === "unsent" ? ["local-id", "local-id", "next"] : ["local-id", "next"]);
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
