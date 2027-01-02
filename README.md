# EMA Studio

在 Penguin 中打开 **EMA Studio**，从左栏选择伙伴。她在哪台机器生活，就由那台机器接收消息、延续会话和保存经历。打开工作台只取名单，选中后才读对话。

- 同名伙伴会显示机器名。暂停中的伙伴只读。
- 点「发送」或按 Ctrl / ⌘ + Enter。若发送结果未确认，请先刷新记录；Studio 不会自动重发或改投。
- 本机和已配对的原机使用同一个 EMA 接口。只装工作台不能让旧服务变成新版。

## 构建

使用 Node.js 24 或更高版本，在仓库根目录执行：

```sh
npm install --no-package-lock && npm run build
```

原机通过 Penguin 装载本目录的插件，并在对应项目启用。工作台可随插件提供，也可把构建后的 [ema-studio](workbenches/ema-studio) 安装为本机自定义工作台。角色只在原机登记一次。见[运行与接入](docs/reference.md)。
