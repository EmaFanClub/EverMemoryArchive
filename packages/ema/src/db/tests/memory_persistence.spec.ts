import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, test } from "vitest";

import { createMongo } from "../mongo";

describe("MemoryMongo persistence", () => {
  test("keeps development data when recreated with the same dbPath", async () => {
    const dbPath = await mkdtemp(path.join(tmpdir(), "ema-mongodb-"));
    const first = await createMongo("", "ema", "memory", dbPath);
    await first.connect();
    await first
      .getDb()
      .collection("actors")
      .insertOne({ id: 42, name: "Persistent Ema" });
    await first.close();

    const second = await createMongo("", "ema", "memory", dbPath);
    await second.connect();
    try {
      await expect(
        second.getDb().collection("actors").findOne({ id: 42 }),
      ).resolves.toMatchObject({ name: "Persistent Ema" });
    } finally {
      await second.close();
    }
  });
});
