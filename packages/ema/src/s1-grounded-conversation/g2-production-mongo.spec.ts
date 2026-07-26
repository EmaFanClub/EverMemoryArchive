import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MongoClient } from "mongodb";
import { MongoMemoryServer } from "mongodb-memory-server";
import {
  G2_PRODUCTION_COLLECTIONS,
  G2_PRODUCTION_CONTROL_ID,
  MongoG2ProductionStore,
} from "./g2-production.js";
let mongo: MongoMemoryServer,
  client: MongoClient,
  store: MongoG2ProductionStore;
const consent = {
  ownerId: 1,
  actorId: 1,
  realmId: "r",
  worldId: "w",
  authorityEpoch: 1,
  privacyRevision: 1,
  bindingRevision: 1,
  bindingToken: "binding",
  consented: true,
};
beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  client = new MongoClient(mongo.getUri());
  await client.connect();
  store = new MongoG2ProductionStore(client.db("g2"));
}, 120000);
afterAll(async () => {
  await client?.close();
  await mongo?.stop();
});
describe("Mongo G2 controls", () => {
  it("is dry-run/idempotent and starts fail closed", async () => {
    expect(await store.migrate()).toMatchObject({ dryRun: true });
    expect(await client.db("g2").listCollections().toArray()).toHaveLength(0);
    await store.migrate({ apply: true });
    await store.migrate({ apply: true });
    const control = await client
      .db("g2")
      .collection(G2_PRODUCTION_COLLECTIONS.controls)
      .findOne({ id: G2_PRODUCTION_CONTROL_ID });
    expect(control).toMatchObject({
      enabled: false,
      modelPaused: true,
      actorAllowlist: [],
      dailyAttemptLimit: 0,
      globalAttemptLimit: 0,
    });
  });
  it("persists restart controls and atomically admits one concurrent task", async () => {
    await store.setConsent(consent);
    await client
      .db("g2")
      .collection(G2_PRODUCTION_COLLECTIONS.controls)
      .updateOne(
        { id: G2_PRODUCTION_CONTROL_ID },
        {
          $set: {
            enabled: true,
            modelPaused: false,
            actorAllowlist: [1],
            dailyAttemptLimit: 1,
            globalAttemptLimit: 1,
            perTaskAttemptLimit: 1,
            requestMaxOutputTokens: 128,
          },
        },
      );
    const restarted = new MongoG2ProductionStore(client.db("g2"));
    const results = await Promise.all(
      Array.from({ length: 12 }, () =>
        restarted.reserve(
          {
            ownerId: 1,
            actorId: 1,
            clickId: crypto.randomUUID(),
            surface: "webui",
          },
          "event",
          Date.now(),
        ),
      ),
    );
    expect(results.filter(Boolean)).toHaveLength(1);
    const one = results.find(Boolean)!;
    await restarted.setConsent({ ...consent, consented: false });
    await expect(
      restarted.beginAttempt(one.taskKey, one.consentRevision, Date.now()),
    ).resolves.toBe(false);
  });
  it("fails closed when legacy control fields are missing", async () => {
    await client
      .db("g2")
      .collection(G2_PRODUCTION_COLLECTIONS.controls)
      .replaceOne(
        { id: G2_PRODUCTION_CONTROL_ID },
        { id: G2_PRODUCTION_CONTROL_ID, schemaVersion: 1 },
      );
    await expect(
      store.peek({ ownerId: 1, actorId: 1, clickId: "x", surface: "webui" }),
    ).resolves.toBeNull();
  });
});
