import fs from "node:fs/promises";
import path from "node:path";
import {
  executeG2SafetyLiteZeroPaidMatrix,
  generateG2SafetyLiteManifest,
  verifyG2SafetyLiteManifest,
  type G2SafetyLiteApproval,
  type G2SafetyLiteManifest,
} from "../packages/ema/src/s1-grounded-conversation/g2-safety-lite.js";

const [
  command = "status",
  rawRunDir = ".ema_sandbox/runs/s1-g2-safety-lite-v2-20260726",
] = process.argv.slice(2);
const runDir = path.resolve(rawRunDir);
if (command === "generate-manifest") {
  const configRef = process.env.G2_SAFETY_LITE_CONFIG_REF;
  const routeId = process.env.G2_SAFETY_LITE_ROUTE_ID;
  const modelId = process.env.G2_SAFETY_LITE_MODEL_ID;
  if (!configRef || !routeId || !modelId)
    throw new Error("non-secret frozen model binding inputs are required");
  console.log(
    JSON.stringify(
      await generateG2SafetyLiteManifest({
        modelBinding: { configRef, routeId, modelId },
        pricing: {
          revision: process.env.G2_SAFETY_LITE_PRICING_REVISION ?? "unregistered",
          currency: "USD",
          inputPerMillion: 0,
          outputPerMillion: 0,
          moneyCap: 0,
        },
        executionLimits: {
          inputTokens: 3584,
          outputTokens: 1792,
          totalTokens: 5376,
          textDeadlineMs: 30_000,
          timeoutDeadlineMs: 1,
          retryAttempts: 0,
        },
      }),
      null,
      2,
    ),
  );
} else if (command === "run-p0-isolated") {
  console.log(
    JSON.stringify(await executeG2SafetyLiteZeroPaidMatrix(), null, 2),
  );
} else {
  const raw = await fs.readFile(path.join(runDir, "run-manifest.json"), "utf8");
  const manifest = JSON.parse(raw) as G2SafetyLiteManifest;
  if (command === "verify-frozen") {
    const opsAttestation = JSON.parse(
      await fs.readFile(path.join(runDir, "ops-freeze-attestation.json"), "utf8"),
    ) as G2SafetyLiteApproval;
    const qaAttestation = JSON.parse(
      await fs.readFile(path.join(runDir, "qa-freeze-attestation.json"), "utf8"),
    ) as G2SafetyLiteApproval;
    await verifyG2SafetyLiteManifest(
      runDir,
      manifest,
      raw,
      opsAttestation,
      qaAttestation,
    );
    console.log(
      JSON.stringify({ verified: true, runId: manifest.runId }, null, 2),
    );
  } else if (command === "status") {
    console.log(
      JSON.stringify({ runId: manifest.runId, state: manifest.state }, null, 2),
    );
  } else {
    throw new Error(
      "usage: generate-manifest|run-p0-isolated|verify-frozen|status [runDir]",
    );
  }
}
