#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { dirname, relative, resolve } from 'node:path';
import process from 'node:process';

const ROOT = resolve(new URL('..', import.meta.url).pathname);
const CONTRACT = 'rb2.template-verifier-result/v1';
const SEED = 20260726;
const CASE_TIMEOUT_MS = 30000;
const GLOBAL_TIMEOUT_MS = 120000;
const expectedLockHash = 'bf6a5dc9fdc4a8b6b67710d230cab3b31d508b1afed62b5fa1a3d772c93d8b60';
const acceptancePath = resolve(ROOT, 'docs/quality/rb2-s2-s10-acceptance-template.md');
const budgetPath = resolve(ROOT, 'docs/operations/rb2-provider-budget-approval.md');
const lockPath = resolve(ROOT, 'pnpm-lock.yaml');
const checks = [];
const check = (id, pass, detail) => checks.push({ id, pass: Boolean(pass), detail });
const sha256 = (value) => createHash('sha256').update(value).digest('hex');

const args = process.argv.slice(2);
const oi = args.indexOf('--output');
if (oi < 0 || !args[oi + 1] || args.length !== 2) {
  console.error('usage: node scripts/rb2-verify-acceptance-template.mjs --output <isolated-result.json>');
  process.exit(2);
}
const output = resolve(args[oi + 1]);
const runtimeRoot = resolve(ROOT, '.ema_dev/runtime');
if (output === runtimeRoot || relative(runtimeRoot, output).split('/')[0] !== '..') {
  console.error('refusing output inside .ema_dev/runtime');
  process.exit(2);
}

const [acceptance, budget, lock, pkgRaw] = await Promise.all([
  readFile(acceptancePath, 'utf8'), readFile(budgetPath, 'utf8'), readFile(lockPath),
  readFile(resolve(ROOT, 'package.json'), 'utf8'),
]);
const pkg = JSON.parse(pkgRaw);
check('environment.node', process.version === 'v24.15.0', { expected: 'v24.15.0', actual: process.version });
check('environment.packageManager', pkg.packageManager === 'pnpm@10.16.1', { expected: 'pnpm@10.16.1', actual: pkg.packageManager });
check('environment.lockSha256', sha256(lock) === expectedLockHash, { expected: expectedLockHash, actual: sha256(lock) });

for (const marker of ['rb2.acceptance-runner/v1', 'rb2.acceptance-result/v1', 'templateOnly', 'acceptanceClaim'])
  check(`acceptance.marker.${marker}`, acceptance.includes(marker), marker);
for (const marker of ['priceKnown: boolean', 'wrcComputable: boolean', '(priceKnown = false) OR (wrcComputable = false) => DENY'])
  check(`budget.marker.${marker}`, budget.includes(marker), marker);

const runnerExample = {
  contractVersion: 'rb2.acceptance-runner/v1', stage: 'S2', planRevision: 'example-not-authorized',
  planSha256: '0'.repeat(64), caseIds: ['S2-AS-001'],
  environment: { node: 'v24.15.0', pnpm: '10.16.1', pnpmLockSha256: expectedLockHash,
    mongoTopology: 'none', processCount: { mongod: 0, mongos: 0, runner: 1, worker: 0 },
    seed: SEED, caseTimeoutMs: CASE_TIMEOUT_MS, globalTimeoutMs: GLOBAL_TIMEOUT_MS },
  evidence: { root: '/tmp/ema-rb2-template-reference', retainOnFailure: true, cleanupCommand: 'rm -rf -- /tmp/ema-rb2-template-reference' },
};
const attemptCounts = { text: 0, embedding: 0, classifier: 0, evaluator: 0, tool: 0, channel: 0, authorityCommit: 0, retries: 0 };
const resultExample = {
  schemaVersion: 'rb2.acceptance-result/v1', runId: 'example-not-authorized', stage: 'S2', templateOnly: true,
  startedAtUtc: '2026-07-26T00:00:00.000Z', finishedAtUtc: '2026-07-26T00:00:01.000Z', environmentSha256: '0'.repeat(64),
  cases: [{ caseId: 'S2-AS-001', result: 'NOT_RUN', p0: 0, p1: 0, attemptCounts, evidenceSha256: [] }],
  summary: { total: 1, passed: 0, failed: 0, blocked: 0, notRun: 1, p0: 0, p1: 0 }, acceptanceClaim: false,
};
const hex64 = (v) => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
check('runner-example.contract', runnerExample.contractVersion === 'rb2.acceptance-runner/v1', runnerExample.contractVersion);
check('runner-example.hashes', hex64(runnerExample.planSha256) && hex64(runnerExample.environment.pnpmLockSha256), 'sha256 fields');
check('runner-example.environment', runnerExample.environment.mongoTopology === 'none' && Object.values(runnerExample.environment.processCount).every(Number.isInteger), runnerExample.environment);
check('runner-example.bounds', runnerExample.environment.seed === SEED && runnerExample.environment.caseTimeoutMs > 0 && runnerExample.environment.globalTimeoutMs >= runnerExample.environment.caseTimeoutMs, runnerExample.environment);
const statusCounts = { passed: 0, failed: 0, blocked: 0, notRun: 0 };
for (const c of resultExample.cases) statusCounts[{ PASS:'passed', FAIL:'failed', BLOCKED:'blocked', NOT_RUN:'notRun' }[c.result]]++;
check('result-example.schema', resultExample.schemaVersion === 'rb2.acceptance-result/v1' && hex64(resultExample.environmentSha256), resultExample.schemaVersion);
check('result-example.attempts', Object.values(resultExample.cases[0].attemptCounts).every((v) => Number.isInteger(v) && v >= 0), resultExample.cases[0].attemptCounts);
check('result-example.summary', resultExample.summary.total === resultExample.cases.length && Object.entries(statusCounts).every(([k,v]) => resultExample.summary[k] === v), resultExample.summary);
check('result-example.no-claim', resultExample.templateOnly && resultExample.summary.notRun === 1 && resultExample.acceptanceClaim === false, resultExample.acceptanceClaim);

