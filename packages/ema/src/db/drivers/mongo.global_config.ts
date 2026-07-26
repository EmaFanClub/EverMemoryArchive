import type { Document } from "mongodb";
import type { GlobalConfigDB, GlobalConfigEntity } from "../base";
import type { Mongo } from "../mongo";
import { omitMongoId } from "../mongo/utils";
import {
  normalizeModelExecutionPolicy,
  type ModelExecutionAdmissionStore,
  type ModelExecutionConfig,
  type ModelExecutionPolicy,
  type ModelExecutionSnapshot,
  type ModelExecutionTokenReservation,
  type ModelExecutionUsage,
} from "../../llm/execution_guard";

const GLOBAL_CONFIG_ID = "global";
const ADMISSION_ID = "global";

/** Global config plus a separate, atomically mutated provider-admission document. */
export class MongoGlobalConfigDB implements GlobalConfigDB {
  private readonly $cn = "global_config";
  private readonly $admissionCn = "model_execution_admission";
  collections = [this.$cn, this.$admissionCn];
  readonly modelExecutionAdmission: ModelExecutionAdmissionStore = this;
  constructor(private readonly mongo: Mongo) {}

  async getGlobalConfig(): Promise<GlobalConfigEntity | null> {
    const config = await this.mongo
      .getDb()
      .collection<GlobalConfigEntity>(this.$cn)
      .findOne({ id: GLOBAL_CONFIG_ID });
    return config ? omitMongoId(config) : null;
  }
  async upsertGlobalConfig(entity: GlobalConfigEntity): Promise<void> {
    const collection = this.mongo
      .getDb()
      .collection<GlobalConfigEntity>(this.$cn);
    const now = Date.now();
    await collection.updateOne(
      { id: GLOBAL_CONFIG_ID },
      [
        {
          $set: {
            ...entity,
            id: GLOBAL_CONFIG_ID,
            version: 1,
            createdAt: { $ifNull: ["$createdAt", entity.createdAt ?? now] },
            updatedAt: now,
          },
        },
      ],
      { upsert: true },
    );
  }

  async initializeModelExecution(
    config: ModelExecutionConfig,
  ): Promise<ModelExecutionSnapshot> {
    const policy = normalizeModelExecutionPolicy(config);
    const legacy = config.state;
    await this.admission().updateOne(
      { id: ADMISSION_ID },
      {
        $setOnInsert: {
          id: ADMISSION_ID,
          policy,
          state: {
            attempts: (legacy?.attempts ?? []).map((a, index) => ({
              attemptId: a.attemptId ?? `legacy-${a.at}-${index}`,
              at: a.at,
              ...(a.ok === undefined ? {} : { ok: a.ok }),
            })),
            leases: [],
            consecutiveFailures: legacy?.consecutiveFailures ?? 0,
            ...(legacy?.circuitOpenedAt === undefined
              ? {}
              : { circuitOpenedAt: legacy.circuitOpenedAt }),
            ...(legacy?.circuitOpenUntil === undefined
              ? {}
              : { circuitOpenUntil: legacy.circuitOpenUntil }),
            ...(legacy?.circuitReason
              ? { circuitReason: legacy.circuitReason }
              : {}),
          },
          createdAt: Date.now(),
          updatedAt: Date.now(),
        },
      },
      { upsert: true },
    );
    return await this.getModelExecution();
  }

  async getModelExecution(): Promise<ModelExecutionSnapshot> {
    const [doc] = await this.admission()
      .aggregate([
        { $match: { id: ADMISSION_ID } },
        { $set: { serverNow: { $toLong: "$$NOW" } } },
      ])
      .toArray();
    if (!doc)
      throw new Error(
        "Model execution admission state has not been initialized.",
      );
    return {
      policy: doc.policy,
      state: doc.state,
      serverNow: doc.serverNow,
    } as ModelExecutionSnapshot;
  }

