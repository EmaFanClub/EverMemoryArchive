import type { CharacterBlueprintRevisionEntity, CharacterDB } from "../base";
import type { Mongo } from "../mongo";
import { getNextId, omitMongoId } from "../mongo/utils";

/** Mongo persistence for immutable compiled character revisions. */
export class MongoCharacterDB implements CharacterDB {
  private readonly $cn = "character_blueprint_revisions";
  readonly collections = [this.$cn];

  constructor(private readonly mongo: Mongo) {}

  async getRevision(actorId: number, revisionId: string) {
    const value = await this.mongo
      .getDb()
      .collection<CharacterBlueprintRevisionEntity>(this.$cn)
      .findOne({ actorId, revisionId });
    return value ? omitMongoId(value) : null;
  }

  async getLatestPublishedRevision(actorId: number) {
    const value = await this.mongo
      .getDb()
      .collection<CharacterBlueprintRevisionEntity>(this.$cn)
      .find({ actorId, status: "published" })
      .sort({ publishedAt: -1, createdAt: -1 })
      .limit(1)
      .next();
    return value ? omitMongoId(value) : null;
  }

  async listRevisions(actorId: number) {
    return (
      await this.mongo
        .getDb()
        .collection<CharacterBlueprintRevisionEntity>(this.$cn)
        .find({ actorId })
        .sort({ createdAt: 1 })
        .toArray()
    ).map(omitMongoId);
  }

  async createRevision(entity: CharacterBlueprintRevisionEntity) {
    const collection = this.mongo
      .getDb()
      .collection<CharacterBlueprintRevisionEntity>(this.$cn);
    const existing = await collection.findOne({
      actorId: entity.actorId,
      revisionId: entity.revisionId,
    });
    if (existing?.id) return existing.id;
    const now = Date.now();
    const stored = {
      ...entity,
      id: await getNextId(this.mongo, this.$cn),
      createdAt: entity.createdAt ?? now,
      ...(entity.status === "published"
        ? { publishedAt: entity.publishedAt ?? now }
        : {}),
    };
    try {
      await collection.insertOne(stored);
      return stored.id;
    } catch (error) {
      const raced = await collection.findOne({
        actorId: entity.actorId,
        revisionId: entity.revisionId,
      });
      if (raced?.id) return raced.id;
      throw error;
    }
  }

  async invalidateRevision(actorId: number, revisionId: string) {
    const result = await this.mongo
      .getDb()
      .collection<CharacterBlueprintRevisionEntity>(this.$cn)
      .updateOne(
        { actorId, revisionId },
        { $set: { status: "invalid" as const } },
      );
    return result.matchedCount > 0;
  }

  async createIndices() {
    const collection = this.mongo
      .getDb()
      .collection<CharacterBlueprintRevisionEntity>(this.$cn);
    await collection.createIndex({ id: 1 }, { unique: true });
    await collection.createIndex(
      { actorId: 1, revisionId: 1 },
      { unique: true },
    );
    await collection.createIndex({ actorId: 1, status: 1, publishedAt: -1 });
  }
}
