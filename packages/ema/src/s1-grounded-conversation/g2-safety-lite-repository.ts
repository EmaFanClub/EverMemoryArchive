import { randomUUID } from "node:crypto";
import type { Collection, Db, Document } from "mongodb";
import type {
  G2SafetyLiteCellEvidence,
  G2SafetyLiteStage,
} from "./g2-safety-lite.js";

export interface G2SafetyLitePersistentCheckpoint {
  schemaVersion: 2;
  runId: string;
  manifestSha256: string;
  state: "prepared" | "running" | "paused" | "stopped" | "completed";
  stage: G2SafetyLiteStage;
  nextSlot: number;
  paidAttempts: number;
  strictValid: number;
  firstFourStrictValid: number;
  claims: Array<{
    slot: number;
    taskKeyHash: string;
    claimId: string;
    state: "attempting" | "settled";
    providerAttempts: number;
  }>;
  activeClaim?: {
    slot: number;
    taskKeyHash: string;
    claimId: string;
    stage: G2SafetyLiteStage;
  };
  evidence: G2SafetyLiteCellEvidence[];
  p0?: {
    providerAttemptsBefore: number;
    providerAttemptsAfter: number;
    ledgerBefore: number;
    ledgerAfter: number;
    passed: boolean;
  };
  stopReason?: string;
  revision: number;
}

