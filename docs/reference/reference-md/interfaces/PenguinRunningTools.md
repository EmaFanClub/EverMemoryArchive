# PenguinRunningTools

按会话查询正在执行的工具调用和本轮事件。宿主核对主任务的调用编号、工具名和完整参数。

[use-ema](../packages/use-ema.md) · [`PenguinRunningTools`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/index.ts#L67) · [相关运行路径](../boot.md)

可从这里导入：[@penguinharness/use-ema](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/index.ts#L1)

## 依赖注入

提供者：Penguin 宿主。使用方：[UseEmaPlugin](../modules/UseEmaPlugin.md)。

## 源码声明

```ts
@Interface()
export abstract class PenguinRunningTools {
  abstract listToolCalls(sessionId: string): { toolCallId: string; name: string }[];
  abstract liveRun(sessionId: string): { records: unknown[]; omitted: number } | null;
}
```

## 相关契约

[接口索引](index.md)
