import { createHash } from "node:crypto";
import type { CharacterEmbodiment, DBService } from "../db";
import type { LongTermMemoryRecord, ShortTermMemoryRecord } from "./base";
import { formatShortTermMemoryDate } from "./utils";

export type DerivedMemorySource = "short-term" | "long-term";
export interface DerivedMemoryRemediationProposal {
  proposalId: string;
  naturalKey: string;
  actorId: number;
  source: DerivedMemorySource;
  sourceMemoryId: number;
  action: "append_correction";
  reason: "unsupported_absence_inference" | "transport_ontology_leak";
  originalMemory: string;
  correction: string;
}
export interface DerivedMemoryRemediationPlan {
  mode: "dry-run";
  actorId: number;
  policyVersion: 1;
  effectiveEmbodiment: CharacterEmbodiment["mode"];
  skippedBecauseDisembodied: boolean;
  preservesOriginalChats: true;
  preservesOriginalMemories: true;
  proposals: DerivedMemoryRemediationProposal[];
}
export interface RemediationApplyResult {
  mode: "apply";
  actorId: number;
  proposed: number;
  selected: number;
  appended: number;
  alreadyApplied: number;
}

const ABSENCE_INFERENCE =
  /(?:没有|并无|不存在|不拥有)(?:真实(?:的)?|实体(?:的)?)?(?:身体|肉身|衣柜|衣服|衣物|服装|物品)/;
const TRANSPORT_ONTOLOGY =
  /(?:因为|只是|作为).{0,16}(?:聊天|文字|屏幕|网络).{0,16}(?:所以|因此|就).{0,12}(?:没有身体|不存在|没有实体)/;

type SourceRecord = (LongTermMemoryRecord | ShortTermMemoryRecord) & {
  memory: string;
};

/** Pure deterministic scan. Explicitly disembodied actors are never flagged. */
export function planDerivedMemoryRemediation(
  actorId: number,
  records: readonly SourceRecord[],
  options: {
    source?: DerivedMemorySource;
    effectiveEmbodiment?: CharacterEmbodiment["mode"];
  } = {},
): DerivedMemoryRemediationPlan {
  const source = options.source ?? "long-term";
  const effectiveEmbodiment = options.effectiveEmbodiment ?? "embodied";
  const proposals =
    effectiveEmbodiment === "disembodied"
      ? []
      : records
          .flatMap((record) => {
            const reason: DerivedMemoryRemediationProposal["reason"] | null =
              TRANSPORT_ONTOLOGY.test(record.memory)
                ? "transport_ontology_leak"
                : ABSENCE_INFERENCE.test(record.memory)
                  ? "unsupported_absence_inference"
                  : null;
            if (!reason) return [];
            const naturalKey = `embodiment-v1:${actorId}:${source}:${record.id}`;
            return [
              {
                proposalId: createHash("sha256")
                  .update(naturalKey)
                  .digest("hex")
                  .slice(0, 20),
                naturalKey,
                actorId,
                source,
                sourceMemoryId: record.id,
                action: "append_correction" as const,
                reason,
                originalMemory: record.memory,
                correction: `纠偏引用 ${source}:${record.id}：原记录包含缺乏权威来源的存在性否定。聊天媒介限制或没有检索到记录，只能说明相关细节当前未知；不得据此否定身体、衣物、物品或生活世界。原记录保留供审计。`,
              },
            ];
          })
          .sort((a, b) => a.naturalKey.localeCompare(b.naturalKey));
  return {
    mode: "dry-run",
    actorId,
    policyVersion: 1,
    effectiveEmbodiment,
    skippedBecauseDisembodied: effectiveEmbodiment === "disembodied",
    preservesOriginalChats: true,
    preservesOriginalMemories: true,
    proposals,
  };
}

/** Operational service: actor selection is mandatory and dry-run is the default. */
export class DerivedMemoryRemediationService {
  constructor(
    private readonly db: DBService,
    private readonly embodimentForActor: (
      actorId: number,
    ) => Promise<CharacterEmbodiment["mode"]>,
  ) {}