  async updateModelExecutionPolicy(
    patch: Partial<ModelExecutionPolicy>,
  ): Promise<ModelExecutionSnapshot> {
    const allowed: Partial<ModelExecutionPolicy> = {};
    for (const key of [
      "manualPaused",
      "maxConcurrent",
      "windowMs",
      "maxAttemptsPerWindow",
      "leaseMs",
      "consecutiveFailureThreshold",
      "failureRateThreshold",
      "failureRateMinimumAttempts",
      "circuitCooldownMs",
    ] as const) {
      if (patch[key] !== undefined)
        Object.assign(allowed, { [key]: patch[key] });
    }
    const set = Object.fromEntries(
      Object.entries(allowed).map(([k, v]) => [`policy.${k}`, v]),
    );
    const result = await this.admission().findOneAndUpdate(
      { id: ADMISSION_ID },
      {
        $set: { ...set, updatedAt: Date.now() },
        $inc: { "policy.policyVersion": 1 },
      },
      { returnDocument: "after" },
    );
    if (!result)
      throw new Error(
        "Model execution admission state has not been initialized.",
      );
    return {
      policy: result.policy,
      state: result.state,
    } as ModelExecutionSnapshot;
  }

  async tryAcquireModelExecution(
    attemptId: string,
    _now: number,
    reservation?: ModelExecutionTokenReservation,
  ): Promise<boolean> {
    const serverNow: Document = { $toLong: "$$NOW" };
    const filter: Document = {
      id: ADMISSION_ID,
      "policy.manualPaused": false,
      $expr: {
        $and: [
          { $lte: [{ $ifNull: ["$state.circuitOpenUntil", 0] }, serverNow] },
          {
            $lt: [
              {
                $size: {
                  $filter: {
                    input: { $ifNull: ["$state.leases", []] },
                    as: "l",
                    cond: { $gt: ["$$l.expiresAt", serverNow] },
                  },
                },
              },
              "$policy.maxConcurrent",
            ],
          },
          {
            $lt: [
              {
                $size: {
                  $filter: {
                    input: { $ifNull: ["$state.attempts", []] },
                    as: "a",
                    cond: {
                      $gt: [
                        "$$a.at",
                        { $subtract: [serverNow, "$policy.windowMs"] },
                      ],
                    },
                  },
                },
              },
              "$policy.maxAttemptsPerWindow",
            ],
          },
          {
            $eq: [
              {
                $size: {
                  $filter: {
                    input: { $ifNull: ["$state.attempts", []] },
                    as: "a",
                    cond: { $eq: ["$$a.attemptId", attemptId] },
                  },
                },
              },
              0,
            ],
          },
          ...(reservation
            ? [
                {
                  $eq: [
                    {
                      $size: {
                        $filter: {
                          input: { $ifNull: ["$state.attempts", []] },
                          as: "a",
                          cond: {
                            $and: [
                              {
                                $eq: [
                                  "$$a.admission.exitId",
                                  reservation.exitId,
                                ],
                              },
                              {
                                $eq: [
                                  "$$a.admission.naturalKey",
                                  reservation.naturalKey,
                                ],
                              },
                              { $ne: ["$$a.admission.kind", reservation.kind] },
                            ],
                          },
                        },
                      },
                    },
                    0,
                  ],
                },
                {
                  $lt: [
                    {
                      $size: {
                        $filter: {
                          input: { $ifNull: ["$state.attempts", []] },
                          as: "a",
                          cond: {
                            $and: [
                              {
                                $eq: [
                                  "$$a.admission.exitId",
                                  reservation.exitId,
                                ],
                              },
                              {
                                $eq: [
                                  "$$a.admission.naturalKey",
                                  reservation.naturalKey,
                                ],
                              },
                              { $eq: ["$$a.admission.kind", reservation.kind] },
                            ],
                          },
                        },
                      },
                    },
                    reservation.maximumAttempts,
                  ],
                },
                lifetimeTokenCapacity(reservation, "input"),
                lifetimeTokenCapacity(reservation, "output"),
              ]
            : []),
        ],
      },
    };
    const result = await this.admission().updateOne(filter, [
      {
        $set: {
          "state.leases": {
            $concatArrays: [
              {
                $filter: {
                  input: { $ifNull: ["$state.leases", []] },
                  as: "l",
                  cond: { $gt: ["$$l.expiresAt", serverNow] },
                },
              },
              [
                {
                  attemptId,
                  expiresAt: { $add: [serverNow, "$policy.leaseMs"] },
                },
              ],
            ],
          },
          "state.attempts": {
            $concatArrays: [
              { $ifNull: ["$state.attempts", []] },
              [
                {
                  attemptId,
                  at: serverNow,
                  ...(reservation ? { admission: reservation } : {}),
                },
              ],
            ],
          },
          "state.circuitOpenedAt": "$$REMOVE",
          "state.circuitOpenUntil": "$$REMOVE",
          "state.circuitReason": "$$REMOVE",
          updatedAt: serverNow,
        },
      },
    ]);
    return result.modifiedCount === 1;
  }

