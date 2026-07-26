import { createHash } from "node:crypto";
import type { Db } from "mongodb";
import {
  G2_SAFETY_LITE_RUN_ID,
  buildG2SafetyLiteCellEvidence,
  buildG2SafetyLiteMatrix,
  executeG2SafetyLiteZeroPaidMatrix,
  type G2SafetyLiteApproval,
  type G2SafetyLiteManifest,
} from "./g2-safety-lite.js";
import type { IsolatedG2Adapter } from "./g2-sandbox.js";
import { MongoG2SafetyLiteRepository } from "./g2-safety-lite-repository.js";

export interface G2SafetyLiteVerifiedBytes {
  manifest: G2SafetyLiteManifest;
  manifestSha256: string;
}
export type VerifyBeforeDispatch = () => Promise<G2SafetyLiteVerifiedBytes>;

/** Dedicated persistent path; caller can only provide the bound adapter, never raw provider construction. */
export class G2SafetyLiteExecution {
  private readonly repository: MongoG2SafetyLiteRepository;
  constructor(
    db: Db,
    manifestSha256: string,
    private readonly verifyBeforeDispatch: VerifyBeforeDispatch,
    private readonly adapter?: Pick<IsolatedG2Adapter, "execute">,
  ) {
    this.repository = new MongoG2SafetyLiteRepository(
      db,
      G2_SAFETY_LITE_RUN_ID,
      manifestSha256,
    );
  }
  prepare() {
    return this.repository.initialize();
  }
  async runP0() {
    const verified = await this.verifyBeforeDispatch();
    const checkpoint = await this.repository.initialize();
    if (verified.manifestSha256 !== checkpoint.manifestSha256)
      throw new Error("manifest drift before P0");
    const before = await this.readLedgerCounters();
    const evidence = await executeG2SafetyLiteZeroPaidMatrix();
    const after = await this.readLedgerCounters();
    return this.repository.commitP0({
      providerAttemptsBefore: before.paidAttempts,
      providerAttemptsAfter: after.paidAttempts,
      ledgerBefore: before.claims,
      ledgerAfter: after.claims,
      passed:
        evidence.passed &&
        evidence.providerAttempts === 0 &&
        evidence.ledgerDelta === 0,
    });
  }
  async executeNext(_stage: "N1" | "N2" | "T1"): Promise<never> {
    const verified = await this.verifyBeforeDispatch();
    if (verified.manifest.executionAuthorization !== false)
      throw new Error("invalid v2 execution-authorization binding");
    throw new Error(
      "G2-Safety/Lite v2 is frozen with executionAuthorization=false; paid dispatch is unavailable",
    );
  }
  private async readLedgerCounters() {
    const checkpoint = await this.repository.read();
    return {
      paidAttempts: checkpoint.paidAttempts,
      claims: checkpoint.claims.length,
    };
  }
}

export async function loadG2SafetyLiteApprovalArtifacts(input: {
  read(
    name: "run-manifest.json" | "ops-approval.json" | "qa-approval.json",
  ): Promise<string>;
  verify(
    manifest: G2SafetyLiteManifest,
    raw: string,
    ops: G2SafetyLiteApproval,
    qa: G2SafetyLiteApproval,
  ): Promise<void>;
}): Promise<G2SafetyLiteVerifiedBytes> {
  const [raw, opsRaw, qaRaw] = await Promise.all([
    input.read("run-manifest.json"),
    input.read("ops-approval.json"),
    input.read("qa-approval.json"),
  ]);
  const manifest = JSON.parse(raw) as G2SafetyLiteManifest;
  await input.verify(manifest, raw, JSON.parse(opsRaw), JSON.parse(qaRaw));
  return {
    manifest,
    manifestSha256: createHash("sha256").update(raw).digest("hex"),
  };
}
