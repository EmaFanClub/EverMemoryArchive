# 维护与校验

**参考手册解释 EMA 现在怎样运行。** 实现和说明在同一次变更中更新。[架构规范](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/specs/ARCHITECTURE.md)规定设计约束，[RFC](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/rfcs/README.md)讨论提案。若实现与设计有差距，说明差异出现的条件和实际影响，不把提案画成已有路径。

## 先讲设计，再查实现

**按读者的目的组织内容，每件事只在一处讲透。** 例如，[世界](world.md#行动与回执)解释谁确认行动结果，[存储](storage.md#世界与适配器)解释记录保存在哪里。其他页面只交代与本节有关的影响，链接到主说明。

收到反馈时，先找出读者容易混淆的职责、状态或权限边界，直接改写相应段落。先正面定义谁负责什么，再用一个可核对的例子说明哪些条件会改变结果。工单、个人对话和临时排错过程留在协作记录里，不在正文末尾追加答疑。

以[主动联系 QQ](world.md#qq-来信与主动联系)为例。**平台回执确认发送，本地日志记录发言。** 同样是日志里没有记录，若平台已确认、随后入档失败，消息就已发出；若请求已交出却没拿到可靠回执，结果仍不明。两种情况都不自动补发。对照 [`privateChannel`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/qq-delivery.mjs#L57) 的两个分支，就能分别核实这两个判断。

## 本地阅读

在仓库根目录使用 Node 24 和工作区已有的 TypeScript。阅读不需要构建插件或加载角色。选用 pnpm 或直接用 Node 即可。

| pnpm | 等价命令 | 结果 |
| --- | --- | --- |
| `pnpm docs:reference` | `node scripts/reference.mjs --serve` | 打开终端打印的预览地址。刷新读取最新源码和文档，Ctrl+C 结束 |
| `pnpm build:reference` | `node scripts/reference.mjs` | 覆盖同一份 `dist/docs/reference/index.html`，无需服务器 |
| `pnpm check:reference` | `node scripts/reference.mjs --check` | 在内存生成并核对索引与链接，不写网页，不调用模型 |

Ctrl K 或 Cmd K 搜索。点击源码链接查看构建时的片段和行号。“本地源码”在预览站中显示已引用文件的全文，离线页则指向仓库本地文件。GitHub 链接需要该提交已推送。页头显示构建时的 Git 版本；带“工作树”表示含有本地变更。

端口被占用时，可用 `node scripts/reference.mjs --serve 7369` 更换端口。改动生成器本身后要重启预览；修改手册、页面样式或被引用的业务源码只需刷新。运行中的预览若遇到断链，顶部会提示当前显示上一次通过校验的版本。修正后刷新恢复；命令行校验和导出仍会明确失败。

## 行链接与变更记录

分享一节，复制二级标题旁的 `#` 链接。指向一句话或用键盘聚焦，点行末的链环，复制**这一行**的链接。触屏上可打开 **Blame**，点时间，再点「复制行链接」。也可以右键复制链接地址，或按住 Ctrl / Cmd 单击，在新标签打开。

行链接只带页名、行号和版本标记。手册按原提交和原行号定位，插行后跟到新位置。找不到时显示原位置，本机预览可从 Git 取回旧手册行，不高亮无关内容。生成行或未提交行用短文本指纹定位，不在地址里附上正文；原文改变且没有提交时，无法恢复旧草稿。

在任一手册或契约页点右上角的 **Blame**，不用离开正文。标题、段落、列表项、表格行和接口签名旁会显示 `3 hours ago` 这样的相对时间。点时间查看该行对应的提交、确切时间、增删行和原始差异；关闭后仍在原处。图可以展开「图示 · 逐行 Blame」。要看空白行、表格分隔线等 Markdown 原文，用「逐行追溯」。

- **最后一次修改不是设计起源。** 手册与图按文件行查 Git；生成的签名按声明行查，索引行则标明引用位置或生成规则。它们说明这一行来自哪里，不证明该提交实现了整项功能。工作树新增行显示「未提交」；浅克隆无法确认的边界标为「历史不足」。
- [参考变更](../#changes)按 Git 实际增删行分列手册与生成器、其余代码（含测试）、全仓。用本轮的基线提交对照当前工作树看整轮净差异，用 HEAD 对照工作树看未提交部分。改名不按整份重写计算。各次提交可能反复改同一行，不能把它们直接相加。

[Penguin 适配层](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/scripts/reference/penguin.mjs#L1) 沿用 Penguin 的 Markdown、符号路由与搜索索引约定。预览站从 `/docs/reference-md/index.md`、`symbol-map.json`、`search-index.json` 提供本仓内容。两边没有共用前端包，也不需要另一个预览站在线。

## 发布静态手册

公开入口是 `https://doc.emachan.top/docs/reference/`。在有完整 Git 历史、已跟踪文件无改动的工作树运行 `node scripts/reference.mjs --static <空目录>`。只将该目录的内容放在站点的 `docs/reference/` 下。命令不上传文件，不需要启动本地预览。

网页沿用同一阅读器、行链接和 Blame，完整源码和手册原文指向对应提交的 GitHub 文件。Penguin 的高亮器和索引格式共用，EMA 自己生成页面和行级历史。程序可从公开入口下的 `reference-md/index.md` 开始，或读同目录的 `symbol-map.json` 和 `search-index.json`。其中的 `/reference/…` 是 Penguin 的逻辑路由；阅读网页用标题旁的链接。

## 内容来源

| 信息 | 真正的来源 |
| --- | --- |
| 启动顺序、业务边界、已知缺口、迁移条件 | `docs/reference/*.md`，随实现人工维护 |
| 栏目、页序与侧栏短名 | [生成器](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/scripts/reference.mjs#L1)的 `navigation` 只登记各栏的根页。顶栏、侧栏、前后翻页和站内搜索路径共用这份目录 |
| 逻辑架构图、进程图与注意力图 | `scripts/reference/` 下的 `map.html`、`process.html`、`attention.html`，分别插在[角色如何感知和行动](index.md#角色如何感知和行动)、[进程关系图](boot.md#进程关系图)、[从感知到行动](attention.md#从感知到行动)三个二级标题下 |
| 包、导出、工作区依赖 | `packages/*/package.json`，只表示声明关系，不包含所有动态导入 |
| 模块、注入、提供、贡献及 HTTP 前缀 | 各插件 `ifaces.json`；修改装饰器后先用该插件的构建命令更新清单 |
| 接口签名与源码位置 | [生成器](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/scripts/reference.mjs#L1) 用 TypeScript 读取声明，不执行被引用的代码 |
| Studio、Hub 与命令 | 对应路由处理器和 CLI 分派代码；动态路径、使用条件与副作用仍需阅读实现 |

逻辑图用职责命名节点，用箭头表示请求、数据或结果的去向。图中若使用 `{{ownChild}}` 这样的符号占位符，所在手册页必须有唯一对应的同名源码链接。链接可以在该页其他小节，不能从别页借用。

## 更新正文与导航

1. **定位主说明。** 改入口、时钟、提交或退出时，核对谁发起、谁提交、失败时谁收尾。替换旧路径还要更新[迁移边界](migration.md)。
2. **登记新页。** 在 `docs/reference/` 新建以一级标题开头的 Markdown 文件。在 [`navigation`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/scripts/reference.mjs#L42) 中选一个栏目，按阅读顺序登记页面 ID 和侧栏短名。ID 是去掉 `.md` 的文件名，`README.md` 对应 `overview`。生成的 `父索引/名称` 详情页自动归入父页，不另登记。
3. **核对跨页链接。** 正文用 `文件名.md#小节锚点`，图中用 `#页面ID:小节锚点`。锚点取二级标题的小写形式，把连续的非字母、非数字字符换成一个连字符，去掉首尾连字符。例如[事件与来信](world.md#事件与来信)。改标题时查找旧锚点，更新所有引用和受影响的 `charts` 映射。
4. **链接证据。** 引用声明时，用反引号包裹符号名作为链接文字，目标指向相对源码文件，例如 [`ActorHost.restore`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/actor-host.ts#L143)。构建时自动定位声明行。引用整份文件则用普通链接文字。新包或新接口还要核对[包与契约索引](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/scripts/reference/catalog.mjs#L1)及[端点索引](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/scripts/reference/endpoints.mjs#L1)中的职责、提供者与消费者。
5. **检查阅读路径。** 在预览中核对栏目、侧栏短名、前后翻页和搜索结果。从相关页面及图中打开链接，确认落在预期段落。提交前运行 `pnpm check:reference`，不提交生成的 HTML。

## 校验范围

`pnpm check:reference` 核对根页登记、详情页归属、声明、绑定、符号和站内锚点。工作区的 `pnpm check` 与 CI 都在插件构建后执行此项。

链接有效不代表结论成立。核对实际行为时，从真实入口追到结果和资源释放点。测试能调用一个回调，并不能证明宿主启用了这条路径。使用可复现的测试数据，不读取用户私有存档来填手册。
