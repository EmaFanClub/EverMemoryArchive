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

**[Start in EMA Studio](plugins/ema-studio/README.md#first-run-in-penguin)** · For a new installation of this version, apply both `use-ema` (service) and `ema-studio` (workbench) to the default Agent in Penguin’s default project. Choose **修改 → 创建伙伴** and pick your companion in Studio’s sidebar. [The service](plugins/use-ema/README.md) can run companions without Studio, Room or a residence.

**[Existing installations](docs/reference/migration.md#升级工坊)** · If `use-ema` already owns the `ema` workbench, keep it in place. Penguin cannot transfer ownership to the separate Studio plugin in place. Check the [release notes](CHANGELOG.md) before changing a running host.

**Design / 设计** · [多 Agent 协作协议：单一 Actor、推理预算与响应时延](rfcs/RFC-0010-shared-identity.zh.md) · [Multi-Agent Coordination Protocol: One Actor, Inference Budgets and Response Latency](rfcs/RFC-0010-shared-identity.md) · [All RFCs](rfcs/README.md)

---

## 📦 Packages in this Repository

The [EMA application](packages/ema/src/main.ts) and [CLI](packages/ema/src/cli/bin.ts) use the same [workspace capabilities](specs/ARCHITECTURE.md#2-monorepo-package-topology). The Penguin plugin includes the application. The published command package has no library exports.

| Package                                     | Path               | Description                                                                                                                                 |
| ------------------------------------------- | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| [`@prism-shadow/EverMemoryArchive`](packages/ema) | `packages/ema` | [Application lifecycle](packages/ema/src/main.ts) for the host; [`ema` command](packages/ema/src/cli/bin.ts) for the terminal. |
| [Workspace capabilities](specs/ARCHITECTURE.md#2-monorepo-package-topology) | `packages/ema-*` | Private packages used directly by the CLI and plugins. For example, [World](packages/ema-world) provides the [Party listener](packages/ema/PARTY.md). |
| [`@penguinharness/use-ema`](plugins/use-ema) | `plugins/use-ema` | Loads EMA in Penguin and connects the API, permissions, management commands and skills. |
| [`@penguinharness/ema-studio`](plugins/ema-studio) | `plugins/ema-studio` | Optional `ema` workbench for creation, private chat and management. [Studio voice and local Live2D](plugins/ema-studio/STAGE.md). |
| World plugins | `plugins/ema-world-*` | Optional [HD0 residence](plugins/ema-world-room-hd0), [Room visitor](plugins/ema-world-room), [Real World](plugins/ema-world-real), [VRChat](plugins/ema-world-vrc), [QQ](plugins/ema-world-qqbot), [Bilibili](plugins/ema-world-bilibili) and [Web](plugins/ema-world-web). |
| Persona plugins | `plugins/ema-persona-*` | Character cards for [Aoi Rei](plugins/ema-persona-aoi-rei) and [Sakana](plugins/ema-persona-sakana). |
| [`@prism-shadow/ema-places-telegram`](plugins/ema-places-telegram) | `plugins/ema-places-telegram` | Optional terminal command for private reading recommendations. No Penguin service or chat bot. |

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

- `pnpm build`: Builds the workspace packages.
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
