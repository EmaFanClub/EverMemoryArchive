# World 间的访问请求与授权

**状态：本地实现。** 决策归宿主，数据源归提供者，使用归发起方。[WorldHub](../packages/ema-world/src/world-hub.ts) 默认给每个适配器注入专有的 [EmaCtx.access](../packages/ema-world/src/interfaces.ts)。[HD0 世界插件](reference/world.md#hd0-与-room)启动时不挂载访问端口，配对房间首次请求环境时才挂载。安装、注册、导入素材和对话都不会自动授权。

## 用户怎么用

- 在「EMA 工坊 → 世界 → 访问权限」审批，数据源由用户在「Penguin 设置 → 插件」中配置。启用了 `real-world` 的配对房间通过 UseEma 向同一个 WorldHub 发起申请。Room 不能配置来源或批准申请。
- 一次申请按「发起世界 → 提供世界 → 操作」拆成多行，每行显示用途和期限。可以分别拒绝、允许 15 分钟、1 小时或本次运行。明确标为可持久的低风险只读项还能选择「始终允许」，或把有效的临时授权升级。HD0 的时间与天气均支持；室外温湿度不支持。写入、发送与设备控制不支持。
- **只有「始终允许」在同一个来源和安装身份下跨重启生效。** 撤销后不能恢复旧授权，需先允许重新申请再审批。换城市只影响相关室外授权，换时区只影响时间；手动调整读数不算换源。卸载后也可撤销未连接世界的长期授权。旧版 HD0 本机授权不自动转存。
- 房间地址末尾加 `#debug`，按 O → 家里 → 现实世界 → 窗景预览。时间滑条、时分输入、四个时段与六种天气可以组合，结束预览回到最新投影。调试不需要插件或权限，页面刷新、离开调试模式会清除预览。预览只改变声光表现与帘布开合，退出预览后恢复原有开度策略，不进入实际读数、活动、模拟室温、作息或权限库。

## 接入方式

在 [UseEmaPlugin.worlds](../plugins/use-ema/src/world-contract.ts) 的操作表声明独立的 scope、显示名、种类和可选的持久资格；这与原有 capabilities 的 UI / 路由含义分开。提供者启动时注册处理器；消费者只能请求自身的权限。下面两段分别位于不同 World 的 start 上下文。可以先启动消费者，只要提供方已注册元数据。

```ts
// 音乐 World；歌曲名称和切歌不是同一项权限
const registration = ctx.access!.provide([
  { scope: "track", label: "曲名", kind: "read", persistent: true },
  { scope: "skip", label: "切歌", kind: "control" },
], {
  source: () => player.sourceRevision(), // 未配置时为 null，不是实时曲名
  read: () => ({ track: player.title() }),
  async perform(scope, input, check) {
    if (scope !== "skip") throw Error("unsupported");
    await player.ready();
    check(); // 等待之后、提交副作用之前
    return player.next();
  },
});
// 来源变化：registration.changed()；卸载：registration.dispose()
```

```ts
// 阅读 World；按需申请，不重复弹窗
ctx.access?.request("music", ["track"], "在阅读页展示正在播放的曲名");
const title = (await ctx.access?.read("music", ["track"]))?.data.track;
```

## 生命周期和信任边界

- [WorldAccess](../packages/ema-world/src/world-access.ts) 管理 pending / granted / denied / expired / revoked。拒绝和撤销可持久项时保留阻断记录；限时和会话许可仅驻内存。相同申请去重，旧弹窗不能批准新来源。端口只提供 request、status、read、perform、provide；不传管理 URL 或审批方法。
- 读取前后复核同一端口、注册、来源、期限与授权，过滤未批准的顶层 scope。控制操作在提交前必须调用 check。撤销阻止新读取及旧异步结果，不能追回已经展示的内容或撤回已提交的操作；消费方负责丢弃旧缓存。
- [SQLite](../packages/ema-world/src/access-store.ts) 仅保存长期决定、绑定摘要和决策事件，不保存读数、凭据、城市或用途正文。World 在 `world.dataDir/access/grants.sqlite` 按个人实例和项目分区。持久绑定包括发起与提供安装标识、操作定义、来源版本。没有可信安装标识或分区时只提供临时选项。不要提交数据库。
- [配对入口](../plugins/ema-world-room/src/launcher.ts) 从本机配对路径、角色和已验证的启动文件摘要确定 HD0 的安装标识。[UseEma](../packages/ema-world/src/world-client.ts) 在 Room 就绪后绑定读取和申请；[World](../packages/ema/src/world/world-main.ts) 首次使用时挂载 `hd0`，房间断连即注销。页面不能指定提供者、申请者或用途。
- [工坊](../plugins/ema-studio/studio/world-access.ts)经 Penguin 用户认证，同源请求带 `x-ema-workbench: world-access`。[服务](../plugins/use-ema/src/routes/world.ts)按申请编号接收 PUT，JSON 只传 `state`（`granted`、`denied`、`revoked`），仅授权可附 `duration`。拒绝、撤销或到期后用无正文 DELETE 允许重新申请。成功后另用 GET 刷新，读取失败不重交决定。
- 这套审批只面向可信个人实例，不提供多租户隔离或同进程插件沙箱。访问端口不拦截已有的第三方登录、HTTP 路由或直连调用；提供者必须显式接入，不能另开绕过审批的数据接口。

## 验证与后续

- [通用权限测试](../packages/ema-world/tests/world-access.spec.ts)：音乐、阅读、控制与读取隔离、换源、会话、拒绝、撤销、跨实例/项目与异步复核。
- [现实插件测试](../plugins/ema-world-real/tests/reality.spec.ts)、[工坊路由测试](../plugins/use-ema/tests/world-access.spec.ts)、[窗景测试](../plugins/ema-world-room/runtime/tests/window-preview.test.mjs)。
- 后续逐项迁移存量 World 的跨世界操作。多人宿主需要从已验证的登录上下文解析具体所有者并分区，不能直接复用个人实例的默认项目策略。

关联：[RFC-0001 World 与 Actor](../rfcs/RFC-0001-ema-worlds-and-actors.zh.md) · [RFC-0008 工作区边界](../rfcs/RFC-0008-ema-data-and-config.zh.md)
