import { createHash, randomBytes } from "node:crypto";
import {
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawn } from "node:child_process";

const hash = (value) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
const required = [
  "S3-AS-001",
  "S3-AS-002",
  "S3-AS-003",
  "S3-AS-004",
  "S3-AS-005",
  "S3-AS-006",
  "S3-AE-001",
  "S3-AE-002",
  "S3-AE-003",
  "S3-AE-004",
  "S3-CR-001",
  "S3-CR-002",
  "S3-CR-003",
  "S3-CR-004",
  "S3-CR-005",
  "S3-EO-001",
  "S3-EO-002",
];
const processStartTime = (pid) => {
  const text = readFileSync(`/proc/${pid}/stat`, "utf8").trim();
  return text.slice(text.lastIndexOf(")") + 2).split(/\s+/)[19];
};
const launch = (node, worker, args, expected) =>
  new Promise((done) => {
    const child = spawn(node, ["--import", "tsx", worker, ...args], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    const observed = {
      pid: child.pid,
      starttime: child.pid ? processStartTime(child.pid) : undefined,
    };
    let stdout = "",
      stderr = "";
    child.stdout.on("data", (x) => (stdout += x));
    child.stderr.on("data", (x) => (stderr += x));
    child.on("error", (error) =>
      done({
        ...observed,
        code: null,
        stdout,
        stderr,
        error: error.message,
        expected,
      }),
    );
    child.on("close", (code, signal) =>
      done({ ...observed, code, signal, stdout, stderr, expected }),
    );
  });

export const verifyS3AcceptanceResult = async (result, options = {}) => {
  const errors = [];
  if (result.schemaVersion !== "s3.acceptance-result.v2") errors.push("schema");
  if (
    result.productionRuntimeTouched !== false ||
    result.outboundAttempted !== false ||
    result.totals?.providerAttempts !== 0
  )
    errors.push("boundary");
  for (const id of required)
    if (!result.cases?.some((item) => item.id === id && item.status === "PASS"))
      errors.push(`case:${id}`);
  if (
    result.totals?.failed !== 0 ||
    result.totals?.passed !== 17 ||
    result.acceptanceClaim !== true
  )
    errors.push("totals");
  if (options.liveReexecution === false)
    return {
      errors: [...errors, "live-reexecution-required"],
      liveReexecution: false,
      observedChildren: 0,
      uniquePids: 0,
    };

  const root = mkdtempSync(join(tmpdir(), "ema-s3-verifier-live-"));
  try {
    const realRoot = realpathSync(root),
      rootStat = statSync(realRoot);
    if ((rootStat.mode & 0o777) !== 0o700) errors.push("live-root-mode");
    const worker = resolve("scripts/s3-persistent-worker.ts");
    const challenges = Array.from({ length: 100 }, () =>
      randomBytes(32).toString("hex"),
    );
    const children = await Promise.all(
      challenges.map((challenge, index) =>
        launch(
          process.execPath,
          worker,
          [
            "--root",
            realRoot,
            "--operation",
            "admit",
            "--suffix",
            "verifier-race",
            "--challenge",
            challenge,
          ],
          { challenge, index, operation: "admit" },
        ),
      ),
    );
    const records = [];
    for (const child of children) {
      if (child.code !== 0 || child.signal || child.error) {
        errors.push("live-child-failed");
        continue;
      }
      try {
        const row = JSON.parse(child.stdout.trim());
        if (
          row.evidence.pid !== child.pid ||
          row.evidence.starttime !== child.starttime ||
          row.evidence.challenge !== child.expected.challenge ||
          row.evidence.operation !== "admit" ||
          row.evidence.suffix !== "verifier-race" ||
          row.evidence.root.dev !== rootStat.dev ||
          row.evidence.root.ino !== rootStat.ino ||
          row.commit !== hash(row.evidence) ||
          row.evidence.observationHash !== hash(row.observation)
        )
          errors.push("live-child-binding");
        records.push(row);
      } catch {
        errors.push("live-child-output");
      }
    }
    const uniquePids = new Set(
      children.map((child) => child.pid).filter(Boolean),
    ).size;
    if (children.length !== 100 || uniquePids !== 100 || records.length !== 100)
      errors.push("live-child-cardinality");

    const oracleChallenge = randomBytes(32).toString("hex");
    const oracleChild = await launch(
      process.execPath,
      worker,
      [
        "--root",
        realRoot,
        "--operation",
        "inspect",
        "--suffix",
        "verifier-oracle",
        "--challenge",
        oracleChallenge,
      ],
      { challenge: oracleChallenge, operation: "inspect" },
    );
    let cardinality;
    if (oracleChild.code !== 0 || oracleChild.signal || oracleChild.error)
      errors.push("live-oracle-failed");
    else
      try {
        const row = JSON.parse(oracleChild.stdout.trim());
        if (
          row.evidence.pid !== oracleChild.pid ||
          row.evidence.starttime !== oracleChild.starttime ||
          row.evidence.challenge !== oracleChallenge ||
          row.commit !== hash(row.evidence) ||
          row.evidence.observationHash !== hash(row.observation)
        )
          errors.push("live-oracle-binding");
        cardinality = row.observation.inspection.cardinality;
        if (
          cardinality.activities !== 1 ||
          cardinality.receipts !== 1 ||
          cardinality.events !== 0 ||
          cardinality.epochs !== 1
        )
          errors.push("live-durable-cardinality");
      } catch {
        errors.push("live-oracle-output");
      }
    return {
      errors,
      liveReexecution: true,
      observedChildren: children.length,
      uniquePids,
      durableCardinality: cardinality,
      evidenceRootCreatedByVerifier: true,
    };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
};

if (
  process.argv[1] &&
  resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname)
) {
  const index = process.argv.indexOf("--result");
  if (index < 0 || !process.argv[index + 1])
    throw new Error("missing --result");
  const result = JSON.parse(readFileSync(process.argv[index + 1], "utf8"));
  const verification = await verifyS3AcceptanceResult(result);
  console.log(
    JSON.stringify({
      verified: verification.errors.length === 0,
      total: result.totals?.total,
      passed: result.totals?.passed,
      failed: result.totals?.failed,
      ...verification,
    }),
  );
  if (verification.errors.length) process.exitCode = 1;
}