  async run(options: {
    actorId: number;
    apply?: boolean;
    /** Mandatory human-reviewed proposal IDs when apply is true. */
    selectedProposalIds?: string[];
  }): Promise<DerivedMemoryRemediationPlan | RemediationApplyResult> {
    if (!Number.isSafeInteger(options.actorId) || options.actorId <= 0)
      throw new Error("A positive explicit actorId is required.");
    const actor = await this.db.actorDB.getActor(options.actorId, {
      includeDeleted: true,
    });
    if (!actor) throw new Error(`Actor ${options.actorId} not found.`);
    const embodiment = await this.embodimentForActor(options.actorId);
    const [shortRecords, longRecords] = await Promise.all([
      this.db.shortTermMemoryDB.listShortTermMemories({
        actorId: options.actorId,
      }),
      this.db.longTermMemoryDB.listLongTermMemories({
        actorId: options.actorId,
      }),
    ]);
    const plans = [
      planDerivedMemoryRemediation(
        options.actorId,
        shortRecords as ShortTermMemoryRecord[],
        { source: "short-term", effectiveEmbodiment: embodiment },
      ),
      planDerivedMemoryRemediation(
        options.actorId,
        longRecords as LongTermMemoryRecord[],
        { source: "long-term", effectiveEmbodiment: embodiment },
      ),
    ];
    const plan = {
      ...plans[0],
      proposals: plans
        .flatMap((item) => item.proposals)
        .sort((a, b) => a.naturalKey.localeCompare(b.naturalKey)),
    };
    if (!options.apply) return plan;
    const selectedIds = new Set(options.selectedProposalIds ?? []);
    if (selectedIds.size === 0) {
      throw new Error(
        "Apply requires at least one explicitly reviewed selectedProposalId.",
      );
    }
    const knownIds = new Set(
      plan.proposals.map((proposal) => proposal.proposalId),
    );
    const unknownIds = [...selectedIds].filter((id) => !knownIds.has(id));
    if (unknownIds.length > 0) {
      throw new Error(
        `Unknown remediation proposal IDs: ${unknownIds.join(", ")}`,
      );
    }
    const selectedProposals = plan.proposals.filter((proposal) =>
      selectedIds.has(proposal.proposalId),
    );
    if (
      selectedProposals.some((proposal) => proposal.source === "long-term") &&
      this.db.longTermMemoryDB.getVectorIndexStatus().state !== "ready"
    ) {
      throw new Error(
        "Long-term remediation apply requires a ready Lance vector index.",
      );
    }
    let appended = 0;
    for (const proposal of selectedProposals) {
      const collectionName =
        proposal.source === "short-term"
          ? "short_term_memories"
          : "long_term_memories";
      const existing = await this.db.mongo
        .getDb()
        .collection(collectionName)
        .findOne({
          actorId: options.actorId,
          remediationNaturalKey: proposal.naturalKey,
        });
      if (existing) {
        // A previous long-term attempt may have committed Mongo before vector
        // indexing failed. Re-append by natural key so the composite driver
        // heals the missing vector row without creating another document.
        if (proposal.source === "long-term") {
          await this.db.longTermMemoryDB.appendLongTermMemory({
            actorId: options.actorId,
            index0: "system",
            index1: "embodiment_correction",
            memory: proposal.correction,
            messages: [],
            remediationNaturalKey: proposal.naturalKey,
            remediationSource: {
              storage: "long-term",
              id: proposal.sourceMemoryId,
              policyVersion: 1,
            },
          });
        }
        continue;
      }
      if (proposal.source === "short-term") {
        await this.db.shortTermMemoryDB.appendShortTermMemory({
          actorId: options.actorId,
          kind: "activity",
          date: formatShortTermMemoryDate("activity", Date.now()),
          memory: proposal.correction,
          remediationNaturalKey: proposal.naturalKey,
          remediationSource: {
            storage: "short-term",
            id: proposal.sourceMemoryId,
            policyVersion: 1,
          },
        });
      } else {
        await this.db.longTermMemoryDB.appendLongTermMemory({
          actorId: options.actorId,
          index0: "system",
          index1: "embodiment_correction",
          memory: proposal.correction,
          messages: [],
          remediationNaturalKey: proposal.naturalKey,
          remediationSource: {
            storage: "long-term",
            id: proposal.sourceMemoryId,
            policyVersion: 1,
          },
        });
      }
      appended += 1;
    }
    return {
      mode: "apply",
      actorId: options.actorId,
      proposed: plan.proposals.length,
      selected: selectedProposals.length,
      appended,
      alreadyApplied: selectedProposals.length - appended,
    };
  }
}
