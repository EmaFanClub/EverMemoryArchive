# @prism-shadow/EverMemoryArchive

## Overview

This package defines EMA’s [public entry points](package.json). Its [build](build.mjs) includes the [implementations](../../specs/ARCHITECTURE.md#2-monorepo-package-topology) and the [`ema` command](../ema-cli/src/bin.ts). Install just this package; do not import the private workspace packages.

Use [`@prism-shadow/EverMemoryArchive/actor`](src/actor.ts) for the Node host, [`/action`](../ema-action/src/index.ts) for a turn’s `post` targets and `act` handlers, and `/world-sdk` for adapter contracts. The host still checks each call. Browser clients use `/scene` for perception and [`/action-motion`](../ema-action-motion/src/index.ts) for motion; `/expression` points to the same implementation. The root API, `/training` and `/prompts` remain available.

The [ActorLoop](../ema-actor/src/runtime/actor/service.mjs) tracks time and notices with or without a residence. A residence is an optional World, such as [HD0](../../plugins/ema-world-room-hd0/README.md). [Room](../../docs/reference/world.md#hd0-与-room) is a visitor interface, not a requirement for running an Actor. Neither this package's root nor `/world-sdk` exports HD0 actions.

## Installation

```bash
pnpm add @prism-shadow/EverMemoryArchive
```

## Quick Start

### 1. Create a New EMA Companion Agent

```typescript
import { generateEmaAgent, EMA_AGENT_PRESETS } from "@prism-shadow/EverMemoryArchive";

// Generate using a preset or custom config
const result = generateEmaAgent({
  id: "my_ema_companion",
  name: "Ema",
  title: "Lifelong AI Companion",
  warmthLevel: "warm",
  relationshipRole: "lifelong_companion",
});

console.log(result.systemPrompt); // Complete system prompt
console.log(result.agentsMd); // Content for agent_state/AGENTS.md
console.log(result.metadata); // Agent metadata
```

### 2. Install Personality Feature into an Existing Penguin Agent

```typescript
import { installPersonalityFeatureToAgentsMd } from "@prism-shadow/EverMemoryArchive";

const existingAgentsMd = `# Code Reviewer\nYou review pull requests thoroughly.`;

const updatedAgentsMd = installPersonalityFeatureToAgentsMd(existingAgentsMd, {
  warmthLevel: "warm",
  relationshipRole: "empathetic_collaborator",
  personalityTraits: [
    "Attentive to user coding preferences",
    "Encouraging during difficult debugging sessions",
    "Seamless memory of past architecture decisions",
  ],
});

// The updated AGENTS.md now contains an isolated, non-destructive EMA personality block!
```

### 3. Presets Included

- **Companion Presets:**
  - `warm_companion`: Deeply empathetic, caring, and attentive companion.
  - `curious_explorer`: Thought partner eager to explore knowledge and philosophy.
  - `creative_copilot`: Imaginative muse for writing, art, and coding.
  - `mindful_mentor`: Calm, reflective, and grounding guide.

- **Personality Feature Presets:**
  - `empathetic_collaborator`: Adds collaborative warmth to engineering and technical agents.
  - `attentive_assistant`: Adds proactive care and schedule sensitivity to assistant agents.
  - `mindful_researcher`: Adds continuous intellectual dialogue memory to research agents.

---

## License

Apache-2.0 © Ema Fan Club
