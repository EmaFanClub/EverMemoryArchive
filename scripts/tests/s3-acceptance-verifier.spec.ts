import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { verifyS3AcceptanceResult } from "../s3-verify-acceptance-result.mjs";
const fixture = () => JSON.parse(readFileSync("/tmp/s3-r5.json", "utf8"));
describe("S3 live acceptance verifier", () => {
  it("requires verifier-owned live reexecution", async () => {
    const denied = await verifyS3AcceptanceResult(fixture(), {
      liveReexecution: false,
    });
    expect(denied).toMatchObject({
      liveReexecution: false,
      observedChildren: 0,
    });
    expect(denied.errors).toContain("live-reexecution-required");
  });
  it("does not trust rewritten historical PID/commit records and runs 100 fresh children", async () => {
    const value = fixture();
    value.manifest.workerPids = Array.from(
      { length: 103 },
      (_, index) => index + 1,
    );
    value.manifest.processEvidence = value.manifest.processEvidence.map(
      (row: any, index: number) => ({
        ...row,
        commit: `forged-${index}`,
        evidence: { ...row.evidence, pid: index + 1 },
      }),
    );
    value.manifest.processEvidenceHash = "forged";
    value.manifestHash = "forged";
    const verified = await verifyS3AcceptanceResult(value);
    expect(verified).toMatchObject({
      errors: [],
      liveReexecution: true,
      observedChildren: 100,
      uniquePids: 100,
      durableCardinality: { activities: 1, receipts: 1, events: 0 },
    });
  }, 60_000);
});
