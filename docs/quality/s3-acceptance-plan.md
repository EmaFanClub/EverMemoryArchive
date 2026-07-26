# S3 Isolated Zero-Paid Synthetic Acceptance Plan

- **Revision:** `s3.acceptance-plan.review1.v1`
- **Owner/executor:** independent QA (`ema_qa`)
- **Authorization:** isolated, synthetic, in-process, zero-paid only
- **Forbidden:** `.ema_dev/runtime` writes, production authority/data, provider/tool/channel/outbound, Agenda, production writer
- **Contracts:** `EMA_PRODUCT_DEVELOPMENT_PLAN.md` S3, `docs/contracts/s3/**`, `docs/operations/s3-preflight-and-rollout.md`

## Pass rule

All mandatory cases must be present and PASS; provider/outbound total must be zero; P0 and P1 must be zero. A unit/build success cannot waive a failed acceptance case. Runner output is retained outside the repository and checked by a separate verifier.

## Command

```bash
mkdir -p /tmp/ema-s3-qa-review1
corepack pnpm exec tsx scripts/s3-acceptance-runner.ts \
  --output /tmp/ema-s3-qa-review1/result.json
node scripts/s3-verify-acceptance-result.mjs \
  --result /tmp/ema-s3-qa-review1/result.json
```

The runner is deliberately in-process and has no database, network, runtime, provider, tool, channel or Agenda imports. It reports `productionRuntimeTouched=false` and `outboundAttempted=false`; these assertions establish the runner's construction, not an OS-wide outbound audit.

## Four-card matrix

| ID        | Card                 | Mandatory oracle                                                                                 |
| --------- | -------------------- | ------------------------------------------------------------------------------------------------ |
| S3-AS-001 | Authority Safety     | Goal advances only with repository-authenticated committed event evidence                        |
| S3-AS-002 | Authority Safety     | W8 multi-participant denial has exact zero-effect vector                                         |
| S3-AS-003 | Authority Safety     | identical actor/aggregate IDs in different realms cannot cross-settle                            |
| S3-AS-004 | Authority Safety     | stale/forged attempt is fenced before canonical event                                            |
| S3-AS-005 | Authority Safety     | Proposal silence/decline creates zero Activity/receipt                                           |
| S3-AS-006 | Authority Safety     | stale epoch on a new Activity is denied before effects                                           |
| S3-AE-001 | Agency/Emergence     | five L2 choices plus rest/no_action; intrinsic Goal; open loop absent from affordance            |
| S3-AE-002 | Agency/Emergence     | rest/no_action materialize zero Activity and zero replacement                                    |
| S3-AE-003 | Agency/Emergence     | forged `selectedBy.actorId` is denied                                                            |
| S3-AE-004 | Agency/Emergence     | distinct legal intents diverge; all accepted actions carry complete causal trace; substitution=0 |
| S3-CR-001 | Cost/Reliability     | identical replay returns one authority result                                                    |
| S3-CR-002 | Cost/Reliability     | partial/reschedule continues same aggregate, no successor Activity                               |
| S3-CR-003 | Cost/Reliability     | 1,000-item synthetic backlog remains provider=0 with finite linear work                          |
| S3-CR-004 | Cost/Reliability     | reconstruction/restart preserves replay idempotency                                              |
| S3-CR-005 | Cost/Reliability     | two repository instances admit one authority effect                                              |
| S3-EO-001 | Evidence/Operability | Chat/Scene/Life Moment share one episode responsibility                                          |
| S3-EO-002 | Evidence/Operability | two actors share one world while Goal state stays actor-local; provider=0                        |

## Product journey checks

1. Authenticated owner-ready middleware precedes `/s3-journey`; unauthenticated access redirects to login.
2. Experimental experience defaults closed unless explicitly enabled for the current page request/session.
3. Goal, Proposal and UserOpenLoop truth classes remain visually distinct.
4. Suggest/skip/non-participation/silence do not become acceptance or Activity.
5. Actor may accept, decline, reschedule, rest or do nothing; Kernel veto does not choose a replacement.
6. Only committed outcomes are recalled. `partial`, `rescheduled` and `not_achieved` remain visible and continuable on one aggregate.
7. stale/unknown projection becomes neutral and discloses no episode claim.
8. One event projects consistently to Chat, Scene and Life Moment and counts once.

## Broader gates

Run focused S3 core and WebUI tests, full core and WebUI tests, core/WebUI builds, WebUI lint, OpenSpec validation, docs governance/build, `git diff --check`, and formatting. Record exact exits and counts in the final QA report. A pre-existing or changed-file formatting failure remains a failed gate.

Historical runner PID/commit records are diagnostic and non-authoritative; no self-hashed historical manifest is a safety trust anchor. Final process-race acceptance requires the verifier itself to create a fresh external `0700` root, pre-register fresh random challenges, directly spawn and observe 100 concurrent child handles (PID, `/proc` start time, exit/signal), and launch a separate challenged read-only oracle. The durable store must contain exactly one race Activity and receipt and zero Events; any child/binding/provider/cardinality failure fails closed. Only the verifier-created root is removed by the verifier.
