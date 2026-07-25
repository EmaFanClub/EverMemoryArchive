import { expect, test, describe, beforeEach, afterEach } from "vitest";
import { createMongo, MongoConversationMessageDB } from "../..";
import type { ConversationMessageEntity, Mongo } from "../..";

describe("MongoConversationMessageDB with in-memory MongoDB", () => {
  let mongo: Mongo;
  let db: MongoConversationMessageDB;

  beforeEach(async () => {
    mongo = await createMongo("", "test", "memory");
    await mongo.connect();
    db = new MongoConversationMessageDB(mongo);
  });

  afterEach(async () => {
    await mongo.close();
  });

  test("should list empty messages initially", async () => {
    const messages = await db.listConversationMessages({});
    expect(messages).toEqual([]);
  });

  test("should add a user conversation message", async () => {
    const createdAt = Date.now();
    const stored = await db.addConversationMessage({
      conversationId: 1,
      actorId: 1,
      message: {
        kind: "user",
        uid: "user-1",
        name: "alice",
        contents: [{ type: "text", text: "Hello" }],
      },
      createdAt,
    });

    expect(stored.id).toBe(1);
    expect(stored.msgId).toBe(1);
    const retrievedMessage = await db.getConversationMessage(1);
    expect(retrievedMessage).toEqual(stored);
  });

  test("should persist actor inner thought separately", async () => {
    const stored = await db.addConversationMessage({
      conversationId: 1,
      actorId: 1,
      message: {
        kind: "actor",
        name: "EMA",
        contents: [{ type: "text", text: "Hi there!" }],
        think: "Keep the tone warm and friendly.",
      },
      createdAt: Date.now(),
    });

    const retrievedMessage = await db.getConversationMessage(1);
    expect(retrievedMessage).toEqual(stored);
  });

  test("should assign actor-scoped msgIds sequentially", async () => {
    const first = await db.addConversationMessage({
      conversationId: 1,
      actorId: 1,
      message: {
        kind: "user",
        uid: "user-1",
        name: "alice",
        contents: [{ type: "text", text: "Hello" }],
      },
      createdAt: Date.now(),
    });
    const second = await db.addConversationMessage({
      conversationId: 2,
      actorId: 1,
      message: {
        kind: "actor",
        name: "EMA",
        contents: [{ type: "text", text: "Hi there!" }],
      },
      createdAt: Date.now(),
    });
    const third = await db.addConversationMessage({
      conversationId: 2,
      actorId: 2,
      message: {
        kind: "user",
        uid: "user-2",
        name: "bob",
        contents: [{ type: "text", text: "How are you?" }],
      },
      createdAt: Date.now(),
    });

    expect(first.msgId).toBe(1);
    expect(second.msgId).toBe(2);
    expect(third.msgId).toBe(1);
  });

  test("should delete a conversation message", async () => {
    await db.addConversationMessage({
      conversationId: 1,
      actorId: 1,
      message: {
        kind: "user",
        uid: "user-1",
        name: "alice",
        contents: [{ type: "text", text: "Hello" }],
      },
      createdAt: Date.now(),
    });
    const deleted = await db.deleteConversationMessage(1);
    expect(deleted).toBe(true);

    const retrievedMessage = await db.getConversationMessage(1);
    expect(retrievedMessage).toBeNull();
  });

  test("should delete conversation messages by actorId", async () => {
    const actorMessage = await db.addConversationMessage({
      conversationId: 1,
      actorId: 1,
      message: {
        kind: "user",
        uid: "user-1",
        name: "alice",
        contents: [{ type: "text", text: "actor 1" }],
      },
      createdAt: Date.now(),
    });
    await db.addConversationMessage({
      conversationId: 2,
      actorId: 1,
      message: {
        kind: "actor",
        name: "EMA",
        contents: [{ type: "text", text: "actor 1 reply" }],
      },
      createdAt: Date.now(),
    });
    const otherActorMessage = await db.addConversationMessage({
      conversationId: 3,
      actorId: 2,
      message: {
        kind: "user",
        uid: "user-2",
        name: "bob",
        contents: [{ type: "text", text: "actor 2" }],
      },
      createdAt: Date.now(),
    });

    const deleted = await db.deleteConversationMessagesByActorId(1);

    expect(deleted).toBe(2);
    expect(await db.getConversationMessage(actorMessage.id)).toBeNull();
    expect(await db.listConversationMessages({})).toEqual([otherActorMessage]);
  });

  test("should delete conversation messages by conversationId", async () => {
    const conversationMessage = await db.addConversationMessage({
      conversationId: 1,
      actorId: 1,
      message: {
        kind: "user",
        uid: "user-1",
        name: "alice",
        contents: [{ type: "text", text: "conversation 1" }],
      },
      createdAt: Date.now(),
    });
    const otherConversationMessage = await db.addConversationMessage({
      conversationId: 2,
      actorId: 1,
      message: {
        kind: "actor",
        name: "EMA",
        contents: [{ type: "text", text: "conversation 2" }],
      },
      createdAt: Date.now(),
    });

    const deleted = await db.deleteConversationMessagesByConversationId(1);

    expect(deleted).toBe(1);
    expect(await db.getConversationMessage(conversationMessage.id)).toBeNull();
    expect(await db.listConversationMessages({})).toEqual([
      otherConversationMessage,
    ]);
  });

  test("should update channelMessageId by conversationId and msgId", async () => {
    const stored = await db.addConversationMessage({
      conversationId: 1,
      actorId: 1,
      channelMessageId: "temp:1",
      message: {
        kind: "actor",
        name: "EMA",
        contents: [{ type: "text", text: "Hi there!" }],
      },
      createdAt: Date.now(),
      msgId: 1,
    });

    const updated = await db.updateConversationMessageChannelMessageId(
      1,
      1,
      "99887766",
    );
    expect(updated).toBe(true);

    const row = await db.getConversationMessage(stored.id);
    expect(row?.channelMessageId).toBe("99887766");
  });

  test("should filter messages by buffered state", async () => {
    const legacy = await db.addConversationMessage({
      conversationId: 1,
      actorId: 1,
      message: {
        kind: "user",
        uid: "user-1",
        name: "alice",
        contents: [{ type: "text", text: "legacy" }],
      },
      createdAt: Date.now(),
    });
    const pending = await db.addConversationMessage({
      conversationId: 1,
      actorId: 1,
      buffered: false,
      message: {
        kind: "user",
        uid: "user-1",
        name: "alice",
        contents: [{ type: "text", text: "pending" }],
      },
      createdAt: Date.now(),
    });
    const buffered = await db.addConversationMessage({
      conversationId: 1,
      actorId: 1,
      buffered: true,
      message: {
        kind: "actor",
        name: "EMA",
        contents: [{ type: "text", text: "done" }],
      },
      createdAt: Date.now(),
    });

    const visible = await db.listConversationMessages({
      conversationId: 1,
      buffered: true,
      sort: "asc",
    });
    expect(visible).toEqual([legacy, buffered]);

    const hidden = await db.listConversationMessages({
      conversationId: 1,
      buffered: false,
      sort: "asc",
    });
    expect(hidden).toEqual([pending]);

    expect(await db.countConversationMessages(1, true)).toBe(2);
    expect(await db.countConversationMessages(1, false)).toBe(1);
  });

  test("should mark selected messages as buffered", async () => {
    const first = await db.addConversationMessage({
      conversationId: 1,
      actorId: 1,
      buffered: false,
      message: {
        kind: "user",
        uid: "user-1",
        name: "alice",
        contents: [{ type: "text", text: "first" }],
      },
      createdAt: Date.now(),
    });
    const second = await db.addConversationMessage({
      conversationId: 1,
      actorId: 1,
      buffered: false,
      message: {
        kind: "user",
        uid: "user-1",
        name: "alice",
        contents: [{ type: "text", text: "second" }],
      },
      createdAt: Date.now(),
    });

    const updated = await db.markConversationMessagesBuffered(1, [
      second.msgId,
    ]);
    expect(updated).toBe(1);

    const visible = await db.listConversationMessages({
      conversationId: 1,
      buffered: true,
      sort: "asc",
    });
    expect(visible).toEqual([
      { ...second, buffered: true, activityTarget: true },
    ]);

    const pending = await db.listConversationMessages({
      conversationId: 1,
      buffered: false,
      sort: "asc",
    });
    expect(pending).toEqual([first]);
  });

  test("should mark buffered messages as non-activity targets", async () => {
    const stored = await db.addConversationMessage({
      conversationId: 1,
      actorId: 1,
      buffered: false,
      message: {
        kind: "user",
        uid: "user-1",
        name: "alice",
        contents: [{ type: "text", text: "background" }],
      },
      createdAt: Date.now(),
    });

    const updated = await db.markConversationMessagesBuffered(
      1,
      [stored.msgId],
      false,
    );
    expect(updated).toBe(1);

    const visible = await db.listConversationMessages({
      conversationId: 1,
      buffered: true,
      sort: "asc",
    });
    expect(visible).toEqual([
      { ...stored, buffered: true, activityTarget: false },
    ]);
  });

  test("should mark selected messages as activity processed", async () => {
    const first = await db.addConversationMessage({
      conversationId: 1,
      actorId: 1,
      buffered: true,
      message: {
        kind: "user",
        uid: "user-1",
        name: "alice",
        contents: [{ type: "text", text: "first" }],
      },
      createdAt: Date.now(),
    });
    const second = await db.addConversationMessage({
      conversationId: 1,
      actorId: 1,
      buffered: true,
      message: {
        kind: "actor",
        name: "EMA",
        contents: [{ type: "text", text: "second" }],
      },
      createdAt: Date.now(),
    });
    const background = await db.addConversationMessage({
      conversationId: 1,
      actorId: 1,
      buffered: true,
      activityTarget: false,
      message: {
        kind: "user",
        uid: "user-1",
        name: "alice",
        contents: [{ type: "text", text: "background" }],
      },
      createdAt: Date.now(),
    });

    const processedAt = Date.now();
    const updated = await db.markConversationMessagesActivityProcessed(
      1,
      [first.msgId, second.msgId, background.msgId],
      processedAt,
    );
    expect(updated).toBe(2);

    const firstRow = await db.getConversationMessage(first.id);
    const secondRow = await db.getConversationMessage(second.id);
    const backgroundRow = await db.getConversationMessage(background.id);
    expect(firstRow?.activityProcessedAt).toBe(processedAt);
    expect(secondRow?.activityProcessedAt).toBe(processedAt);
    expect(backgroundRow?.activityProcessedAt).toBeUndefined();
  });

  test("should list messages filtered by conversationId", async () => {
    const msg1 = await db.addConversationMessage({
      conversationId: 1,
      actorId: 1,
      message: {
        kind: "user",
        uid: "user-1",
        name: "alice",
        contents: [{ type: "text", text: "Hello" }],
      },
      createdAt: Date.now(),
    });
    const msg2 = await db.addConversationMessage({
      conversationId: 1,
      actorId: 1,
      message: {
        kind: "actor",
        name: "EMA",
        contents: [{ type: "text", text: "Hi there!" }],
      },
      createdAt: Date.now(),
    });
    await db.addConversationMessage({
      conversationId: 2,
      actorId: 1,
      message: {
        kind: "user",
        uid: "qq-654321",
        name: "Alice",
        contents: [{ type: "text", text: "How are you?" }],
      },
      createdAt: Date.now(),
    });

    const messages = await db.listConversationMessages({
      conversationId: 1,
    });
    expect(messages).toHaveLength(2);
    expect(messages).toContainEqual(msg1);
    expect(messages).toContainEqual(msg2);
  });

  test("should list messages filtered by actor-scoped msgIds", async () => {
    const msg1 = await db.addConversationMessage({
      conversationId: 1,
      actorId: 1,
      message: {
        kind: "user",
        uid: "user-1",
        name: "alice",
        contents: [{ type: "text", text: "Hello" }],
      },
      createdAt: Date.now(),
    });
    const msg2 = await db.addConversationMessage({
      conversationId: 1,
      actorId: 1,
      message: {
        kind: "actor",
        name: "EMA",
        contents: [{ type: "text", text: "Hi there!" }],
      },
      createdAt: Date.now(),
    });
    await db.addConversationMessage({
      conversationId: 2,
      actorId: 2,
      message: {
        kind: "user",
        uid: "user-2",
        name: "bob",
        contents: [{ type: "text", text: "Another actor" }],
      },
      createdAt: Date.now(),
    });

    const messages = await db.listConversationMessages({
      actorId: 1,
      msgIds: [msg2.msgId, msg1.msgId],
      sort: "asc",
    });
    expect(messages).toHaveLength(2);
    expect(messages).toContainEqual(msg1);
    expect(messages).toContainEqual(msg2);
  });

  test("should handle CRUD operations in sequence", async () => {
    const stored = await db.addConversationMessage({
      conversationId: 1,
      actorId: 1,
      message: {
        kind: "user",
        uid: "user-1",
        name: "alice",
        contents: [{ type: "text", text: "Hello" }],
      },
      createdAt: Date.now(),
    });

    let message = await db.getConversationMessage(stored.id);
    expect(message).toEqual(stored);

    const deleted = await db.deleteConversationMessage(stored.id);
    expect(deleted).toBe(true);
    message = await db.getConversationMessage(stored.id);
    expect(message).toBeNull();
  });
  test("migrates the exact legacy Inbox index with old/new coexistence idempotently", async () => {
    const collection = mongo
      .getDb()
      .collection<ConversationMessageEntity>("conversation_messages");
    await collection.createIndex(
      { inboxId: 1 },
      { unique: true, sparse: true, name: "inbox_business_commit_unique" },
    );
    await collection.createIndex(
      { inboxId: 1, inboxCommitRole: 1 },
      {
        unique: true,
        name: "inbox_commit_role_unique",
        partialFilterExpression: {
          inboxId: { $type: "string" },
          inboxCommitRole: { $type: "string" },
        },
      },
    );
    await collection.insertMany([
      {
        id: 900,
        actorId: 1,
        conversationId: 1,
        msgId: 900,
        inboxId: "legacy-no-role",
        message: { kind: "user", uid: "u", name: "U", contents: [] },
      },
      {
        id: 901,
        actorId: 1,
        conversationId: 1,
        msgId: 901,
        message: { kind: "user", uid: "u", name: "U", contents: [] },
      },
    ] as never);

    await Promise.all([db.createIndices(), db.createIndices()]);
    await db.createIndices();

    const indexes = await collection.listIndexes().toArray();
    expect(
      indexes.some((index) => index.name === "inbox_business_commit_unique"),
    ).toBe(false);
    expect(
      indexes.some((index) => index.name === "inbox_commit_role_unique"),
    ).toBe(true);
    await expect(collection.countDocuments({})).resolves.toBe(2);
    await db.addConversationMessage({
      conversationId: 1,
      actorId: 1,
      inboxId: "shared",
      inboxCommitRole: "input",
      message: { kind: "user", uid: "u", name: "U", contents: [] },
    });
    await db.addConversationMessage({
      conversationId: 1,
      actorId: 1,
      inboxId: "shared",
      inboxCommitRole: "outcome",
      message: { kind: "actor", name: "EMA", contents: [] },
    });
  });

  test("Inbox index migration fails closed on conflicting rows without changing data", async () => {
    const collection = mongo
      .getDb()
      .collection<ConversationMessageEntity>("conversation_messages");
    await collection.insertMany([
      {
        id: 910,
        actorId: 1,
        conversationId: 1,
        msgId: 910,
        inboxId: "conflict-a",
        inboxCommitRole: "outcome",
        message: { kind: "actor", name: "EMA", contents: [] },
      },
      {
        id: 911,
        actorId: 1,
        conversationId: 1,
        msgId: 911,
        inboxId: "conflict-a",
        inboxCommitRole: "outcome",
        message: {
          kind: "actor",
          name: "EMA",
          contents: [{ type: "text", text: "different" }],
        },
      },
    ] as never);

    await expect(db.createIndices()).rejects.toThrow(
      "INBOX_INDEX_MIGRATION_NEEDS_ATTENTION: conflicting Inbox commit rows",
    );
    const indexes = await collection.listIndexes().toArray();
    expect(
      indexes.some((index) => index.name === "inbox_commit_role_unique"),
    ).toBe(false);
    await expect(collection.countDocuments({})).resolves.toBe(2);
  });

  test("commits one business message per durable inbox id", async () => {
    await db.createIndices();
    const first = await db.addConversationMessage({
      conversationId: 1,
      actorId: 1,
      inboxId: "inbox-business-1",
      inboxCommitRole: "outcome",
      message: {
        kind: "actor",
        name: "EMA",
        contents: [{ type: "text", text: "first" }],
      },
      createdAt: 10,
      msgId: 101,
    });
    const duplicate = await db.addConversationMessage({
      conversationId: 1,
      actorId: 1,
      inboxId: "inbox-business-1",
      inboxCommitRole: "outcome",
      message: {
        kind: "actor",
        name: "EMA",
        contents: [{ type: "text", text: "first" }],
      },
      createdAt: 20,
      msgId: 102,
    });
    const input = await db.addConversationMessage({
      conversationId: 1,
      actorId: 1,
      inboxId: "inbox-business-1",
      inboxCommitRole: "input",
      message: {
        kind: "user",
        uid: "u",
        name: "U",
        contents: [{ type: "text", text: "question" }],
      },
      createdAt: 5,
      msgId: 100,
    });
    expect(input.message.kind).toBe("user");
    expect(duplicate.id).toBe(first.id);
    expect(duplicate.msgId).toBe(101);
    expect(
      (await db.listConversationMessages({ conversationId: 1 })).filter(
        (item) => item.inboxId === "inbox-business-1",
      ),
    ).toHaveLength(2);

    await expect(
      db.addConversationMessage({
        conversationId: 1,
        actorId: 1,
        inboxId: "inbox-business-1",
        inboxCommitRole: "outcome",
        message: {
          kind: "actor",
          name: "EMA",
          contents: [{ type: "text", text: "conflicting outcome" }],
        },
      }),
    ).rejects.toThrow("INBOX_BUSINESS_COMMIT_CONFLICT");
  });

  test("concurrent identical outcome commits resolve to one row", async () => {
    await db.createIndices();
    const commit = () =>
      db.addConversationMessage({
        conversationId: 1,
        actorId: 1,
        inboxId: "inbox-concurrent-1",
        inboxCommitRole: "outcome",
        message: {
          kind: "actor" as const,
          name: "EMA",
          contents: [{ type: "text" as const, text: "same" }],
        },
      });
    const results = await Promise.all(Array.from({ length: 10 }, commit));
    expect(new Set(results.map((item) => item.id))).toHaveLength(1);
    expect(
      (await db.listConversationMessages({ conversationId: 1 })).filter(
        (item) => item.inboxId === "inbox-concurrent-1",
      ),
    ).toHaveLength(1);
  });
});
