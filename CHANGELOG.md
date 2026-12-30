# Changelog

All notable changes to EverMemoryArchive (EMA) and its PenguinHarness plugins are documented here.

## [0.2.1]

### Find a companion on another machine

- Choose a companion by name in Studio. The sidebar adds a source or ID only for namesakes. For administrators with access to the default project, Studio requests lists only from authorized, connected machines identified by this device’s Room pairing or explicitly listed for `use-ema` in that project. Conversations and archives stay on the original host.
- If a machine is unavailable, Studio keeps your selection and offers a retry instead of sending to a local companion with the same ID. Each conversation keeps its own draft. Retrying an uncertain send reuses the original turn ID.
- Use Room to visit a paired home. The destination is checked before opening. With the updated pairing software, watching alone does not announce a visit. A live picture does not by itself confirm that interaction is available.

### Upgrading from 0.2.0

1. Stop old writers and preserve the complete companion state, including SQLite journals, before upgrading a host. Update `@penguinharness/use-ema` and its installed World adapters together. Apply the update to the intended project and Agent, not just to the plugin library. Studio (`2026.12.30.4`) and Room (`2026.12.30.3`) are separate workbenches.
2. Chat alone needs no archive migration if the other machine already serves the roster and private messages. For a paired visit, update Room, the visitor program and the resident host together. Remote interaction requires `room-v2` at both ends; local `@actor` homes use IPC. Reopen Room after updating. A chat connection does not grant permission to enter a home.
3. Do not register an existing resident a second time. Check the original archive, permissions and reading position before resuming autonomous activity. New writes can migrate stored receipts, input queues and long-term memory. Do not run both versions against one archive or downgrade it in place. See the [migration guide](https://github.com/EmaFanClub/EverMemoryArchive/blob/v0.2.1/docs/reference/migration.md).

## [0.2.0]

### One companion across conversations

- A companion carries one history between Studio, Room and external conversations. Who can receive a message is still checked separately. Use separate companions when their histories must be isolated.
- Direct messages enter the companion’s queue without waiting for a background observation. Changes that catch her attention can bring back earlier conversations. In a shared Room, a confirmed choice such as a nod can reach the scene before the spoken reply.
- Choose a companion in **EMA Studio’s sidebar**. The open conversation checks for new messages while visible. External messages, such as QQ group posts, show their source and sender separately from your own messages. Switching chats keeps each draft in this tab.
- **修改** opens an editor in the conversation; **查看** opens the selected companion’s records. These controls need no model. For setup help, switch to **Ema**. Processing and failure notices are shown separately from her replies. Chatting with Ema, speech synthesis and autonomous turns can incur separate usage.
- Ema can prefill the same editor. You review and save the change. Saving does not call Ema, and your conversation with her stays out of the companion’s history. Your next message to Ema can carry a summary of completed changes, including the actual term of address saved from a proposal in that chat.

### Upgrading from 0.1.2

1. Stop older processes that write to the same companion directories. Update `@penguinharness/use-ema` and installed World adapters together. In Penguin Desktop, an administrator can paste the [Studio release asset URL](https://github.com/EmaFanClub/EverMemoryArchive/releases/download/v0.2.0/penguinharness-use-ema-0.2.0.tgz) under **插件市场 → 导入插件 → 链接 → 安装**. This requires npm on the Penguin host. Do not upload the `.tgz` as a ZIP.
2. **Apply the update to the default Agent in the default project.** Updating the library alone leaves the old Studio copy in place. Reopen EMA Studio and check for both `ema-teacher` and `ema-world`.
3. Existing companion directories stay in place. The first write imports chat and private-turn receipts into `actor.sqlite`. The old files no longer track progress. Do not run both versions against the same archive or downgrade in place.
4. Review custom prompts and skills. Companions now use `post`, `act` and `recall`; old reply tags are text, not actions. A send request is not proof of delivery. Check the destination before retrying an uncertain send.

### Integration changes

- Penguin hosts the Actor instead of the standalone Life process. World adapters export `WORLD_ID` and `createWorld` and use `ctx.access` for cross-World access. Standalone hosts must supply `ctx.inputBatcher` if they need a local input queue.
- The legacy `/persona/session` route, activity registry and surrogate sender are gone. Use actor self-scheduling for new reminders and `commitProactiveDelivery` for acknowledged sends. Saved promises still load; single-turn session forks and automatic promise extraction are removed.
- Import offline training tools from `./training` and select candidates and teacher explicitly. The core entry no longer re-exports the CLI or test harness. The `ema` command and repository replay tests remain available.

## [0.1.2] - 2026-12-10

### Highlights

- **Horizontal World Plugins (`@penguinharness/ema-world-bilibili` & `@penguinharness/ema-world-web`)**: extracted Bilibili and Web Room into official horizontal World plugins registered via `UseEmaPlugin.worlds`, allowing `bilibili` and `web` contributions to cleanly override built-in fallbacks without route duplication or unused plugin-store SQLite files.
- **Zero-npm Direct Install Across All 6 Plugins**: cleared all runtime `dependencies` and marked `@prismshadow/penguin-core` as optional peer across all 6 `@penguinharness/*` packages so PenguinHarness Desktop App environments without `npm` can install every EMA plugin directly (`npmNeededBecause === []`).
- **PenguinHarness Built-in Browser Integration + Native Node 24 CDP Driver**: Bilibili World now reuses PenguinHarness's `/api/builtin-browser` (Desktop Electron browser or paired Chrome extension / remote hub relay) first, with a zero-dependency Node 24 native CDP fallback on headless servers and optional `playwright` fallback — zero `playwright` install required.
- **Bilibili Auth & Multi-Backend Robustness**: added in-page `/x/web-interface/nav` auth verification and `browser_managed` persistence across daemon restarts for Penguin `chrome`/`hub` backends where raw cookie CDP is refused (`403 cdp_refused`), fixed QR code key alignment, single-tab reuse, and in-page dynamic publish capture.
- **Packaging & Release Reliability**: bundled `dist/silk.wasm` in `@penguinharness/use-ema` for offline SILK v3 voice encode/decode, switched `.github/workflows/release.yml` to `pnpm pack` (resolving `workspace:*`), and added zero-npm + `silk.wasm` pre-flight gates in `scripts/release.mjs`.

## [0.1.1] - 2026-12-10

### Highlights

- **Official QQBot World Plugin (`@penguinharness/ema-world-qqbot`)**: horizontal World plugin registered via `UseEmaPlugin.worlds`, supporting WebSocket Gateway & HTTPS Ed25519 Webhook, voice/media handling, connection self-healing, and group proactive permission detection.
- **Conversation Flow & Multi-Moment Proactive Companionship**: organic circadian rhythm scheduler (`08:00 ± 30m` morning wake, quiet hours, event-driven open-loop follow-up, graceful decay on unanswered streaks, silent idle wakeup handling without false failures) and full-stack behavioral test harness (`EmaTestHarness`).
- **Dual-Track Budget & Multimodal Senses**: SQLite-backed Essential vs. Leisure budget ledger with media sense caching, per-category usage breakdown, and inline debounced RMB cap editing in Studio UI.
- **Modularized Studio & Strict TypeScript Frontend**: decomposed `use-ema` backend into focused service/route modules, migrated Studio frontend to strict TypeScript bundled via `tsup`, widened desktop layout, moved daily rhythm into the Persona view, and streamlined Chinese UI copy.
- **Automated Release Pipeline (`scripts/release.mjs`)**: one-command `pnpm release <version>` script that validates, bumps, tags, waits for GitHub Release tarballs, and opens the `Prism-Shadow/penguin-harness-plugins` index PR automatically.

## [0.1.0] - 2026-12-06

### Packages

- `@prism-shadow/EverMemoryArchive` (`packages/ema`): core EMA library, CLI (`ema wash / train / persona`), TOML config bootstrap (`ensureEmaGlobalConfig`), optional `playwright` peer dependency, and Windows/WSL sandbox & path fixes.
- `@penguinharness/use-ema` (`packages/use-ema`): self-contained Penguin Hybrid Plugin shipping the 4-step Multi-Companion Studio (`1 设定 › 2 训练 › 3 使用 › 4 接入`), `card.onboarding = "ema"`, real EMA PNG/SVG icons, composer-footer model picker (Gemini priority: `neon > argon > gemini-3.8-flash > carbon > ...`), and the `UseEmaPlugin.personas` DI contribution slot with explicit card import (`GET /persona-cards`, `POST /persona/import`).
- `@penguinharness/ema-persona-aoi-rei` (`packages/ema-persona-aoi-rei`): built-in character card plugin for 苍星怜 (`aoi_rei`) registered via `UseEmaPlugin.personas`.
- `@penguinharness/ema-persona-sakana` (`packages/ema-persona-sakana`): built-in character card plugin for 大肥鱼 (`sakana-kawaii`, v2.2.0) registered via `UseEmaPlugin.personas`.