  async renewModelExecution(attemptId: string, _now: number): Promise<boolean> {
    const serverNow: Document = { $toLong: "$$NOW" };
    const result = await this.admission().updateOne(
      {
        id: ADMISSION_ID,
        $expr: {
          $anyElementTrue: {
            $map: {
              input: { $ifNull: ["$state.leases", []] },
              as: "lease",
              in: {
                $and: [
                  { $eq: ["$$lease.attemptId", attemptId] },
                  { $gt: ["$$lease.expiresAt", serverNow] },
                ],
              },
            },
          },
        },
      },
      [
        {
          $set: {
            "state.leases": {
              $map: {
                input: "$state.leases",
                as: "lease",
                in: {
                  $cond: [
                    { $eq: ["$$lease.attemptId", attemptId] },
                    {
                      $mergeObjects: [
                        "$$lease",
                        { expiresAt: { $add: [serverNow, "$policy.leaseMs"] } },
                      ],
                    },
                    "$$lease",
                  ],
                },
              },
            },
            updatedAt: serverNow,
          },
        },
      ],
    );
    return result.matchedCount === 1;
  }

  async settleModelExecution(
    attemptId: string,
    ok: boolean,
    _now: number,
    usage?: ModelExecutionUsage,
  ): Promise<void> {
    const serverNow: Document = { $toLong: "$$NOW" };
    // The attemptId predicate makes settlement exactly-once. Every circuit field is
    // derived inside this same atomic update, so concurrent outcomes cannot overwrite it.
    await this.admission().updateOne(
      {
        id: ADMISSION_ID,
        "state.attempts": { $elemMatch: { attemptId, ok: { $exists: false } } },
      },
      [
        {
          $set: {
            "state.leases": {
              $filter: {
                input: { $ifNull: ["$state.leases", []] },
                as: "l",
                cond: { $ne: ["$$l.attemptId", attemptId] },
              },
            },
            "state.attempts": {
              $map: {
                input: "$state.attempts",
                as: "a",
                in: {
                  $cond: [
                    { $eq: ["$$a.attemptId", attemptId] },
                    {
                      $mergeObjects: [
                        "$$a",
                        {
                          ok,
                          settledAt: serverNow,
                          ...(usage ? { usage: sanitizeUsage(usage) } : {}),
                        },
                      ],
                    },
                    "$$a",
                  ],
                },
              },
            },
            "state.consecutiveFailures": ok
              ? 0
              : { $add: [{ $ifNull: ["$state.consecutiveFailures", 0] }, 1] },
            updatedAt: serverNow,
          },
        },
        {
          $set: {
            _completed: {
              $filter: {
                input: "$state.attempts",
                as: "a",
                cond: { $ne: [{ $type: "$$a.ok" }, "missing"] },
              },
            },
          },
        },
        {
          $set: {
            _failures: {
              $size: {
                $filter: {
                  input: "$_completed",
                  as: "a",
                  cond: { $eq: ["$$a.ok", false] },
                },
              },
            },
          },
        },
        {
          $set: {
            _open: {
              $or: [
                {
                  $gte: [
                    "$state.consecutiveFailures",
                    "$policy.consecutiveFailureThreshold",
                  ],
                },
                {
                  $and: [
                    {
                      $gte: [
                        { $size: "$_completed" },
                        "$policy.failureRateMinimumAttempts",
                      ],
                    },
                    {
                      $gte: [
                        { $divide: ["$_failures", { $size: "$_completed" }] },
                        "$policy.failureRateThreshold",
                      ],
                    },
                  ],
                },
              ],
            },
          },
        },
        {
          $set: {
            "state.circuitOpenedAt": {
              $cond: [
                "$_open",
                { $ifNull: ["$state.circuitOpenedAt", serverNow] },
                "$state.circuitOpenedAt",
              ],
            },
            "state.circuitOpenUntil": {
              $cond: [
                "$_open",
                {
                  $max: [
                    { $ifNull: ["$state.circuitOpenUntil", 0] },
                    { $add: [serverNow, "$policy.circuitCooldownMs"] },
                  ],
                },
                "$state.circuitOpenUntil",
              ],
            },
            "state.circuitReason": {
              $cond: [
                "$_open",
                {
                  $cond: [
                    {
                      $gte: [
                        "$state.consecutiveFailures",
                        "$policy.consecutiveFailureThreshold",
                      ],
                    },
                    "consecutive_failures",
                    "failure_rate",
                  ],
                },
                "$state.circuitReason",
              ],
            },
          },
        },
        { $unset: ["_completed", "_failures", "_open"] },
      ],
    );
  }
  async releaseModelExecution(attemptId: string): Promise<void> {
    await this.admission().updateOne({ id: ADMISSION_ID }, {
      $pull: { "state.leases": { attemptId } },
    } as any);
  }
  async createIndices(): Promise<void> {
    await this.mongo
      .getDb()
      .collection(this.$cn)
      .createIndex({ id: 1 }, { unique: true });
    await this.admission().createIndex({ id: 1 }, { unique: true });
  }
  private admission() {
    return this.mongo.getDb().collection<any>(this.$admissionCn);
  }
}

