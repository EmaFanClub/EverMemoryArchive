# HD0 · 无界面住处

`@penguinharness/ema-world-room-hd0` 是一种可选的住处 World；[ema-world-room](../ema-world-room/README.md#live-rooms-on-penguin-desktop) 是来访端。关掉窗口，住处仍推进阅读和已开始的动作。即使不装这两个插件，伙伴也能感知时间、接收其他世界的消息并按授权行动。

**使用这间住处。** 在运行 `use-ema` 的原机只启用「EMA 世界 · HD0 住处」这一种住处，再重载。没有或同时启用多个合格住处时，宿主不替伙伴选房。时钟、会话和记忆跟着伙伴走，物理进度按住处分别保存。旧配对仍只通往原来的 `hd0`。

**在本机看场景。** 旧配对直接「回家」，不用找 ZIP。只想预览，在「EMA 房间」选「从本机导入」（或「换房间」），打开已授权的 `.ema-room`、原始 ZIP 或 `.unitypackage`。已经解开就选「打开 HD0 文件夹」，指向 `Assets/HashidaWorks/HD0` 本身。[读取器](src/acquire.ts)在内存中打开原件，不重打包、不上传。预览不会连到怜的实况。

**没有原件时**才选「从作者处获取 HD0」。插件只含代码，不附带素材，也不代下载。登录[橋田製作所的 BOOTH 页面](https://booth.pm/ja/items/8963569)，确认条款后自行下载，再回到 Room 导入。

| 目录 | 入口与职责 |
| --- | --- |
| `src/` | [插件入口](src/index.ts)通过 `UseEmaPlugin.worlds` 登记 `hd0`；`/acquire` 供 Room 读取本机原件。 |
| `runtime/` | [World 子进程](../use-ema/src/world-main.ts)调用 `createWorld`，把 [HD0World](runtime/world.mjs) 挂到 WorldHub。[Scene](runtime/scene.mjs) 持有物理现场，执行命令并返回结果。 |
| `resident/` | [住户端](resident/service.mjs)扩展 [ActorLoop](../../packages/ema-actor/src/runtime/actor/service.mjs)，把现场接到同一角色前台，随角色进度提交这间房的检查点。 |
| `tests/` | [物件规则](tests/resident.spec.ts)与[运行时检查](tests/memory-receipts.check.mjs)。 |

见 [HD0 与 Room](../../docs/reference/world.md#hd0-与-room)、[进程关系](../../docs/reference/boot.md#进程关系图)及[离线验证](../../packages/ema/runtime/README.md#开发与验证)。
