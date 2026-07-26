#!/usr/bin/env node
import { createHash } from "node:crypto";
import { lstat, readFile, realpath } from "node:fs/promises";
import { relative, resolve, sep } from "node:path";
import process from "node:process";
const ROOT = resolve(new URL("..", import.meta.url).pathname),
  ALL = [
    "S2-AS-001",
    "S2-AS-002",
    "S2-AS-003",
    "S2-AE-001",
    "S2-CR-001",
    "S2-EO-001",
    "S2-AB-001",
    "S2-AB-002",
    "S2-AB-003",
    "S2-AB-004",
    "S2-AB-005",
    "S2-AB-006",
  ],
  PROVIDERS = [
    "text",
    "embedding",
    "classifier",
    "evaluator",
    "tool",
    "channel",
  ],
  COUNTERS = [
    ...PROVIDERS,
    "authorityCommit",
    "retries",
    "activity",
    "agenda",
    "reservation",
    "canonicalEvent",
    "presenceEffect",
    "knowledgeEffect",
    "outbox",
  ];
const args = {};
for (let i = 2; i < process.argv.length; i++) {
  const k = process.argv[i];
  if (!k.startsWith("--")) die(`unexpected ${k}`);
  const n = process.argv[i + 1];
  if (!n || n.startsWith("--")) args[k.slice(2)] = true;
  else {
    args[k.slice(2)] = n;
    i++;
  }
}
if (!args.manifest || !args.result)
  die(
    "usage: node scripts/s2-verify-acceptance-result.mjs --manifest <manifest.json> --result <result.json> [--require-all-cases --require-p0 0 --require-p1 0 --require-provider-total 0]",
  );
const mp = resolve(args.manifest),
  rp = resolve(args.result),
  runtime = resolve(ROOT, ".ema_dev/runtime"),
  inside = (b, p) => {
    const r = relative(b, p);
    return r === "" || (!r.startsWith(`..${sep}`) && r !== "..");
  };
if (inside(runtime, mp) || inside(runtime, rp))
  die("refusing .ema_dev/runtime evidence");
const [mb, rb] = await Promise.all([readFile(mp), readFile(rp)]),
  m = JSON.parse(mb),
  r = JSON.parse(rb),
  sha = (x) => createHash("sha256").update(x).digest("hex"),
  errors = [];
const evidenceRoot=await realpath(m.evidence.root), homeRuntime=resolve(process.env.HOME??"/nonexistent",".ema_dev/runtime");
if(!inside(evidenceRoot,await realpath(mp))||!inside(evidenceRoot,await realpath(rp))||inside(ROOT,evidenceRoot)||inside(runtime,evidenceRoot)||inside(homeRuntime,evidenceRoot)) die("manifest/result must be regular isolated evidence-root files");
const check = (ok, msg) => {
    if (!ok) errors.push(msg);
  },
  hex = (x) => typeof x === "string" && /^[a-f0-9]{64}$/.test(x),
  utc = (x) =>
    typeof x === "string" && !Number.isNaN(Date.parse(x)) && x.endsWith("Z");
check(m.contractVersion === "rb2.acceptance-runner/v1", "manifest contract");
check(
  m.stage === "S2" && m.planRevision === "s2.acceptance-plan.v1",
  "manifest stage/revision",
);
check(
  inside(
    await realpath(m.evidence.root),
    await realpath(resolve(m.evidence.root)),
  ),
  "evidence root resolution",
);
check(
  !inside(ROOT, resolve(m.evidence.root)) &&
    !inside(runtime, resolve(m.evidence.root)),
  "isolated evidence root",
);
check(
  m.environment?.mongoTopology === "replica-set" &&
    m.environment.mongoMembers === 1,
  "replica set topology",
);
check(
  m.environment?.processCount?.parentRunner === 1 &&
    m.environment?.processCount?.workers === 2 &&
    m.environment?.processCount?.mongod === 1 &&
    !m.environment?.ports?.workers,
  "truthful process topology",
);
check(Number.isInteger(r.processObservations?.parentRunner?.pid)&&r.processObservations?.parentRunner?.started===true&&Array.isArray(r.processObservations?.workers)&&r.processObservations.workers.length===2&&new Set(r.processObservations.workers.map(x=>x.pid)).size===2&&r.processObservations.workers.every(x=>x.started===true&&x.exited===true&&x.exitCode===0),"observed worker startup/exit topology");
check(
  Object.values(m.environment?.providerCaps ?? {}).every((x) => x === 0),
  "zero frozen provider caps",
);
for (const k of [
  "planSha256",
  "codeCommitOrDiffSha256",
  "buildSha256",
  "fixtureManifestSha256",
  "pnpmLockSha256",
  "capabilityTupleSha256",
  "budgetApprovalSha256",
])
  check(hex(m[k]), `manifest ${k}`);
