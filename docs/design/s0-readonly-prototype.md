# EMA S0 只读共同生活原型

## 定位与边界

`/s0-prototype` 是 **non-production / non-authority** 的可交互产品原型。它只消费源码内确定性 stub，不调用 API，不读取或写入正式角色、世界、记忆、配置、通知或渠道，不产生站内持久消息或任何站外发送。刷新页面即清除全部交互状态；聊天“发送”只追加至 React reducer 的会话内数组。

可直接访问：`/s0-prototype?scenario=default&view=home`。`scenario` 支持 `default`、`empty`、`stale`、`unknown`、`failed`；`view` 支持 `home`、`chat`、`world`、`room`、`moments`、`settings`。

## S0 任务映射

| S0 任务 / 验收 | 原型位置 |
|---|---|
| 首页是自然重逢，不是观察面板 | 回家：一句想说的话、共同开放环、生活线索和参与入口 |
| 聊天为主产品 | 聊天：会话内事实分享、低压力可跳过提问、倾听/轻松交流偏好、IME-safe composer |
| 轻世界与房间提供事实证据 | 世界 / 房间：粗粒度 Presence、授权物品与活动、像素房间及无障碍替代文本 |
| Life Moment 是意义书签 | Life Moment：共同选择的后果与一次支持偏好，不呈现活动流水账 |
| 区分事实、想法、Proposal 和降级状态 | 全旅程统一标签；`stale` / `unknown` / `failed` 情境不猜测角色行为 |
| 用户是共同生活者 | 回复、从场景聊起、共同选择结果；无控制面板式数值、轨迹或好感度 |
| Open-loop 退出权 | 回家：跳过、纠正、请忘记、结束话题 |
| 主动 consent onboarding | 主动设置：按承诺、生活、想法、回访、问候分类选择；所有类别初始为“未选择 · 关闭”，只有逐类显式 opt-in 才会开启 |
| 频率、quiet hours、snooze / unsubscribe | 每类安静/适中，安静时段，暂停一天/一周/直到回来，一步全部关闭 |
| 两步内暂停或关闭 | 设置页直接选暂停或点击全部关闭；无需确认弹窗 |
| 空候选为 0 | `?scenario=empty` 明示候选 0、通知 0；failed 也不会生成候选 |
| 禁止 authority write / 外发 | 无 fetch、Server Action、transport 或 API route；reducer 单元测试覆盖会话局部状态 |

## 真实性与安全呈现

- 绿色“已发生事实”仅描述 stub 中已提交事件；蓝色“角色想法”不升级为事实；黄色“未来 Proposal”明确尚未发生。
- `unknown` 表示没有足够授权信息，不暗示离线或风险；`stale` 明示快照年龄；`failed` 将技术故障与角色忘记分开并提供重试。
- 用户沉默、跳过或关闭不会触发责备、关系下降或追问升级。
- 普通 UI 不展示 mood、亲密度、provider attempt、token、retry 或其他技术指标。

## 测试范围

`src/features/s0-prototype/model.spec.ts` 对 URL 情境解析、初始 0 consent / 0 enabled / 0 candidate / 0 notification、未选择时不产生主动互动、逐类显式 opt-in、空候选计数、开放环跳过/纠正/遗忘/关闭、暂停/全部退订和会话内聊天 reducer 进行可执行验证。
