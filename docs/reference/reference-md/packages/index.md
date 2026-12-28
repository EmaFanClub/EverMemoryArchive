# 工作区包

包是工作区中有独立 `package.json` 的代码或素材目录。按职责找到包后，打开目录名可查导出入口、插件模块和依赖。

## 包与职责

| 目录 | 类别 | 职责 |
| --- | --- | --- |
| [use-ema](use-ema.md) | 接入 | 在 Penguin 中运行 EMA 工坊和角色，管理世界服务（World）与房间界面（Room）两个子进程。 |
| [ema-world-room](ema-world-room.md) | 入口 | 核对本机配对信息，为工作台打开对应角色的房间（Room）。 |
| [ema-world-qqbot](ema-world-qqbot.md) | 世界 | 接收 QQ 私聊和群消息，按频道发送或撤回消息。 |
| [ema-world-bilibili](ema-world-bilibili.md) | 世界 | 读取 B 站频道和视频，按请求分析画面、声音或提交平台操作。 |
| [ema-world-web](ema-world-web.md) | 世界 | 接收 Web 聊天室的消息、触碰和设备数据，提供历史查询与事件订阅。 |
| [ema-real-world](ema-real-world.md) | 世界 | 按授权向其他世界提供当地时间、天气和室外温湿度。 |
| [ema-persona-aoi-rei](ema-persona-aoi-rei.md) | 角色卡 | 向工坊提供苍星怜的角色卡和素材。 |
| [ema-persona-sakana](ema-persona-sakana.md) | 角色卡 | 向工坊提供大肥鱼（Sakana）的角色卡和素材。 |
| [ema](ema.md) | 核心 | 处理角色的感知、注意力、会话与记忆，提供世界适配器开发接口、训练工具和命令行。 |

## 如何读依赖

依赖来自包清单，包含开发依赖。宿主还通过贡献槽接收插件扩展。例如，QQ 插件依赖核心包 ema，同时向 use-ema 登记适配器。use-ema 无须把 QQ 插件列为依赖。 [贡献槽](../slots/index.md)