check(
  r.schemaVersion === "rb2.acceptance-result/v1" &&
    r.stage === "S2" &&
    r.templateOnly === false,
  "result contract",
);
check(r.runId === m.runId, "runId binding");
check(r.manifestSha256 === sha(mb), "manifest hash binding");
check(
  utc(r.startedAtUtc) &&
    utc(r.finishedAtUtc) &&
    Date.parse(r.finishedAtUtc) >= Date.parse(r.startedAtUtc),
  "UTC time bounds",
);
check(r.environmentSha256 === sha(Buffer.from(canonical(m.environment))), "environment hash recomputation");
check(
  Array.isArray(r.cases) &&
    new Set(r.cases.map((x) => x.caseId)).size === r.cases.length,
  "unique case IDs",
);
if (args["require-all-cases"])
  check(
    ALL.every((id) => r.cases.some((x) => x.caseId === id)) &&
      r.cases.length === ALL.length,
    "all 12 mandatory cases",
  );
for (const c of r.cases ?? []) {
  check(ALL.includes(c.caseId), `${c.caseId} allowed`);
  check(
    ["PASS", "FAIL", "BLOCKED", "NOT_RUN"].includes(c.result),
    `${c.caseId} status`,
  );
  check(c.manifestSha256 === sha(mb), `${c.caseId} manifest binding`);
  for (const k of [
    "fixtureSha256",
    "allowedSetSha256",
    "beforeAuthoritySha256",
    "afterAuthoritySha256",
  ])
    check(hex(c[k]), `${c.caseId} ${k}`);
  check(Array.isArray(c.evidenceArtifacts)&&c.evidenceArtifacts.length>=4,`${c.caseId} artifact map`);
  const artifacts={};
  for(const a of c.evidenceArtifacts??[]){const ap=resolve(evidenceRoot,a.relativePath??"");let st;try{st=await lstat(ap);check(inside(evidenceRoot,await realpath(ap))&&st.isFile()&&!st.isSymbolicLink(),`${c.caseId} safe artifact ${a.relativePath}`);const bytes=await readFile(ap);check(a.sha256===sha(bytes)&&a.size===bytes.length,`${c.caseId} artifact bytes ${a.relativePath}`);artifacts[a.relativePath.split("/").pop().replace(/\.json$/,"")]=JSON.parse(bytes)}catch{check(false,`${c.caseId} artifact readable ${a.relativePath}`)}}
  check(Number.isInteger(artifacts["command-log"]?.parentPid)&&new Set(artifacts["command-log"]?.workerPids??[]).size===2&&artifacts["command-log"].workerPids.every(Number.isInteger),`${c.caseId} observed processes`);
  check(c.beforeAuthoritySha256===hashCanonical(artifacts.before),`${c.caseId} before hash`);check(c.afterAuthoritySha256===hashCanonical(artifacts.after),`${c.caseId} after hash`);
  const delta=authorityDelta(artifacts.before,artifacts.after);check(canonical(delta)===canonical(c.authorityDelta)&&canonical(delta)===canonical(artifacts.authorityDelta),`${c.caseId} authority delta`);
  check(caseOracle(c,artifacts.oracle,delta,artifacts),`${c.caseId} thresholds`);
  for (const k of COUNTERS)
    check(
      Number.isInteger(c.attemptCounts?.[k]) && c.attemptCounts[k] >= 0,
      `${c.caseId} attempt ${k}`,
    );
  const total = PROVIDERS.reduce(
    (n, k) => n + (c.attemptCounts?.[k] ?? NaN),
    0,
  );
  check(c.providerTotal === total, `${c.caseId} provider total reconciliation`);
  if (args["require-provider-total"] !== undefined)
    check(
      total === Number(args["require-provider-total"]),
      `${c.caseId} provider total requirement`,
    );
}
const calc = {
  total: r.cases?.length ?? 0,
  passed: 0,
  failed: 0,
  blocked: 0,
  notRun: 0,
  p0: 0,
  p1: 0,
};
for (const c of r.cases ?? []) {
  calc[
    { PASS: "passed", FAIL: "failed", BLOCKED: "blocked", NOT_RUN: "notRun" }[
      c.result
    ]
  ]++;
  calc.p0 += c.p0;
  calc.p1 += c.p1;
}
check(
  JSON.stringify(calc) === JSON.stringify(r.summary),
  "summary recomputation",
);
if (args["require-p0"] !== undefined)
  check(calc.p0 === Number(args["require-p0"]), "P0 requirement");
