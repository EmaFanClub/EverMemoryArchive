# G2-Safety/Lite production backend v1

This additive backend is disabled until its Mongo migration is explicitly applied and controls are explicitly changed from `enabled=false`, `modelPaused=true`, empty `actorAllowlist`, and zero daily/global budgets. Old or incomplete records fail closed.

The only ingress is an authenticated owner WebUI `POST /api/v1beta1/actors/:actorId/g2-lite` with `action=consent` or a direct user-click `action=request`. Actor ownership is checked by the core controller. Consent is persistent and revocable; trusted life/world binding fields are copied from the canonical authority control, never accepted from WebUI.

A request reads only `MongoLifeActivityFactAuthority.readVerifiedFacts`. It does not inspect or synthesize legacy activity rows. No eligible canonical fact means zero provider attempts. Admission is an atomic persistent task key plus UTC-day and global budget mutation, followed by a consent/kill-switch revision fence immediately before model dispatch.

The sole dispatch uses `LLMClient` with `RetryConfig(false)`, and therefore the process-global persistent `ModelExecutionGuard`. It has one forced side-effect-free `present_grounded_activity` tool, a request maximum output-token cap, exactly one attempt per natural task, zero questions/open loops/memory proposals, and a deterministic safe fallback. The path owns no Conversation, LTM/STM, Life/world, channel, outbox, worker, scheduler, or background-call capability and registers none.
