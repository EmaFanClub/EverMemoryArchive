# 维护与校验

把实现说明和改变它的代码放进同一次 Git 变更。这里说明“现在怎样运行”；[架构规范](../../specs/ARCHITECTURE.md) 和 [RFC](../../rfcs/README.md) 负责约束和设计提案。不要把准备实施的结构画成已经存在的路径。

## 本地阅读

在仓库根目录使用 Node 24 和工作区已有的 TypeScript。阅读不需要构建插件或加载角色。选用 pnpm 或直接用 Node 即可。

| pnpm | 等价命令 | 结果 |
| --- | --- | --- |
| `pnpm docs:reference` | `node scripts/reference.mjs --serve` | 只在 `http://127.0.0.1:7368/docs/reference` 提供预览。刷新读取最新源码和文档，Ctrl+C 结束 |
| `pnpm build:reference` | `node scripts/reference.mjs` | 覆盖同一份 `dist/docs/reference/index.html`，无需服务器 |
| `pnpm check:reference` | `node scripts/reference.mjs --check` | 在内存生成并核对索引与链接，不写网页，不调用模型 |

Ctrl K 或 Cmd K 搜索。点击源码链接查看构建时的片段和行号。“本地源码”在预览站中显示已引用文件的全文，离线页则指向仓库本地文件。GitHub 链接需要该提交已推送。页头显示构建时的 Git 版本；带“工作树”表示含有本地变更。

端口被占用时，可用 `node scripts/reference.mjs --serve 7369` 更换端口。改动生成器本身后要重启预览；修改手册、页面样式或被引用的业务源码只需刷新。

## 哪些内容从哪里来

| 信息 | 真正的来源 |
| --- | --- |
| 启动顺序、业务边界、已知缺口、迁移条件 | `docs/reference/*.md`，随实现人工维护 |
| 运行地图、进程图与注意力图 | `scripts/reference/` 下的 `map.html`、`process.html`、`attention.html`。图中符号复用[启动页](boot.md)和[注意力页](attention.md)的源码链接。变更进程边界或感知路径时核对箭头和所有者 |
| 包、导出、工作区依赖 | `packages/*/package.json`，只表示声明关系，不包含所有动态导入 |
| 模块、注入、提供、贡献及 HTTP 前缀 | 各插件 `ifaces.json`；修改装饰器后先用该插件的构建命令更新清单 |
| 接口签名与源码位置 | [生成器](../../scripts/reference.mjs) 用 TypeScript 读取声明，不执行被引用的代码 |
| Studio、Hub 与命令 | 对应路由处理器和 CLI 分派代码；动态路径、使用条件与副作用仍需阅读实现 |

## 修改时怎么做

1. 改入口、时钟、提交或退出时，同步更新相关主题。新增一条路径时写清谁调用、提交什么，以及失败时谁收尾。替换旧路径还要更新 [迁移边界](migration.md)。
2. 在 Markdown 中引用声明时，使用反引号包裹符号名作为链接文字，目标指向相对源码文件。例如 [`ActorHost.restore`](../../packages/use-ema/src/services/actor-host.ts)。用普通链接文字引用整份文件。行号由构建时的声明计算，不要手填。
3. 新包或新接口应核对职责、提供者与消费者。[目录定义](../../scripts/reference/catalog.mjs) 维护包边界和选入的运行时契约；[端点索引](../../scripts/reference/endpoints.mjs) 维护动态分派与委托处理器的解释。
4. 提交前运行 `pnpm check:reference`。工作区的 `pnpm check` 与 CI 都在插件构建后执行此项，核对声明、绑定、符号和站内锚点。HTML 不纳入版本控制。

## 校验不能证明什么

链接存在不保证描述仍正确。注册不代表启用，返回句柄不代表完成，测试主动调用某个回调不代表真实宿主会调用它。核对实际行为时从入口沿调用链追到结果和释放点，不读取用户私有存档来填参考手册。
