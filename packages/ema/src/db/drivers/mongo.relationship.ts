import type {
  RelationshipDB,
  RelationshipEventEntity,
  RelationshipStateEntity,
} from "../base";
import type { Mongo } from "../mongo";
import { getNextId, omitMongoId, upsertEntity } from "../mongo/utils";

/** Mongo persistence for person-scoped relationship evidence and state. */
export class MongoRelationshipDB implements RelationshipDB {
  private readonly stateCollection = "relationship_states";
  private readonly eventCollection = "relationship_events";
  readonly collections = [this.stateCollection, this.eventCollection];

  constructor(private readonly mongo: Mongo) {}

  async getRelationshipState(actorId: number, personId: string) {
    const value = await this.mongo
      .getDb()
      .collection<RelationshipStateEntity>(this.stateCollection)
      .findOne({ actorId, personId });
    return value ? omitMongoId(value) : null;
  }

  async upsertRelationshipState(entity: RelationshipStateEntity) {
    const collection = this.mongo
      .getDb()
      .collection<RelationshipStateEntity>(this.stateCollection);
    if (!entity.id) {
      const existing = await collection.findOne({
        actorId: entity.actorId,
        personId: entity.personId,
      });
      if (existing) {
        entity.id = existing.id;
        entity.createdAt = existing.createdAt;
      }
    }
    return upsertEntity(this.mongo, this.stateCollection, entity);
  }

  async appendRelationshipEvent(entity: RelationshipEventEntity) {
    const collection = this.mongo
      .getDb()
      .collection<RelationshipEventEntity>(this.eventCollection);
    const existing = await collection.findOne({
      actorId: entity.actorId,
      idempotencyKey: entity.idempotencyKey,
    });
    if (existing?.id) return existing.id;
    const stored = {
      ...entity,
      id: await getNextId(this.mongo, this.eventCollection),
      createdAt: entity.createdAt ?? Date.now(),
    };
    try {
      await collection.insertOne(stored);
      return stored.id;
    } catch (error) {
      const raced = await collection.findOne({
        actorId: entity.actorId,
        idempotencyKey: entity.idempotencyKey,
      });
      if (raced?.id) return raced.id;
      throw error;
    }
  }

  async listRelationshipEvents(req: {
    actorId: number;
    personId: string;
    limit?: number;
  }) {
    return (
      await this.mongo
        .getDb()
        .collection<RelationshipEventEntity>(this.eventCollection)
        .find({ actorId: req.actorId, personId: req.personId })
        .sort({ occurredAt: -1 })
        .limit(Math.max(1, Math.min(100, req.limit ?? 20)))
        .toArray()
    ).map(omitMongoId);
  }

  async deleteActorRelationshipData(actorId: number) {
    const [states, events] = await Promise.all([
      this.mongo
        .getDb()
        .collection(this.stateCollection)
        .deleteMany({ actorId }),
      this.mongo
        .getDb()
        .collection(this.eventCollection)
        .deleteMany({ actorId }),
    ]);
    return states.deletedCount + events.deletedCount;
  }

  async createIndices() {
    const state = this.mongo
      .getDb()
      .collection<RelationshipStateEntity>(this.stateCollection);
    const event = this.mongo
      .getDb()
      .collection<RelationshipEventEntity>(this.eventCollection);
    await state.createIndex({ id: 1 }, { unique: true });
    await state.createIndex({ actorId: 1, personId: 1 }, { unique: true });
    await event.createIndex({ id: 1 }, { unique: true });
    await event.createIndex({ actorId: 1, personId: 1, occurredAt: -1 });
    await event.createIndex(
      { actorId: 1, idempotencyKey: 1 },
      { unique: true },
    );
  }
}