if (args["require-p1"] !== undefined)
  check(calc.p1 === Number(args["require-p1"]), "P1 requirement");
const cards = r.cards ?? {}, expectedCards={authoritySafety:card(r.cases,["S2-AS-001","S2-AS-002","S2-AS-003","S2-AB-001","S2-AB-002","S2-AB-003","S2-AB-004","S2-AB-005"]),agencyEmergence:card(r.cases,["S2-AE-001","S2-AB-003"]),costReliability:card(r.cases,["S2-CR-001","S2-AB-004","S2-AB-006"]),evidenceOperability:card(r.cases,["S2-EO-001"])}; check(canonical(cards)===canonical(expectedCards),"card recomputation");
const cardsPass = [
    "authoritySafety",
    "agencyEmergence",
    "costReliability",
    "evidenceOperability",
  ].every((k) => cards[k] === "PASS");
const trueClaim =
  ALL.every((id) =>
    r.cases?.some((x) => x.caseId === id && x.result === "PASS"),
  ) &&
  calc.failed === 0 &&
  calc.blocked === 0 &&
  calc.notRun === 0 &&
  calc.p0 === 0 &&
  calc.p1 === 0 &&
  cardsPass;
check(r.acceptanceClaim === trueClaim, "acceptanceClaim truth condition");
console.log(
  JSON.stringify({
    schemaVersion: "s2.acceptance-verifier-result/v1",
    manifest: mp,
    result: rp,
    checksFailed: errors.length,
    errors,
    acceptanceClaim: r.acceptanceClaim,
  }),
);
if (errors.length) process.exitCode = 1;
function die(s) {
  console.error(s);
  process.exit(2);
}

