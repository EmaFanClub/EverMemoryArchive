# Stage A A4 — LifeActivity authority contract

- `LifeActivity.status` is the sole business truth. Agenda, chat, memory and Web read models never write or infer business completion.
- `activityGeneration` identifies the durable business/projection generation. `currentAttemptToken`/legacy `executionKey` is a fresh UUID claim token for one execution. A projected generation must match before claim; stale jobs are disabled before model/tool work.
- `planned + progress` is explicitly non-terminal. Retryable partial/blocked outcomes return to `planned` with bounded `nextAttemptAt`; exhaustion persists `autoRetryDisabled + needsAttentionAt`. `completed`/`cancelled` are permanent terminal states.
- `attempts[]` is durable execution audit: token, generation, attempt number, lease, timestamps, outcome, progress/block/error. Old records without it remain readable.
- Agenda is a one-way projection with natural key `life-activity:<id>:generation:<generation>`. Projection observations may update `projection`, but scheduled/running observations cannot mutate or revive terminal business state.
- Completion is fenced by attempt token and live lease. Effects are individually naturally idempotent and observable through `effects.*`; `effectsAppliedAt` means all supported effects were recorded. Reconciliation is no-model and bounded to 20 running plus 20 incomplete completions per call; scheduling is bounded to 20 per minute.
- Application reads are `LifeService.getCurrentActivity`, `getActivityReadModel`, and `listActivityReadModels`, exposed by `LifeController`. DTO v1 separates `business`, `execution`, `projection`, and `effects`, includes `revision` and `generatedAt`, and does not expose persistence entities. Current activity uses an exact repository query, never recent-N inference.
- Compatibility: all new persisted fields are optional on legacy documents; generation defaults to 1. Indices and natural-key upserts are idempotent.
