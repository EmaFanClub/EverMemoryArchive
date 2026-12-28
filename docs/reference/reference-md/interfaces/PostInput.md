# PostInput

向本轮可达的对象发言。正文按段提交，工坊和 Room 私聊合成一句台词，QQ 回复逐条发送。

[use-ema](../packages/use-ema.md) · [`PostInput`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/actor-actions.ts#L7) · [相关运行路径](../actor.md#任务与回复)

此类型供内部实现使用，包入口没有导出这个名称。

## 源码声明

```ts
export type PostInput = { to: string; messages: string[] };
```

## 相关契约

[接口索引](index.md)