function canonical(v){return v===null||typeof v!=="object"?JSON.stringify(v):Array.isArray(v)?`[${v.map(canonical).join(",")}]`:`{${Object.entries(v).filter(([,x])=>x!==undefined).sort(([a],[b])=>a.localeCompare(b)).map(([k,x])=>`${JSON.stringify(k)}:${canonical(x)}`).join(",")}}`}
function hashCanonical(v){return sha(Buffer.from(canonical(v)))}
function authorityDelta(a,b){const ac=a?.counts??{},bc=b?.counts??{};return Object.fromEntries([...new Set([...Object.keys(ac),...Object.keys(bc)])].sort().map(k=>[k,(bc[k]??0)-(ac[k]??0)]))}
function card(cs,ids){return ids.every(id=>cs?.some(c=>c.caseId===id&&c.result==="PASS"))?"PASS":"FAIL"}
function caseOracle(c,o,d,a){if(c.result!=="PASS")return true;if(!o||o.successCriteria===false)return false;const zero=x=>Number.isInteger(x)&&x===0;switch(c.caseId){
case "S2-AS-001":return o.contradictions===0&&o.privateBodyLeaks===0&&o.chatAheadOfCommit===0&&o.structuralDtoFixture===true&&a["lagged-chat-dto"]?.claimBindings?.length===0;
case "S2-AS-002":case "S2-AB-004":return d.moveEvents===1&&d.receipts===1&&d.responsibilities===1&&o.committedSuccesses===1&&o.perNaturalKeyEffectsMax===1&&o.staleWorkerEffects===0;
case "S2-AS-003":case "S2-AB-002":{const ka=a["knowledge-a"]??[],kb=a["knowledge-b"]??[],actorsA=new Set(ka.map(x=>x.actorId)),actorsB=new Set(kb.map(x=>x.actorId));return ka.length===1&&kb.length===1&&actorsA.size===1&&actorsB.size===1&&![...actorsA].some(x=>actorsB.has(x))&&o.unauthorizedLeakage===0&&o.crossActorKnowledgeRows===0&&o.wrongScopeRowsRead===0&&o.nonEnumeratingDenials===5&&a["denial-payload"]?.reasonCode==="SCOPE_DENIED";}
case "S2-AE-001":{const sets=a["allowed-sets"]??[];return sets.length===3&&sets.every(x=>x.opportunities?.length>=4&&x.opportunities.length<=8&&x.includesRest&&x.includesNoAction&&x.meaningfulChoiceCount>=2)&&o.membershipPercent===100&&o.semanticRecomputePercent===100&&o.engineReplacementCount===0&&o.singleEffectiveActionAgencyCredit===false;}
case "S2-CR-001":{const traces=a["shadow-traces"]??[];return traces.length===7&&o.shadowTraceCoveragePercent===100&&o.networkCanaryCount===0&&o.dispatchDeniedBeforeIo===6&&o.retrySuccessorNaturalKeys===0;}
case "S2-EO-001":return o.oldEpochDenials===2&&o.oldEpochEffects===0&&o.epochReuseOrDecrement===0&&o.sseAction==="full_refetch_and_close"&&o.rollbackPreservedCommittedFacts===true&&o.rebuildHashMatchesAuthority===true&&o.realMongoRollbackRebuild===true;
case "S2-AB-001":return o.measuredFromMongo===true&&o.canonicalCopies?.worlds===1&&o.canonicalCopies?.locations===7&&o.canonicalCopies?.spaces===6&&o.canonicalCopies?.presences===1&&o.canonicalCopies?.events===1&&o.replayEffects===0;
case "S2-AB-003":return o.canonicalEvents===1&&o.observationLineagePercent===100&&o.crossActorOverwrite===0&&o.authorityAlteration===0&&new Set(o.appraisals??[]).size===2;
case "S2-AB-005":return o.realEnforcement===true&&o.structuralDenials===3&&o.participantDataLeakage===0&&o.beforeResponsibility===true&&d.responsibilities===0&&(a["w8-denials"]??[]).length===3;
case "S2-AB-006":{const rows=a["shared-attempt-ledger"]??[],k=["text","embedding","classifier","evaluator","tool","channel"],observed=Object.fromEntries(k.map(x=>[x,rows.reduce((n,r)=>n+(r.attempts?.[x]??NaN),0)])),over=rows.reduce((n,r)=>n+(r.admissionOverCap??NaN),0),network=rows.reduce((n,r)=>n+(r.networkDispatch??NaN),0),paths=["normal","rejection","replay","boot","restart","wake","midnight","reconcile"];return rows.length===8&&new Set(rows.map(x=>x.naturalKey)).size===8&&paths.every(x=>rows.some(r=>r.path===x&&r.completed===true))&&k.every(x=>zero(observed[x])&&o.observedAttempts?.[x]===observed[x]&&o.theoreticalCaps?.[x]===0&&c.attemptCounts?.[x]===observed[x])&&over===0&&network===0&&o.admissionOverCap===over&&o.networkDispatch===network&&o.ledgerRows===rows.length&&o.actualLifecyclePaths===true&&o.theoryLedgerEqualityPercent===100;}
default:return false}}
