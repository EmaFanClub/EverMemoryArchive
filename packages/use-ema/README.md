# @penguinharness/use-ema

UseEma runs inside Penguin. It owns one attached World process (one Hub, all installed adapters) and one on-demand attached Room process. Perception, attention, a single Actor Session per companion, and memory stay in UseEma. See [startup and shutdown](../../docs/reference/boot.md).

> Penguin Hybrid Plugin & Multi-Companion Studio for **EverMemoryArchive (EMA)**.
> Open **EMA Studio** from the default Agent in Penguin’s default project.

---

## First run in Penguin

Already using Studio? Read [Upgrading from 0.1.2](#upgrading-from-012) **before** installation.

1. As an administrator, open **插件市场 → 导入插件 → 链接** in Penguin Desktop, paste
   the following release URL and click **安装**. The host needs network access and npm.
   If you have just installed Node.js for npm, restart Penguin first.

   ```text
   https://github.com/EmaFanClub/EverMemoryArchive/releases/download/v0.2.0/penguinharness-use-ema-0.2.0.tgz
   ```

   On the plugin’s detail page, choose **安装到 Agent** for the default Agent in the default
   project. For an existing installation, apply **更新** there. Restart if prompted.
   Set a default chat model. For autonomous turns, set its input, cached input and output prices.
2. Open **EMA Studio**. The first conversation is with **Ema**, the setup assistant.
   Choose **修改 → 创建伙伴** to open a form at the end of the current chat.
   In a companion’s chat, **修改** edits that companion’s settings. In Ema’s chat,
   pick a companion if you have several. Opening a card does not post a message or switch chats.
   Alternatively, tell Ema *Create a companion named Mira who calls me Rain*. This uses a model.
   Review the proposed fields in the same editor, fill in anything missing, and save it yourself.
3. Pick Mira in **Studio’s sidebar** to talk to her directly. Use **查看** at the top right
   to see her spending, memory archives, activity history, daily routine, World status or training records.
   The amount at the top opens the same spending dialog.
   **显示已留感想** toggles saved reflections locally.
   Select **Ema** in the sidebar or **问 Ema** at the top to switch back. Chats share one
   input box but keep separate drafts in this tab.
   Messages to Ema do not trigger a companion turn, enter her memory or reveal live thoughts.
4. To let Mira live while Room is closed, agree on her daily and monthly allowance and
   authorize autonomous turns.
   QQ and Room are separate installations. Neither is a prerequisite for Studio or autonomous activity.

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
Use **修改 → 调整音色** to choose a **public voice ID** for one companion or restore the default.
This neither synthesizes audio nor sets a global default.
Studio can remove only credentials it created. Maintain external key files or mixed voices
where they were configured.

## Setup with Ema

Ema is the teacher in Studio, not another companion. You can ask Ema to manage any of your
companions. The internal identifier is `teacher` and the skill is `ema-teacher`.

Studio restores recent messages from the current administrator’s linked Penguin session on the
default Agent in the default project. If there is no valid session, sending your first message
creates one. A waiting indicator is not a save confirmation. If Penguin requests approval,
review the action before allowing or declining it. Errors and interruptions appear as status
messages, not as Ema’s replies.

**修改** and **查看** work without asking Ema or calling a model. You can even pause or resume
a managed companion’s autonomous activity directly. **试试这句话** only fills a draft. Sending it to
Ema uses a model; autonomous turns and speech synthesis can incur separate charges.

For *Have Mira call me Rain*, Ema can open a prefilled **资料与称呼** editor in her reply.
Studio resolves Mira locally and requires a unique match. Check the name, edit the proposed
term and save, or cancel. This sets a preference for how Mira addresses you, not her name
or a scripted line. Each reply can propose one edit. You choose any backup file, enter
credentials in the settings form and confirm sensitive changes yourself. A completed proposal
shows its result in the original reply. An old proposal with no bound target cannot be applied.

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

```bash
# From the workspace root, after pnpm install --frozen-lockfile:
pnpm pack:studio  # checks and writes dist/penguinharness-use-ema-<version>.tgz
pnpm --filter @penguinharness/use-ema typecheck
pnpm --filter @penguinharness/use-ema test
```

The release asset is the same tarball that passed the package check. It is not a local ZIP
or a file path for Penguin’s installer. The smoke test exercises
the registered `ema.setup` command, a paused creation, allowance persistence, Studio chat and a
second load with mock registration and text generation. It does **not** test model judgment,
external services or the desktop installer. The archive is not published by this command.

## License

Apache-2.0 © Ema Fan Club

### 修改 → 出场设定

角色底色由创作者说明，修订时间不代表兴趣开始的时间。见[下一页：两个协作者，一个读者](../../docs/IDENTITY.md)，可离线验证不同建议如何交给同一个 Actor。

从「书页与耳机」开始，或自行选取独处、故事、音乐和好奇心。切换三个场景只在本页拼合虚构示例；标题试排和实际的公共书架共用筛选逻辑。这不是一次模型对话、收听记录或训练。未确认的草稿只留在当前页面，切换角色互不影响。

- 选择「核对并应用 → 确认应用」后，设定作为创作者补充参与下一次自然对话和空闲选材。不强制发消息，不改写原始角色、聊天或记忆。对话与去处建议不是设置入口。
- 只从已启用的公开来源中筛选可用候选。偏好按标题、标签、摘要里的词语匹配，不能保证分辨所有内容，更不会自动获得书籍或音频。独处时也可以不打开候选。
- 版本按角色保存在角色目录的 `origin-taste.json`，最多保留 8 版，可核对恢复或停用补充。迁移时请单独保留这个文件；不是知识库或训练产物。
