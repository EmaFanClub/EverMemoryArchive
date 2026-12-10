# EMA Codex Team

This file is the durable coordination entry point for EMA work performed through Codex. It records stable ownership and handoff rules, not transient chat logs.

## Ownership

| Agent | Scope |
|---|---|
| `ema_leader` | Triage, dependency ordering, delegation, risk control, final acceptance |
| `ema_runtime` | Actor runtime, chat, prompts, memory, skills/tools, LLM paths |
| `ema_life_world` | Scheduler, life/world state, activities, exploration, persistence |
| `ema_webui` | `packages/ema-webui`, streaming chat, configuration and interaction |
| `ema_channels` | QQ/WeChat bridges, identity, conversation mapping and delivery |
| `ema_qa` | Independent read-only review, regression and reliability acceptance |
| `ema_ops` | Services, `.ema_dev/runtime`, Mongo/LanceDB, migration and recovery safety |

## Dispatch Contract

- The primary Codex thread acts as `ema_leader`; it remains accountable for the final diff and verification.
- Single-domain tasks go to the owning specialist. Cross-domain work proceeds contract/backend, then UI or channels, then independent QA.
- Read-heavy or non-overlapping tasks may run in parallel. Shared-file edits and dependency chains are serialized.
- No more than three subagents run concurrently in this repository.
- Core service, database, scheduler, actor, memory, or world changes require an Ops baseline and post-change persistent-data check.
- Subagent summaries are not acceptance. The primary thread inspects changes and observed test results before completion.

## Persistent Safety

The repository `AGENTS.md` is authoritative. `.ema_dev/runtime` remains the fixed development data root and must not be deleted, rebuilt, replaced, or opened by concurrent writers. Secrets and private messages must not enter prompts, logs, commits, or this document.

## Migration Boundary

- Codex role definitions live in `.codex/agents/`; reusable workflows live in `.agents/skills/`.
- Penguin agent definitions and histories remain untouched as rollback evidence. Do not copy `.vault.toml`, API keys, provider configuration, raw chats, or trace files into this repository.
- New EMA engineering tasks initiated in Codex use this team. Penguin must not orchestrate concurrent writes to the same files or runtime during a Codex task.
- Historical product state belongs in versioned project, quality, and operations documents. Add only durable ownership or coordination decisions here.

## Migration Record

- 2026-07-27: Migrated the EMA supervisor and six specialist role definitions from Penguin semantics to project-scoped Codex custom agents. Added bounded concurrency, project skills, persistent-data gates, and a Codex-owned coordination contract. Penguin assets were retained unchanged for rollback/reference.

