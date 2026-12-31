# HD0 · 无界面住处

`@penguinharness/ema-world-room-hd0` 是常驻的 Penguin 世界插件；[ema-world-room](../ema-world-room/README.md#live-rooms-on-penguin-desktop) 是来访端。关掉窗口，住处仍会推进阅读和已开始的动作。

**让伙伴继续住。** 从插件市场安装本版 `use-ema` 时，Penguin 会按宿主能力解析住处插件依赖。使用旧版宿主或手动侧载时，请在运行 `use-ema` 的原机确认同版「EMA 世界 · HD0 住处」已安装并启用。升级沿用 `hd0` 和原存档，无需重新下载已有素材。

**在本机看场景。** 旧配对直接「回家」，不用找 ZIP。只想预览，在「EMA 房间」选「从本机导入」（或「换房间」），打开已授权的 `.ema-room`、原始 ZIP 或 `.unitypackage`。已经解开就选「打开 HD0 文件夹」，指向 `Assets/HashidaWorks/HD0` 本身。[读取器](src/acquire.ts)在内存中打开原件，不重打包、不上传。预览不会连到怜的实况。

**没有原件时**才选「从作者处获取 HD0」。插件只含代码，不附带素材，也不代下载。登录[橋田製作所的 BOOTH 页面](https://booth.pm/ja/items/8963569)，确认条款后自行下载，再回到 Room 导入。

| 目录 | 入口与职责 |
| --- | --- |
| `src/` | [插件入口](src/index.ts)通过 `UseEmaPlugin.worlds` 登记 `hd0`；`/acquire` 供 Room 读取本机原件。 |
| `runtime/` | [World 子进程](../use-ema/src/world-main.ts)调用 `createWorld`，把 [HD0World](runtime/world.mjs) 挂到 WorldHub。[Scene](runtime/scene.mjs) 持有物理现场，执行命令并返回结果。 |
| `resident/` | [ActorHost](../use-ema/src/services/actor-host.ts) 在 Penguin 宿主调用 [startActor](resident/managed.mjs)。[住户端](resident/service.mjs)连接角色前台和现场，安排观察，持有写锁并提交检查点。 |
| `tests/` | [物件规则](tests/resident.spec.ts)与[运行时检查](tests/memory-receipts.check.mjs)。 |

见 [HD0 与 Room](../../docs/reference/world.md#hd0-与-room)、[进程关系](../../docs/reference/boot.md#进程关系图)及[离线验证](../ema/runtime/README.md#开发与验证)。
