# @penguinharness/ema-studio

**EMA Studio** registers Penguin’s [`ema` workbench](src/index.ts) and onboarding card. It uses the [EMA service](../use-ema/README.md) for companion data, permissions and actions. Closing Studio does not stop companions.

## First run in Penguin

**New installations only.** If `use-ema` already owns the `ema` workbench, keep the existing installation. Penguin cannot transfer ownership in place. Do not install another `ema` over it or edit the original directory. See [migration limits](../../docs/reference/migration.md#升级工坊).

1. Use **插件市场 → 导入插件 → 链接** as an administrator to import both
   `penguinharness-use-ema-<version>.tgz` and `penguinharness-ema-studio-<version>.tgz`
   from a [release](https://github.com/EmaFanClub/EverMemoryArchive/releases) that contains both. The host needs network access and npm.
   Choose **安装到 Agent** for **each** plugin on the default Agent in the default project.
   The service supplies the `ema-teacher` skill and `ema.setup` command. Studio supplies
   the `ema` workbench. Set a default chat model and, for autonomous turns, its input,
   cached input and output prices.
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

**Already have a companion on another machine?** Open [local Studio](../../docs/reference/migration.md#升级工坊)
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

Archive compatibility does not transfer ownership of an existing workbench.
Never run two writers against the same companion folders.

The first write to each legacy archive imports its chat and receipts into `actor.sqlite`.
The old files will not receive new turns. Do not mix writers, delete the database or
point an older version at the migrated archive. See [migration and recovery](../../docs/reference/migration.md).

### Optional speech

An administrator can configure MiniMax in **Penguin Settings → Plugins → EMA Service**.
Studio uses that server setting only when the project has no `[senses.tts]` section.
Existing project settings stay in place and are not shared automatically. Never send a key to Ema.
In a companion’s chat, use **伙伴设置 → 调整音色** to choose a **public voice ID** or follow
the project default, if any. Saving a voice does not synthesize audio.
See [Studio voice and local Live2D](STAGE.md).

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

## Build & Test

The [workbench entry](workbenches/ema/index.ts) serves the health check. Penguin compiles the views in `workbenches/ema/ui/`; the [browser bundle](tsup.config.ts) starts at [`studio/main.ts`](studio/main.ts). The [service routes](../use-ema/src/routes.ts), including the companion list at `/personas`, keep the existing `/api/plugins/@penguinharness/use-ema` prefix.

After `pnpm build`, run `pnpm --filter @penguinharness/ema-studio typecheck` and `pnpm --filter @penguinharness/ema-studio test` from the workspace root.

To check a built workbench without packing, follow the [isolated service check](../use-ema/README.md#build--test) with `plugins/ema-studio` as the input directory. This checks the registration and UI files, not a live installation.

`pnpm test:e2e` runs the separate [Electron journey](../../e2e/use-ema.e2e.test.ts)
through creation, chat selection, pause/resume and editing. It skips without a display,
Penguin’s built Electron driver or desktop entry. A skip is not a passing desktop check.

For a release, `pnpm pack:studio` checks and writes the service and workbench as two separate archives under `dist/`. It does not publish them.

## License

Apache-2.0 © Ema Fan Club
