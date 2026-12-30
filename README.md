<h1 align="center">EverMemoryArchive (EMA)</h1>

<p align="center">
  <strong>让你所爱的角色陪你共度一生</strong><br>
  <em>We build lifelong AI companions that grow, remember, and evolve with you.</em>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Node.js-24-339933?logo=node.js&logoColor=white" alt="Node.js">
  <img src="https://img.shields.io/badge/pnpm-12-F69220?logo=pnpm&logoColor=white" alt="pnpm">
  <img src="https://img.shields.io/badge/TypeScript-5.7%2B-3178C6?logo=typescript&logoColor=white" alt="TypeScript">
  <img src="https://img.shields.io/badge/License-Apache--2.0-blue.svg" alt="License">
</p>

---

**[EMA Reference · API 与架构参考](docs/reference/README.md)** — Trace startup, Actor Session, memory, and resource ownership. Run `pnpm docs:reference` for the searchable source, plugin, HTTP, and CLI indexes. [维护与校验](docs/reference/maintain.md)

## 🌟 Introduction

**EverMemoryArchive (EMA)** gives each companion one continuing history across conversations and places. A companion reading in her room can get a question on QQ, finish the page and decide how to reply. Changing where you talk does not create a new companion or give other people access to her history.

**[Start in EMA Studio](packages/use-ema/README.md#first-run-in-penguin)** · Copy the link to `penguinharness-use-ema-<version>.tgz` from the [latest release](https://github.com/EmaFanClub/EverMemoryArchive/releases/latest). In Penguin Desktop, import it via **插件市场 → 导入插件 → 链接** (requires npm on the host), then **apply it to the default Agent** in the default project. Use **修改 → 创建伙伴** and pick your companion in Studio’s sidebar. Select **Ema** for setup help. Opening settings and viewing records do not call a model.

**[Upgrading](docs/reference/migration.md)** · Apply the workbench update to the Agent as well as updating the plugin library. A companion stays on her original host. For a [paired home](packages/ema-world-room/README.md#live-rooms-on-penguin-desktop), update both ends of the visit together. See the [release notes](CHANGELOG.md) before changing a running host.

**Design / 设计** · [多 Agent 协作协议：单一 Actor、推理预算与响应时延](rfcs/RFC-0010-shared-identity.zh.md) · [Multi-Agent Coordination Protocol: One Actor, Inference Budgets and Response Latency](rfcs/RFC-0010-shared-identity.md) · [All RFCs](rfcs/README.md)

---

## 📦 Packages in this Repository

This repository is organized as a `pnpm` monorepo:

| Package                                     | Path               | Description                                                                                                                                 |
| ------------------------------------------- | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| [`@prism-shadow/EverMemoryArchive`](packages/ema) | `packages/ema` | Core system prompt & configuration library for creating EMA agents or installing personality features into existing Penguin agents. Includes the [Party listener](packages/ema/PARTY.md). |
| [`@penguinharness/use-ema`](packages/use-ema) | `packages/use-ema` | Penguin Hybrid Plugin (`ifaces.json`, `HttpModule.routes`, `workbenches/ema` with `card.onboarding: "ema"`) providing the Multi-Companion Studio. [Studio voice and local Live2D](packages/use-ema/STAGE.md). |

---

## 🚀 Build from source

### Prerequisites

- Node.js 24
- pnpm 12.16.1 (pinned in `package.json`)

### Installation

```bash
# Clone the repository
git clone https://github.com/EmaFanClub/EverMemoryArchive.git -b next
cd EverMemoryArchive

# Install dependencies across all packages
pnpm install

# Build all packages
pnpm build

# Run unit tests
pnpm test

# Typecheck TypeScript source
pnpm typecheck
```

---

## 🛠️ Monorepo Scripts & Single-TOML Training CLI

All dataset washing, supervised causal persona training, and persona management accept a **single `.toml` configuration file** (see the full guide in [docs/TRAINING.md](docs/TRAINING.md)):

```bash
# 1. Wash dataset (takes the single TOML config + prompt describing what to wash)
pnpm wash --config personas/sakana-kawaii/persona.toml --prompt "清洗日常陪伴与自主意识剧本，对齐第一人称<OS>与零括号口语<Action>"

# 2. Execute training (takes the single TOML config + training prompt)
pnpm train --config personas/sakana-kawaii/persona.toml --prompt "重点强化一逗到底的绵密逗号语流，零括号动作旁白，把动作100%融进口语台词"

# 3. Manage persona (init / show / sync from the single TOML config)
pnpm persona --config personas/sakana-kawaii/persona.toml
pnpm persona sync --config personas/sakana-kawaii/persona.toml --prompt "同步训练结果至 Penguin Agent"
```

Workspace build & test scripts:

- `pnpm build`: Compiles TypeScript packages (`@prism-shadow/EverMemoryArchive` and `@penguinharness/use-ema`).
- `pnpm typecheck`: Performs full type-checking with `tsc --noEmit`.
- `pnpm test`: Runs Vitest across all test suites.
- `pnpm format`: Formats code with Prettier.
- `pnpm format:check`: Verifies code formatting.

---

## 💬 Community & Support

- **Discord:** [EmaFanClub](https://discord.gg/rHQNadCrTv)
- **QQ Group:** 1102326235

---

## 📄 License

Licensed under the [Apache License, Version 2.0](LICENSE).
Copyright © 2026 Ema Fan Club.
