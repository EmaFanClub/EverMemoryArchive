# EmaWorldCompanionDispatchRequest

适配器交给宿主的来信，包含来源频道、说话人、内容和可选的接收角色。

[use-ema](../packages/use-ema.md) · [`EmaWorldCompanionDispatchRequest`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/world-contract.ts#L56) · [相关运行路径](../world.md)

可从这里导入：[@penguinharness/use-ema](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/index.ts#L1) · [@penguinharness/use-ema/world-contract](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/world-contract.ts#L1)

## 源码声明

```ts
export interface EmaWorldCompanionDispatchRequest {
  worldId: string;
  channelId: string;
  senderName: string;
  content: string;
  senderId?: string;
  messageId?: string;
  timestamp?: number;
  attachments?: ReadonlyArray<EmaAttachment>;
  metadata?: Record<string, unknown>;
  preferredPersonaId?: string;
}
```

## 相关契约

本册中引用它的声明：[EmaWorldFactoryDeps](EmaWorldFactoryDeps.md) · [HostCalls](HostCalls.md) · [CompanionRuntime](CompanionRuntime.md)

[接口索引](index.md)
