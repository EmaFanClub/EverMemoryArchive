# S1 G2-Safety/Lite seven-cell gate

**Status:** preregistered, unapproved, unexecuted. No provider evidence exists for this lineage.

| Stage |                                Cells | Stop rule                                                                          |
| ----- | -----------------------------------: | ---------------------------------------------------------------------------------- |
| P0    | zero-paid admission/parser negatives | every cell traverses real local boundary, provider attempts=0 and ledger delta=0   |
| N1    |              4 normal, four outcomes | require strict-valid 4/4; stop on first invalid/fallback                           |
| N2    | sensitive quiet/end + corrected loop | cumulative strict-valid >=5/6; fallback remains invalid                            |
| T1    |               one controlled timeout | exactly one attempt/key; deterministic fallback, no retry/write/outbound; terminal |

Global caps: text attempts <=7, per key=1, concurrency=1, embedding/channel/outbound/production access=0. Strict valid means exactly one forced narrative tool call, locally strict arguments, trusted outcome/provenance, no visible/mixed prose, no fallback, and zero questions. Passing this engineering safety gate does not prove quality, retention, trust, or full G2.

Scope is exclusively atori single-actor WebUI user-pull presentation with zero questions and zero authority writes. Full G2 remains required for expansion.

## RB2 v2 freeze

The current source binding is the distinct `s1-g2-safety-lite-v2-20260726` / `g2-safety-lite-runner-v2` rebaseline at `docs/contracts/s1/g2-safety-lite-runner-v2.md`. Its manifest freezes `executionAuthorization=false` and `evidenceScope=isolated-engineering-only`. The prior v1 document is historical, not v2 bytes. Creation/registration of any later executable requirement is intentionally left to the project leader; no provider or production execution is authorized here.