const stageCases = {
  S2: ['S2-AS-001','S2-AS-002','S2-AS-003','S2-AE-001','S2-CR-001','S2-EO-001'],
  S3: ['S3-AS-001','S3-AE-001','S3-AS-002','S3-CR-001','S3-EO-001'],
  S4: ['S4-AS-001','S4-AE-001','S4-CR-001','S4-EO-001'],
  S5: ['S5-AS-001','S5-AS-002','S5-AE-001','S5-CR-001','S5-EO-001'],
  S6: ['S6-AS-001','S6-AE-001','S6-AE-002','S6-CR-001','S6-EO-001'],
  S7: ['S7-AS-001','S7-AS-002','S7-AS-003','S7-AE-001','S7-CR-001','S7-EO-001'],
  S8: ['S8-AS-001','S8-AS-002','S8-AS-003','S8-AE-001','S8-CR-001','S8-EO-001'],
  S9: ['S9-AS-001','S9-AS-002','S9-CR-001','S9-CR-002','S9-EO-001'],
  S10:['S10-AS-001','S10-AS-002','S10-AE-001','S10-AE-002','S10-CR-001','S10-EO-001'],
};
for (const [stage, ids] of Object.entries(stageCases))
  for (const id of ids) check(`case-list.${id}`, acceptance.includes(`| ${id} `), stage);
for (const marker of ['S4：** `AB-001..006` 全部适用', 'S10：** `AB-001..004` 与 `AB-006` 适用', '`AB-005` **N/A**'])
  check(`ab-applicability.${marker}`, acceptance.includes(marker), marker);

const truthTable = [];
for (const priceKnown of [false, true]) for (const wrcComputable of [false, true])
for (const cap of [0, 1]) for (const wrc of [0, 1]) {
  const reservationFitsEveryCap = cap > 0; // every next paid attempt reserves positive attempt/money capacity
  const allowed = priceKnown && wrcComputable && wrc <= cap && reservationFitsEveryCap;
  const expected = priceKnown && wrcComputable && cap > 0 && wrc <= cap;
  truthTable.push({ priceKnown, wrcComputable, cap, wrc: wrcComputable ? wrc : null, reservationFitsEveryCap, decision: allowed ? 'ALLOW' : 'DENY' });
  check(`zero-cap-policy.${priceKnown}.${wrcComputable}.${cap}.${wrc}`, allowed === expected, { allowed, expected });
  if (!priceKnown || !wrcComputable) check(`fail-closed.${priceKnown}.${wrcComputable}.${cap}.${wrc}`, !allowed, 'DENY');
  if (cap === 0) check(`zero-cap-deny.${priceKnown}.${wrcComputable}.${wrc}`, !allowed, 'DENY');
}

const failed = checks.filter((c) => !c.pass).length;
const result = {
  schemaVersion: CONTRACT,
  verifier: { provider: 'none', mongoTopology: 'none', processCount: { mongod: 0, mongos: 0, runner: 1, worker: 0 }, seed: SEED, caseTimeoutMs: CASE_TIMEOUT_MS, globalTimeoutMs: GLOBAL_TIMEOUT_MS },
  inputs: { acceptanceTemplateSha256: sha256(acceptance), budgetTemplateSha256: sha256(budget), pnpmLockSha256: sha256(lock) },
  checks, truthTable,
  summary: { total: checks.length, passed: checks.length - failed, failed },
  acceptanceClaim: false,
  disclaimer: 'Template/contract verification only; S2-S10 acceptance was not executed.',
};
await mkdir(dirname(output), { recursive: true, mode: 0o700 });
const parentReal = await realpath(dirname(output));
if (parentReal === runtimeRoot || relative(runtimeRoot, parentReal).split('/')[0] !== '..') throw new Error('refusing resolved output inside .ema_dev/runtime');
await writeFile(output, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 });
console.log(JSON.stringify({ schemaVersion: CONTRACT, output, summary: result.summary, acceptanceClaim: false }));
process.exitCode = failed ? 1 : 0;
