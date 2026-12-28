# EmaWorldMediaEnrichRequest

按原消息编号补交迟到的附件和摘要。

[use-ema](../packages/use-ema.md) · [`EmaWorldMediaEnrichRequest`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/world-contract.ts#L81) · [相关运行路径](../world.md)

可从这里导入：[@penguinharness/use-ema/world-contract](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/world-contract.ts#L1)

## 源码声明

```ts
export interface EmaWorldMediaEnrichRequest {
  worldId: string;
  channelId: string;
  messageId: string;
  summary: string;
  attachment: EmaAttachment;
  senderId?: string;
  senderName?: string;
  timestamp?: number;
  preferredPersonaId?: string;
}
```

## 相关契约

本册中引用它的声明：[EmaWorldFactoryDeps](EmaWorldFactoryDeps.md) · [HostCalls](HostCalls.md) · [CompanionRuntime](CompanionRuntime.md)

[接口索引](index.md)