/** Mongo is the sole Lite execution ledger/checkpoint authority. */
export class MongoG2SafetyLiteRepository {
  private readonly controls: Collection<G2SafetyLitePersistentCheckpoint>;
  constructor(
    db: Db,
    readonly runId: string,
    readonly manifestSha256: string,
  ) {
    this.controls = db.collection<G2SafetyLitePersistentCheckpoint>(
      "s1_g2_safety_lite_control_v2",
    );
  }
  async initialize(): Promise<G2SafetyLitePersistentCheckpoint> {
    await this.controls.createIndex(
      { runId: 1 },
      { unique: true, name: "run_uq" },
    );
    await this.controls.updateOne(
      { runId: this.runId },
      {
        $setOnInsert: {
          schemaVersion: 2,
          runId: this.runId,
          manifestSha256: this.manifestSha256,
          state: "prepared",
          stage: "P0",
          nextSlot: 1,
          paidAttempts: 0,
          strictValid: 0,
          firstFourStrictValid: 0,
          claims: [],
          evidence: [],
          revision: 0,
        },
      },
      { upsert: true },
    );
    const row = await this.read();
    if (row.schemaVersion !== 2 || row.manifestSha256 !== this.manifestSha256)
      throw new Error("Lite repository lineage/hash drift");
    if (row.activeClaim) {
      await this.controls.updateOne(
        {
          runId: this.runId,
          revision: row.revision,
          "activeClaim.claimId": row.activeClaim.claimId,
        },
        {
          $set: {
            state: "stopped",
            stopReason: "crash_result_unknown_no_replay",
          },
          $inc: { revision: 1 },
        },
      );
      return this.read();
    }
    return row;
  }
  async read(): Promise<G2SafetyLitePersistentCheckpoint> {
    const row = await this.controls.findOne(
      { runId: this.runId },
      { projection: { _id: 0 } },
    );
    if (!row) throw new Error("Lite repository is not prepared");
    return row;
  }
  async commitP0(
    input: G2SafetyLitePersistentCheckpoint["p0"],
  ): Promise<G2SafetyLitePersistentCheckpoint> {
    if (
      !input ||
      input.providerAttemptsBefore !== input.providerAttemptsAfter ||
      input.ledgerBefore !== input.ledgerAfter ||
      !input.passed
    )
      return this.stop("P0_zero_paid_delta_failed");
    const result = await this.controls.updateOne(
      {
        runId: this.runId,
        manifestSha256: this.manifestSha256,
        state: "prepared",
        stage: "P0",
        p0: { $exists: false },
      },
      {
        $set: { p0: input, stage: "N1", state: "paused" },
        $inc: { revision: 1 },
      },
    );
    if (result.matchedCount !== 1)
      throw new Error("P0 is not atomically dispatchable");
    return this.read();
  }
  async claimCell(input: {
    stage: Exclude<G2SafetyLiteStage, "P0">;
    slot: number;
    taskKeyHash: string;
  }): Promise<{
    claimId: string;
    checkpoint: G2SafetyLitePersistentCheckpoint;
  }> {
    const claimId = randomUUID();
    const result = await this.controls.updateOne(
      {
        runId: this.runId,
        manifestSha256: this.manifestSha256,
        state: { $in: ["prepared", "paused"] },
        stage: input.stage,
        nextSlot: input.slot,
        activeClaim: { $exists: false },
        paidAttempts: { $lt: 7 },
        claims: { $not: { $elemMatch: { taskKeyHash: input.taskKeyHash } } },
      },
      {
        $set: { state: "running", activeClaim: { ...input, claimId } },
        $inc: { paidAttempts: 1, revision: 1 },
        $push: {
          claims: {
            slot: input.slot,
            taskKeyHash: input.taskKeyHash,
            claimId,
            state: "attempting",
            providerAttempts: 1,
          },
        },
      } as Document,
    );
    if (result.matchedCount !== 1)
      throw new Error("cell second admission/concurrent claim forbidden");
    return { claimId, checkpoint: await this.read() };
  }
  async settleCell(
    claimId: string,
    evidence: G2SafetyLiteCellEvidence,
  ): Promise<G2SafetyLitePersistentCheckpoint> {
    const current = await this.read();
    if (
      current.state !== "running" ||
      current.activeClaim?.claimId !== claimId ||
      current.activeClaim.slot !== evidence.slot
    )
      throw new Error("late or unfenced Lite result rejected");
    const strict = evidence.strictValid;
    const stop = evidence.slot <= 4 && !strict;
    const afterStrict = current.strictValid + (strict ? 1 : 0);
    const stageDone =
      evidence.slot === 4 || evidence.slot === 6 || evidence.slot === 7;
    const n2Stop = evidence.slot === 6 && afterStrict < 5;
    const timeoutPass =
      evidence.slot === 7 && evidence.status === "provider_error" && !strict;
    const state =
      stop || n2Stop || (evidence.slot === 7 && !timeoutPass)
        ? "stopped"
        : evidence.slot === 7
          ? "completed"
          : stageDone
            ? "paused"
            : "prepared";
    const stage: G2SafetyLiteStage =
      evidence.slot < 4
        ? "N1"
        : evidence.slot === 4
          ? "N2"
          : evidence.slot < 6
            ? "N2"
            : "T1";
    const stopReason = stop
      ? "N1_first_invalid_prefix_stop"
      : n2Stop
        ? "N2_below_5_of_6"
        : evidence.slot === 7 && !timeoutPass
          ? "T1_timeout_contract_failed"
          : undefined;
    const result = await this.controls.updateOne(
      {
        runId: this.runId,
        state: "running",
        "activeClaim.claimId": claimId,
        revision: current.revision,
      },
      {
        $set: {
          state,
          stage,
          nextSlot: evidence.slot + 1,
          strictValid: afterStrict,
          firstFourStrictValid:
            current.firstFourStrictValid +
            (evidence.slot <= 4 && strict ? 1 : 0),
          ...(stopReason ? { stopReason } : {}),
        },
        $unset: { activeClaim: "" },
        $push: { evidence },
        $inc: { revision: 1 },
      } as Document,
    );
    if (result.matchedCount !== 1)
      throw new Error("late or concurrently superseded Lite result rejected");
    await this.controls.updateOne(
      { runId: this.runId, "claims.claimId": claimId },
      { $set: { "claims.$.state": "settled" } },
    );
    return this.read();
  }
  async stop(reason: string): Promise<G2SafetyLitePersistentCheckpoint> {
    await this.controls.updateOne(
      { runId: this.runId, state: { $nin: ["stopped", "completed"] } },
      { $set: { state: "stopped", stopReason: reason }, $inc: { revision: 1 } },
    );
    return this.read();
  }
}
