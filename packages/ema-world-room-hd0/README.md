# HD0 · 无界面住处

`ema-world-room-hd0` 是房间的常驻端，沿用世界标识 `hd0`，随宿主和 World 装配，不是独立插件，也不另起进程。来访插件 [ema-world-room](../ema-world-room/README.md#live-rooms-on-penguin-desktop) 可以单独展示示例场景，配对后显示这间房的实况。

| 目录 | 入口与职责 |
| --- | --- |
| `runtime/` | [World 子进程](../use-ema/src/world-main.ts)把 [HD0World](runtime/world.mjs) 挂到 WorldHub。[Scene](runtime/scene.mjs) 持有物理现场，执行命令、推进时间并返回结果。 |
| `resident/` | [ActorHost](../use-ema/src/services/actor-host.ts) 在 Penguin 宿主调用 [startActor](resident/managed.mjs)。[住户端](resident/service.mjs)连接角色前台和现场，安排观察，持有写锁并提交检查点。 |
| `src/` | [动作定义](src/hd0-actions.ts)、[物件规则](src/resident.ts)、[实况投影](src/hd0-view.ts)和[原页互动](src/room-actor.ts)。 |
| `tests/` | [物件规则](tests/resident.spec.ts)与[运行时检查](tests/memory-receipts.check.mjs)。 |

见 [HD0 与 Room](../../docs/reference/world.md#hd0-与-room)、[进程关系](../../docs/reference/boot.md#进程关系图)及[离线验证](../ema/runtime/README.md#开发与验证)。