function sanitizeUsage(usage: ModelExecutionUsage): ModelExecutionUsage {
  const token = (value: number | undefined) =>
    value === undefined ? undefined : Math.max(0, Math.floor(value));
  return {
    ...(token(usage.inputTokens) === undefined
      ? {}
      : { inputTokens: token(usage.inputTokens) }),
    ...(token(usage.outputTokens) === undefined
      ? {}
      : { outputTokens: token(usage.outputTokens) }),
  };
}
function lifetimeTokenCapacity(
  reservation: ModelExecutionTokenReservation,
  direction: "input" | "output",
): Document {
  const usage = direction === "input" ? "inputTokens" : "outputTokens";
  const reserved =
    direction === "input" ? "reservedInputTokens" : "reservedOutputTokens";
  const maximum =
    direction === "input"
      ? reservation.maximumInputTokens
      : reservation.maximumOutputTokens;
  return {
    $lte: [
      {
        $add: [
          {
            $sum: {
              $map: {
                input: {
                  $filter: {
                    input: { $ifNull: ["$state.attempts", []] },
                    as: "a",
                    cond: {
                      $and: [
                        { $eq: ["$$a.admission.exitId", reservation.exitId] },
                        {
                          $eq: [
                            "$$a.admission.naturalKey",
                            reservation.naturalKey,
                          ],
                        },
                        { $eq: ["$$a.admission.kind", reservation.kind] },
                      ],
                    },
                  },
                },
                as: "a",
                in: {
                  $ifNull: [
                    `$$a.usage.${usage}`,
                    { $ifNull: [`$$a.admission.${reserved}`, 0] },
                  ],
                },
              },
            },
          },
          reservation[reserved],
        ],
      },
      maximum,
    ],
  };
}
