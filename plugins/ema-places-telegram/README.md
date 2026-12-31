# Telegram 私聊荐读

`@prism-shadow/ema-places-telegram` 为本机的 `ema` 增加 `places telegram`。它不是 Penguin 服务或聊天 World，也没有独立的可执行文件。只看书架来源用内建的 `ema places list`，不需要这个插件。

1. 运行 `ema places --help`，确认列出了 `ema places telegram`。从源码使用时，先在仓根运行 `pnpm build`，以下命令里的 `ema` 可换成 `node packages/ema/dist/cli/bin.js`。
2. 在[已有角色的活动设置](../../docs/PLACES.md#对接)启用 `public_shelf`。`place_guides` 中添加 `world="telegram"`，将 `channel_id`、`sender_id` 都填为获准私聊者的同一正整数 ID 字符串。
3. 使用不接 webhook、没有其他轮询客户端的专用 Bot。只在接收进程的环境中提供 `EMA_PLACES_TELEGRAM_BOT_TOKEN`，不要写入命令、配置或聊天。将下列 `example` 换成角色 ID；两条命令都可加 `--config PATH`。

```sh
ema places telegram --persona example --once
ema places list --persona example
```

`--once` 只轮询一次，请在启动后发送推荐。去掉它可持续接收，按 Ctrl+C 停止。接收器忽略旧消息、群聊、转发、回复和机器人消息；只输出处理条数，不向 Telegram 回复，也不把对话交给模型。
