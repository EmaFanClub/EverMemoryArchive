# @penguinharness/use-ema

UseEma runs inside Penguin. Each companion has one [ActorLoop](../ema/runtime/actor/service.mjs), one foreground session and its own memory. The loop can observe time, hear from connected Worlds and use authorized actions without a home or Room. The World child hosts the active adapters; a paired visit starts Room on demand. See [startup and shutdown](../../docs/reference/boot.md).

> Penguin Hybrid Plugin & Multi-Companion Studio for **EverMemoryArchive (EMA)**.
> Open **EMA Studio** from the default Agent in Penguin’s default project.

---

## First run in Penguin

Already using Studio? Check the [upgrade path](../../docs/reference/migration.md#升级工坊) first. If you still use 0.1.2, read [the archive notes](#upgrading-from-012) before installation.

1. Under **Assets** in the [latest release](https://github.com/EmaFanClub/EverMemoryArchive/releases/latest),
   copy the link to `penguinharness-use-ema-<version>.tgz`. As an administrator, open
   **插件市场 → 导入插件 → 链接** in Penguin Desktop, paste the package link and
   click **安装**. The host needs network access and npm.
   If you have just installed Node.js for npm, restart Penguin first.
   A home is optional. To use [HD0](../ema-world-room-hd0/README.md), enable it as
   the only residence on the companion's host. At startup, UseEma connects exactly
   one eligible residence. With none or several, companions run without a physical scene.

   On the plugin’s detail page, choose **安装到 Agent** for the default Agent in the default
   project. For an existing installation, apply **更新** there. Restart if prompted.
   Set a default chat model. For autonomous turns, set its input, cached input and output prices.
2. Open **EMA Studio**. The first conversation is with **Ema**, the setup assistant.
   **修改 → 创建伙伴** opens an editor in that chat. Or tell Ema *Create a companion
   named Mira who calls me Rain*. Asking Ema uses a model. Review and save the same card yourself.
3. Pick Mira in **Studio’s sidebar** to talk to her directly. **查看** opens her
   records. Select **问 Ema** to switch back. Drafts stay separate
   in this tab. Messages to Ema do not enter Mira’s memory or trigger a turn for her.

In [this version of Studio](../../docs/reference/boot.md#工坊里的对话), if there are no
companions, choose **手动创建伙伴** on Ema’s welcome screen. Leave the
permanent ID blank to generate it. After saving, choose **和Mira聊聊** to chat.
Older releases may require an ID and show just the name.

**Already have a companion on another machine?** Open [the updated local Studio](../../docs/reference/migration.md#升级工坊)
as an administrator with access to Penguin’s default project. Select the name
in the sidebar. Extra labels distinguish namesakes. If the machine is offline, use **机器管理**
to connect it, then return to Studio. If the list still shows an error, select
**重试**. Other conversations remain usable while the list loads.
The Actor, World, settings and save stay on the original host. Messages never
switch to a local namesake. Choose **进入房间** for an [already paired home](../ema-world-room/README.md#live-rooms-on-penguin-desktop).

In this build, first publication starts autonomous activity using the configured budget.
For administrators, **伙伴设置 → 自主活动** and **查看 → 自主活动** open the same
controls. Pausing autonomous activity leaves chat available.
Select the paused notice or **日常作息 → 管理自主活动**, then **启动** to resume.
Room and QQ are optional.

While Mira’s chat is visible, Studio checks for new messages about every five seconds.
External messages show the source and sender (for example, **QQ 群聊 · 小林**)
instead of appearing as your own. A display name is not proof of identity.

A **对话模型** override applies only to your account, project and chosen companion in Studio.
Save **跟随角色** to clear it without changing Ema’s model or the companion’s defaults.

### Upgrading from 0.1.2

Stop older processes writing to the same companion folders first. Update the plugin and
your World adapters together. **Updating the library alone leaves the Agent’s copy in place.**
Apply the update to the default Agent and reopen EMA Studio. Check for the `ema` workbench
and both skills, `ema-teacher` and `ema-world`. Use a desktop or password administrator
session to save settings. Penguin’s ZIP importer is not a local installer for release `.tgz` files.

The first write to each legacy archive imports its chat and receipts into `actor.sqlite`.
The old files will not receive new turns. Do not mix writers, delete the database or
point an older version at the migrated archive. See [migration and recovery](../../docs/reference/migration.md).

### Optional speech

The administrator can open **修改 → 设置语音** from a local or HTTPS
Studio page. Enter the shared MiniMax key in the settings form, never in a message.
In a companion’s chat, use **伙伴设置 → 调整音色** to choose a **public voice ID** or restore the default.
This neither synthesizes audio nor sets a global default.
Studio can remove only credentials it created. Maintain external key files or mixed voices
where they were configured.

## Setup with Ema

Ema is the teacher in Studio, not another companion. Your local Ema manages local
companions. The internal identifier is `teacher` and the skill is `ema-teacher`.

Studio restores recent messages from the current administrator’s linked Penguin session on the
default Agent in the default project. If there is no valid session, sending your first message
creates one. A waiting indicator is not a save confirmation. If Penguin requests approval,
review the action before allowing or declining it. Errors and interruptions appear as status
messages, not as Ema’s replies.

Opening **修改** in Ema’s chat or **伙伴设置** and **查看** in Mira’s chat does not call a model.
**试试这句话** only fills a draft. Sending it to Ema uses a model; autonomous turns
and speech synthesis can incur separate charges.

For *Have Mira call me Rain*, Ema can open a prefilled **资料与称呼** editor in her reply.
Studio resolves Mira locally and requires a unique match. Check the name, edit the proposed
term and save, or cancel. This sets a preference for how Mira addresses you, not her name
or a scripted line. Each reply can propose one edit. You choose any backup file, enter
credentials in the settings form and confirm sensitive changes yourself. A completed proposal
shows its result in the original reply. An old proposal with no bound target cannot be applied.
Changing the name or form of address shows both values, e.g. *Rain → River*.
Reopening Mira’s chat shows the last successful change for her in your account and project.
This receipt does not rewrite the previous conversation.

Your next message to Ema can include a count of completed changes and up to six recent entries.
Manual edits disclose only the type of change within your account and project. Proposals stay in
the original chat. If you change *Rain* to *River* on Ema’s card and save, the receipt identifies
Mira and the saved term *River*, not the draft. It records that save, not necessarily the current
setting. No extra model call is made. An interrupted reply or lost acknowledgment can leave
the summary pending. Queries, cancellations and failed saves do not count.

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

```
packages/use-ema/
├── src/
│   ├── index.ts          # Penguin Hybrid Plugin (cards/workbenches/HttpModule.routes)
│   ├── routes.ts         # Hono router mounted at /api/plugins/@penguinharness/use-ema
│   └── module.ts         # Studio backend logic & route handlers
├── workbenches/
│   └── ema/              # Studio workbench: host-compiled Penguin UI, prebuilt controllers from studio/
│       ├── package.json
│       ├── index.ts
│       └── ui/
├── icon.png              # Plugin card icon
├── ifaces.json           # Generated by penguin-gen-ifaces
└── tests/
    └── workbench.spec.ts
```

## Build & Test

From the workspace root, run `pnpm --filter @penguinharness/use-ema typecheck`
and `pnpm --filter @penguinharness/use-ema test` after installing dependencies.

**Check a built plugin without packing.** Use Node 24, a fresh temporary working directory
and an isolated environment: set `HOME` and `USERPROFILE` to that directory and
`PENGUIN_API_URL` to `https://penguin.invalid`. Use absolute paths:

```sh
node /path/to/repo/e2e/use-ema.install.mjs /path/to/repo/packages/use-ema
```

The check loads the same data twice. Replaying creation as a desktop administrator must
keep the companion paused, preserve her allowance and chat, and register her only once.
Registration and model output are simulated. This does not exercise the desktop installer.

`pnpm test:e2e` runs the separate [Electron journey](../../e2e/use-ema.e2e.test.ts)
through creation, chat selection, pause/resume and editing. It skips without a display,
Penguin’s built Electron driver or desktop entry. A skip is not a passing desktop check.

For a release, `pnpm pack:studio` builds, checks and writes the tested tarball to
`dist/penguinharness-use-ema-<version>.tgz`. It does not publish it.

## License

Apache-2.0 © Ema Fan Club

### 修改 → 出场设定

从「书页与耳机」开始，或自己勾选角色底色、填写「多留意」和「通常略过」。预览展示将交给角色的偏好说明。未确认的草稿只留在当前页面，切换角色互不影响。

- 选择「核对并应用 → 确认应用」后，角色在下次对话或独处时能看到这份补充。修订时间不代表兴趣开始的时间，不改写过去的经历。
- 口味不筛选标题，也不改变[公共书架](../../docs/reference/world.md#公共书架)的来源授权。角色可以挑感兴趣的内容，也可以什么都不读。
- 版本按角色保存在角色目录的 `origin-taste.json`，最多保留 8 版，可核对恢复或停用补充。迁移时请单独保留这个文件；不是知识库或训练产物。
