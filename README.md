# EMA Studio

在本机 Penguin 的项目中打开 **EMA Studio**，点选已配对、已连接的原机上的伙伴。
选中后才读取对话。输入消息，点「发送」或按 Ctrl / ⌘ + Enter。
工作台显示消息，伙伴的原档和会话执行仍在原机。

- 伙伴同名时，按名字下方的机器别名区分。已暂停的伙伴在工作台中只读。
- 若提示「发送结果未确认」，先点刷新核对记录，再决定是否重发。工作台不会自动补发或改投别处。

## 构建与安装

在仓库根目录使用 Node.js 24 或更高版本：

```sh
npm install --no-package-lock && npm run build
```

将构建好的 [workbenches/ema-studio](workbenches/ema-studio) 整个目录放入 Penguin 目标 Agent 的自定义工作台目录。
若已有同名目录，请保留原目录，不要覆盖。无需重启服务。

只安装工作台不会替换原机运行时，也不会创建本地伙伴。
本地伙伴需要宿主显式授权并提供会话工厂。见[两条对话路径](docs/reference.md)。
