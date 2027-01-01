# @penguinharness/use-ema

**EMA service for Penguin.** A companion can run without [Studio](../ema-studio/README.md), a residence or Room. [Incoming messages and private chat](../../packages/ema-actor/src/world.ts) share one session with [observations](../../packages/ema-actor/src/observation.ts). The host checks permissions. The Actor decides whether to speak or act; the World reports what actually happened. See [startup and shutdown](../../docs/reference/boot.md).

## First run in Penguin

Install `@penguinharness/use-ema` on the companion’s host. It provides the [authenticated API](src/routes.ts), Actor tools, the [administrator CLI](#administrator-cli) and the `ema-teacher` and `ema-world` skills. For a new installation with the `ema` workbench, also install [Studio](../ema-studio/README.md#first-run-in-penguin) from the same release. If this service already owns the workbench, [keep the existing installation](../../docs/reference/migration.md#升级工坊).

A home is optional. To use [HD0](../ema-world-room-hd0/README.md), enable it as the only residence on the companion's host. At startup, UseEma connects exactly one eligible residence. With none or several, companions run without a physical scene.

## Administrator CLI

Administrators can also use these commands directly. Ema proposes edits in Studio instead.

- `penguin ema setup inspect` — list companions and mounted adapters. Inspect one with
  `penguin ema setup inspect qqbot`. No outbound probes, messages or synthesis.
- `penguin ema setup create <id> --name <name> --confirm` — register, sync, then start
  autonomous turns on first publication. Confirm background model spend first; add `--pause` for text only.
  A requested allowance belongs on the initial create command, before the first model request.
  Replaying creation does not restart a paused companion or change an existing allowance.
- `penguin ema setup actor <id>` — check one writer. Use `--pause --confirm` or
  `--resume --confirm` to change its persistent setting.
- `penguin ema setup budget <id>` — read both caps. On create or budget, pass
  `--daily-cny 0.25 --monthly-cny 2 --confirm` or just the authorized field. This uses Studio's
  fixed estimate of 7.25 CNY/USD, rounded **down** to four USD decimals. Zero blocks autonomous
  spending. Other companions and project defaults are unchanged. If creation reports
  `budget_not_saved`, check the companion’s status, save the allowance and confirm any resume separately.
- `penguin ema setup voice <id>` — inspect Studio synthesis. Given a configured MiniMax key,
  choose a public voice ID with `--select "<voice-id>" --confirm`, or restore the default
  with `--inherit --confirm`. This does not audition, change QQ, or validate the ID upstream.
- `penguin ema setup bind <world> --persona <id> --confirm` — only a ready adapter
  with an unoccupied default. Re-read the active and saved target. This is not a delivery receipt.

The setup charge for management commands is part of essential spending, not the companion’s
leisure allowance. It is a **partial estimate**: Penguin's priced usage from a successful inspection to the next confirmed
change in that management session (within two minutes). Checking status, budget or voice starts
a new interval for that companion only. Keep other tasks out of this session; the host
reports session totals, not the purpose of each request. Unpriced usage, unconfirmed
changes and creation replays are not attributed. Opening the dashboard does not bill again.

A companion managed by the plugin runs in Penguin's own JavaScript runtime. No separate Python or Node.js
installation, PATH setup, Room, browser, or QQ binding is required. Configure the default
Penguin chat model with explicit per-token pricing.
The plugin reserves against the companion's leisure limits before asking the model. Without a usage
receipt the reservation remains. An offline writer and a successful text registration can coexist.
The plugin restores enabled roles when Penguin restarts. Closing Room does not stop them.

Requires the default project, a listed plugin and an administrator. Session calls also
require the installed management skill. `--confirm` records intent, not an authorization grant.
Adapters can opt into local inspection via `EmaWorld.setupStatus()`; expose `defaultBinding`
and implement `setDefaultPersona` to support live default binding. Room is a separate workbench, not a missing connector.

## Package Structure

- [Plugin setup](src/index.ts) supplies the project and installed extensions to [`startEma`](../../packages/ema/src/main.ts). It mounts the [management API](src/routes.ts), [Actor tools](../../packages/ema-actor/src/mcp.ts) and administrator commands in Penguin’s process.
- The application owns the [actors](../../packages/ema/src/actors/actor-host.ts), [inbox](../../packages/ema/src/inbox/inbox.ts) and child processes. [World](../../packages/ema/src/world/world-client.ts) starts with the application; [Room](../../packages/ema/src/world/children.ts) starts only on a paired visit. See [startup and shutdown](../../docs/reference/boot.md).
- [Room](../ema-world-room/src/device.ts) checks device pairing before the [service](../../packages/ema/src/world/children.ts) starts a visit. On shutdown, Room, companions and the inbox release their resources while World is still available.

## Build & Test

After installing dependencies, build the service's workspace dependencies. From the workspace root:

```sh
pnpm --filter "@penguinharness/use-ema^..." run build
pnpm --filter @penguinharness/use-ema typecheck
pnpm --filter @penguinharness/use-ema test
```

**Check a built plugin without packing.** Use Node 24, a fresh temporary working directory
and an isolated environment: set `HOME` and `USERPROFILE` to that directory and
`PENGUIN_API_URL` to `https://penguin.invalid`. Use absolute paths:

```sh
node /path/to/repo/e2e/use-ema.install.mjs /path/to/repo/plugins/use-ema
```

The check loads the same data twice. Replaying creation as a desktop administrator must
keep the companion paused, preserve her allowance and chat, and register her only once.
Registration and model output are simulated. This does not exercise the desktop installer.

## License

Apache-2.0 © Ema Fan Club
