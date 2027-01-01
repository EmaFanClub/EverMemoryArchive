# Actor Session

**一个角色只有一个前台会话，一次处理一轮。** 怜正在读书，QQ 群友问「读到哪一页了？」她看见书翻到第 314 页，也可能想起昨晚私聊里那句「等我回来一起读」。她可以只答页码，不说出约定。换听众不另建会话，也不转让权限。

## 任务与回复

| 谁发起 | 怎么进入前台 |
| --- | --- |
| 工坊与 Room 私聊 | [直接排队](../../plugins/use-ema/src/studio-chat.ts#L114)，不等下一次观察。获准后按[私聊权限](../../plugins/use-ema/src/studio-chat.ts#L178)处理 |
| 外部来信与延迟提醒 | [已接入的世界](world.md#事件与来信)把消息交给收件箱。宿主核对角色、世界和频道，[按批处理来信](../../plugins/use-ema/src/services/world-dispatch.ts#L114)。提醒到期也走这里，不冒充新的来信 |
| 自主观察 | 没人说话时，[读到页末](../../plugins/ema-world-room-hd0/resident/service.mjs#L126)也可能让[原有闹钟提前](attention.md#从感知到行动)。到点[再判断](../../packages/ema-cognition/src/attention.ts#L16)是否[发起观察](../../plugins/use-ema/src/services/actor-host.ts#L150)。不会每帧唤醒，也不自动翻页 |

宿主先取得[这个角色的回合锁](../../plugins/use-ema/src/services/chat-session.ts#L31)，再读会话快照，直到收尾才释放。[重置聊天](../../plugins/use-ema/src/module.ts#L542)也排这条队；设备回执可穿插写入。

三个入口都调用 [`runActorSession`](../../packages/ema-actor/src/session.ts)，不另排队。Actor 把[来信或观察、当前现场、可想起的旧事和获准的动作](../../packages/ema-actor/src/session.ts#L26)一起交给模型，只在本轮开放工具，最后提交进度。

**页码来自感知，约定来自以往的交谈。** [HD0](../../plugins/ema-world-room-hd0/resident/continuity.mjs#L78) 在她读书且书源有效时提供书名和页码。[感知](../../packages/ema-cognition/src/context-perception.ts#L21)核实现场后，[宿主](../../plugins/use-ema/src/services/actor-context.ts#L297)直接带入当前页，不用从历史猜。约定可能还在模型会话里，也可能由[这轮接入的记忆](../../packages/ema-actor/src/session.ts#L14)补入。没有住处，仍能感知时间和已接入的世界。

怜可以回答、请求翻页、留下[私语](memory.md#角色的私有表达)，也可以什么都不做。只有选择发言，对方才可能收到她的话；模型的普通终稿不会自动发出。

- **发言**用 [`post({to, messages})`](#http:角色的对外发言)。`to` 只指向[本轮获准的对象](../../packages/ema-action/src/index.ts#L53)。
- **行动**用 [`act({here})`](#http:现场行动与回忆) 了解可用世界，给出 `world` 查询动作，或直接指定 `action` 和 `args`。[世界](world.md#行动与回执)决定接受还是拒绝；`started` 只表示开始。
- **回忆**用 [`recall({from, query})`](#http:现场行动与回忆)。有[记忆来源](../../packages/ema-action/src/index.ts#L44)才能查找经历。没有发言对象时，角色仍可[行动或回想](../../plugins/use-ema/tests/actor-mcp-session.spec.ts#L117)。

## 提交与回执

**平台确认发言、回合成功提交、后台整理经历是三件事。** 假如 QQ 已确认「第 314 页」，第二句回执丢失，随后模型断流。来信和「第 314 页」已经入档。不能把第二句记成她说过的话，也不能断言群友没收到。

1. **原频道确认一条，保存一条。** [`recordWorldPost`](../../plugins/use-ema/src/services/chat-session.ts) 用原世界、频道和消息编号防重。已确认的第一句和来信[一起写入](../../plugins/use-ema/src/services/world-dispatch.ts#L96)，同一次 `post` 的后续气泡逐条保存，不等模型结束。[工具输出](../../plugins/use-ema/tests/actor-observation.spec.ts#L1664)和 `queued` 都不能替代平台回执。
2. **整轮成功才提交进度。** 外部世界没有确认发言时，[只补记来信](../../plugins/use-ema/src/services/world-dispatch.ts#L132)。工坊与 Room 私聊则[成对提交来信和回复](../../plugins/use-ema/src/studio-chat.ts#L197)，有编号时连同[完成标记](../../packages/ema-transcript/src/store.ts#L218)一起写。空回复表示正常沉默，断流不算沉默。
3. **从原始对话整理经历（D0）。** 这代会话若还没有起点，首次随平台回执写入前台记录时就[保存会话 ID 和本轮开始时的日志位置](../../packages/ema-transcript/src/store.ts#L248)。默认记忆下次[整理](memory.md#后台整理与回忆索引)也能从这里续读，不漏首批已确认的原话，不重抄此前的旧档。此时只确定起点，不推进已见进度，也不留下失败任务的模型句柄。

观察可以只推进会话，不新增对话。[当面发言和动作](perception.md#回应与呈现)分别等现场确认呈现。主动联系的设备草稿在提交后重新核验，[独立回执](../../plugins/use-ema/src/services/chat-session.ts#L199)只记录实际发言，不开新任务、不建立整理起点，也不替前台推进进度。

## 换了现场如何接续

**逻辑 ID 标记这代角色会话，句柄指向当前模型会话。** 换频道可以沿用句柄；换模型、换记忆实现或授权变动可能要换句柄，不重置角色的对话记录。[宿主复核实例与安装授权](../../plugins/use-ema/src/services/actor-context.ts#L195)，[谁在场](perception.md#现场与见证)、能接触什么以本轮为准。住处离线时，已获准的经历仍可回想，旧房间记录不能证明她正在做什么。

默认记忆和本地检索沿用句柄时只补未送到前台的对话、回执和新想起的原话；换句柄时可从[近期记录](memory.md#近期对话的选取)补入文字。显式选择 [`noMemory`](memory.md#替换角色记忆) 仍能接续同一模型会话，已写消息也保留；遇到一次性图片或真正换柄，不从日志或旧档自动重建上轮文字。

**能想起，不等于能转述。** [对外发言前](../../packages/ema-action/src/index.ts#L78)逐段和拼接检查本轮带入的私话、已查回的原话及[复用句柄曾听过的私聊](../../packages/ema-cognition/src/evidence.ts#L247)。即使不加记忆，也要核对旧私话；核对不会把它重新交给模型。见[文字比对的限制](memory.md#近期对话的选取)。

## 前台回合的状态机

| 阶段 | 谁做什么 |
| --- | --- |
| 排队 | [角色库与登记身份](../../plugins/use-ema/src/services/chat-session.ts#L19)决定排哪条队。等待模型时不占用[会话库的写锁](storage.md#会话与锁)，不同角色可以并行 |
| 准备 | 宿主核验安装和现场。核对 Penguin 会话时可并行[选取原话](memory.md#微做梦)。Actor 按[实际接通的句柄](../../packages/ema-actor/src/session.ts#L23)取记忆，重建会话也保留本轮感知 |
| 发出前 | 再验权限；有工具时，[只挂到这个句柄](../../plugins/use-ema/src/services/actor-actions.ts#L57)。观察要复核时效并预留预算。若将复用旧句柄，[先从存档取下](../../packages/ema-actor/src/session.ts#L82)，免得下一轮接上未提交的内容 |
| 接单与执行 | Penguin 接受任务才[消费本批观察](attention.md#提交与消费)。宿主[核验当前工具、完整参数和调用编号](../../plugins/use-ema/src/services/actor-actions.ts#L100)，同一调用只受理一次。世界可拒绝动作；工具成功也不保证整轮成功 |
| 收尾 | 任务结束、失败或取消都[撤下工具并等在途调用](../../packages/ema-actor/src/session.ts#L37)。成功时取本轮应写的记录，复核授权、角色、Agent、重置代次与日志位置，才由 [`ActorStore.update`](../../packages/ema-transcript/src/store.ts) 保存进度和可续句柄。成功返回时[已经提交](../../packages/ema-actor/src/session.ts#L49) |

## 游标与传输

[宿主内部快照](#interfaces/PersonaChatSession)中的 [`ActorSession`](../../packages/ema-actor/src/session.ts) 记录接续所需的信息。[工坊聊天接口](../../plugins/use-ema/src/services/chat-session.ts#L159)只返回显示字段和消息，不返回会话游标。

| 字段 | 含义 |
| --- | --- |
| `id`、`start` | [本代会话和整理起点](../../packages/ema-actor/src/session.ts#L68)。未提前写入时，随第一次成功提交保存 |
| `handle`、`transport`、`binding` | [核对绑定](../../packages/ema-actor/src/session.ts#L63)后最多复用一个句柄。项目、角色实例、Agent、重置代次、身份、模型、工具定义、记忆实现、连接方式和安装授权都参与判断 |
| `seen`、`late` | 同一绑定下，[进度](../../packages/ema-actor/src/session.ts#L114)只推进到实际送入或本轮写入的最后一条之后，中间未送入的记录另记为缺口。二者都不表示听众已读 |
| `episodes`、`recalled`、`privateFrom` | 当前句柄收到的经历摘要、补入的旧话位置和首次私聊起点。[换句柄不沿用这些标记](../../packages/ema-actor/tests/actor-session.spec.ts#L48) |

默认前台以[已有句柄](../../plugins/use-ema/src/services/actor-context.ts#L318)续接 Penguin Server 会话。[SSE 事件流](../../packages/ema-penguin/src/llm-client.ts#L601)由 `@prismshadow/amsp` 的 [`readSse`](../../packages/ema-penguin/src/llm-client.ts#L611) 分帧，确认空闲后[通过 HTTP 提交任务](../../packages/ema-penguin/src/llm-client.ts#L639)。空闲本身不代表任务完成。显式接入 [`SessionHost`](../../plugins/use-ema/src/services/actor-context.ts) 时以 `host.run` 成功为接单、`completed` 为完成。

[复盘](../../packages/ema-penguin/src/llm-client.ts#L273)和[压缩估算](../../packages/ema-training/src/dreamer.ts#L610)才读 trace，前台不逐轮扫描。[记忆选位](../../plugins/use-ema/src/services/memory-reader.ts#L170)单独调用 `streamProjectModel`，不占角色句柄。[提示缓存命中量](../../packages/ema-penguin/src/llm-client.ts#L795)按复用的输入 token 计，不能凭命中判断会话身份。

工坊私聊默认「跟随角色」，依次看[角色与全局设置](../../plugins/use-ema/src/services/model-catalog.ts#L28)、[当前项目默认模型](../../plugins/use-ema/src/services/model-catalog.ts#L41)和目录推荐。为伙伴[另存的模型选择](../../plugins/use-ema/tests/chat-archive.spec.ts#L299)有效时优先；选回「跟随角色」并保存即可清除。

## 回执与重置交错

来信和第一句回复写到第 9、10 条，设备确认写到第 11 条，第二句回复写到第 12 条，另一条设备确认写到第 13 条。**日志已有 13 条，前台进度只到第 12 条。** 此时 `seen = 12`，第 11 条在 `late` 里。[`unseen`](../../packages/ema-cognition/src/evidence.ts) 下次仍把第 11、13 条列为候选。

[重置聊天](../../plugins/use-ema/src/services/chat-session.ts#L208)时，新的 `resetId` 使旧游标失效，旧设备回执不能跨代写入，旧编号也不能重开同一轮。重置不清空全部历史归档。

## 中断与恢复

**恢复模型会话不重发消息，也不重做动作。**

- **发出前失败。** 预检未通过，原句柄保留。只有 Penguin [明确报告旧会话不存在](../../packages/ema-penguin/src/llm-client.ts#L487)（404）才自动新建，按实际句柄从同一批材料准备输入；忙碌或临时网络故障不另开会话。
- **已经尝试提交。** 接单不明、断流或写库失败，不恢复已取下的句柄。
- **隔离一次性输入。** [一次性材料](../../plugins/use-ema/src/services/actor-context.ts#L300)如原图、私有取景、含本地路径或转写的附件，既不使用旧句柄，也不保存本次句柄。这不表示服务端历史已删除。
- **外部来信。** [交给世界前](../../plugins/use-ema/src/services/world-dispatch.ts#L80)停用自动重试。只有发言和动作都未交出或都在执行前被明确拒绝，来信才可重新排队。已生效或结果不明的操作[不自动重放](storage.md#世界与适配器)。
- **私聊断线。** [按项目、角色、来源和编号核对](storage.md#私聊回执与重试)。有完成记录就取原答复，只有认领记录不自动重做。去掉首尾空白后正文不同会[报冲突](../../plugins/use-ema/src/services/turn-receipts.ts#L39)，只改附件不重新看图。无编号请求不保证防重。

工坊「核对并重试上条」[沿用原编号](../../plugins/ema-studio/studio/chat.ts#L56)，直接再发会开启新一轮。[Room](../../packages/ema-world/src/turn-delivery.ts) 已收到点头动作但查不到答复时，不补发来信，也不把缺失的台词当作沉默。
