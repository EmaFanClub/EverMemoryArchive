# EMA · 现实世界 / ema-world-real

这是可选的只读插件，不是每个世界的内置权限。没有插件、来源或授权时，世界必须能继续模拟。不需要硬件，不会读设备定位、猜测 IP 所在地、跟进对话或切换任何真实电器。

## 使用

- Penguin：在运行 EMA 的受信任个人实例中启用 `@penguinharness/ema-world-real`，打开「现实世界」工坊。开发时从仓库根目录运行 `pnpm --filter @penguinharness/ema-world-real... run build`。
- 从 v0.2.1 升级：替换旧包 `@penguinharness/ema-real-world`，不要同时启用两个 `real`。保留原工坊名 `ema-real-world` 和 Room 配对；[城市查询接口](src/admin.ts)位于 `/api/plugins/@penguinharness/ema-world-real`。安装指纹改变后须重新授权。
- 在 Penguin「设置 → 插件 → EMA · 现实世界」设置时区和室外来源，保存后重启服务。时区留空跟随服务器，室外来源默认关闭。选择手动可离线填写天气、气温和相对湿度；选择城市天气须填写城市名、中心纬度和经度。可在「现实世界」工坊主动查询并自行选取，查询不会自动保存。配置城市不会给任何 World 授权。更换时区、城市或来源会撤销受影响的已有授权，手动读数变化不会撤销。
- [配对的 HD0](../ema-world-room/README.md) 启用 `real-world` 后，从工坊打开房间，按 O → 家里 → 现实世界，勾选需要的项并请求访问。Room 只通过 UseEma 转交申请和读取结果，使用 World 子进程里的同一份适配器，不开管理端口。
- 在「EMA 工坊 → 世界 → 访问权限」按世界、用途和项目审批。可以拒绝、允许 15 分钟、1 小时或本次运行，也可随时撤销。拒绝、撤销后由用户允许重新申请；已到期的请求可重新发起。时间和天气还可选择「始终允许，直到我撤销」，跨本机同源重启保留，温湿度只能限时或本次允许。撤销不回溯已经展示的内容或模拟结果。

| 权限      | World 可得到的字段                            |
| --------- | --------------------------------------------- |
| `time`    | 所选时区的 YYYY-MM-DD、HH:mm；不含时区名      |
| `weather` | 晴、多云、雾、雨、雪或雷雨；注明手动或模型    |
| `outdoor` | 室外温度（°C）与相对湿度（%）；注明手动或模型 |

没有室内传感器。室内温湿度仍为模拟值，不能当作传感器实测。城市名、坐标和管理操作不经过 World 端口。授权的是环境数据，有些组合可能间接反映所在地。

## 接入一个 World

由宿主为每个已挂载访问端口的 World 注入独立的 `ctx.access`，只在需要时申请。见[跨 World 接口和宿主边界](../../docs/WORLD-ACCESS.md)。

```ts
ctx.access?.request("real", ["time"], "按当地时间调整窗外光照");
const frame = await ctx.access?.read("real", ["time"]);
const clock = frame?.data.time;
```

未安装、无有效许可或数据缺失时继续模拟。长期决定只保存在 `world.dataDir/access/grants.sqlite`，不保存读数、用途正文或城市名。不读取、迁移或删除旧版 HD0 的本地设置和许可。宿主面向单个可信所有者，不是多租户或恶意插件沙箱。房间调试可用 #debug 下的窗景预览，不需要授权或改动真实设置。

## 配置和来源

设置只保存到 Penguin 服务端的插件设置。旧配置文件不会被读取、迁移或删除，需自行填写。设置不写入角色记忆、项目资源、授权历史或聊天室。在线模式下，点击查询会把输入的城市名发给 [Open-Meteo Geocoding](https://open-meteo.com/en/docs/geocoding-api)。真正读取授权项时，以保留两位小数的城市中心坐标向 [Open-Meteo](https://open-meteo.com/en/docs) 请求对应的气象模型字段。按请求组合缓存 15 分钟，失败退避 60 秒，异常、缺失或过期时不提供读数。免费接口用于非商业用途，请参见[服务条款](https://open-meteo.com/en/terms)。
