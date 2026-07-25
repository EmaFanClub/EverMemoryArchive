import type { EmbeddingConfig } from "../../config";
import { Logger } from "../../shared/logger";
import type {
  CreatedField,
  LongTermMemoryDB,
  LongTermMemoryEntity,
  ListLongTermMemoriesRequest,
  SearchLongTermMemoriesRequest,
  VectorIndexStatus,
} from "../base";
import type { LanceMemoryVectorIndex } from "./lance.long_term_memory";
import type { MongoLongTermMemoryDB } from "./mongo.long_term_memory";

/**
 * Long-term memory facade backed by MongoDB documents and a LanceDB vector index.
 */
export class CompositeLongTermMemoryDB implements LongTermMemoryDB {
  readonly collections: string[];
  private readonly logger = Logger.create({
    name: "long_term_memory",
    outputs: [
      { type: "console", level: "warn" },
      { type: "file", level: "debug" },
    ],
  });

  constructor(
    private readonly store: MongoLongTermMemoryDB,
    private readonly vectorIndex: LanceMemoryVectorIndex,
  ) {
    this.collections = store.collections;
  }

  createIndices(): Promise<void> {
    return this.store.createIndices();
  }

  listLongTermMemories(
    req: ListLongTermMemoriesRequest,
  ): Promise<LongTermMemoryEntity[]> {
    return this.store.listLongTermMemories(req);
  }

  async appendLongTermMemory(entity: LongTermMemoryEntity): Promise<number> {
    const id = await this.store.appendLongTermMemory(entity);
    if (this.vectorIndex.getVectorIndexStatus().state !== "ready") {
      if (entity.remediationNaturalKey) {
        throw new Error(
          "Long-term remediation was committed to Mongo but the vector index is not ready; repair the index and retry the same natural key.",
        );
      }
      return id;
    }

    try {
      await this.vectorIndex.indexLongTermMemory({ ...entity, id });
    } catch (error) {
      this.logger.warn("Failed to index appended long term memory", {
        id,
        error: error instanceof Error ? error.message : String(error),
      });
      if (entity.remediationNaturalKey) throw error;
    }
    return id;
  }

  async deleteLongTermMemory(id: number): Promise<boolean> {
    const deleted = await this.store.deleteLongTermMemory(id);
    if (!deleted) {
      return false;
    }
    try {
      await this.vectorIndex.deleteLongTermMemory(id);
    } catch (error) {
      this.logger.warn("Failed to delete long term memory vector index row", {
        id,
        error: error instanceof Error ? error.message : String(error),
      });
    }
    return true;
  }

  async deleteLongTermMemoriesByActorId(actorId: number): Promise<number> {
    const deleted = await this.store.deleteLongTermMemoriesByActorId(actorId);
    try {
      await this.vectorIndex.deleteLongTermMemoriesByActorId(actorId);
    } catch (error) {
      this.logger.warn("Failed to delete actor long term memory vector rows", {
        actorId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
    return deleted;
  }

  async searchLongTermMemories(
    req: SearchLongTermMemoriesRequest,
  ): Promise<(LongTermMemoryEntity & CreatedField)[]> {
    if (this.vectorIndex.getVectorIndexStatus().state !== "ready") {
      return [];
    }

    try {
      return await this.vectorIndex.searchLongTermMemories(req);
    } catch (error) {
      this.logger.warn("Failed to search long term memory vector index", {
        error: error instanceof Error ? error.message : String(error),
      });
      return [];
    }
  }

  async ensureVectorIndex(config: EmbeddingConfig): Promise<VectorIndexStatus> {
    const memories = await this.store.listLongTermMemories({});
    return await this.vectorIndex.ensureVectorIndex(config, memories);
  }

  getVectorIndexStatus(): VectorIndexStatus {
    return this.vectorIndex.getVectorIndexStatus();
  }
}
