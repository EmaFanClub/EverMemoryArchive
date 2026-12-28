# EmaWorldCompanionDispatchResult

宿主指定接收角色和回复方。接管回复不表示来信已入队，也不表示回复已发出或送达。

[use-ema](../packages/use-ema.md) · [`EmaWorldCompanionDispatchResult`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/world-contract.ts#L70) · [相关运行路径](../world.md)

可从这里导入：[@penguinharness/use-ema](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/index.ts#L1) · [@penguinharness/use-ema/world-contract](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/world-contract.ts#L1)

## 源码声明

```ts
export interface EmaWorldCompanionDispatchResult {
  personaId: string;
  /** Legacy field, empty in managed mode. QQ sends only explicit message.post actions. */
  replyText: string;
  /** The host handles the conversation, not evidence of queueing or actor execution. */
  handledByAgent?: boolean;
  sessionId?: string;
  toolCallsCount?: number;
}
```

## 相关契约

本册中引用它的声明：[EmaWorldFactoryDeps](EmaWorldFactoryDeps.md) · [HostCalls](HostCalls.md) · [CompanionRuntime](CompanionRuntime.md)

[接口索引](index.md)
