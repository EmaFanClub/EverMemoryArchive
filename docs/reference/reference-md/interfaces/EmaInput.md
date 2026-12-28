# EmaInput

一次输入的来源、说话人、时间和消息编号。收到输入不表示角色已处理或已将它入档。

[ema](../packages/ema.md) · [`EmaInput`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/interfaces.ts#L77) · [相关运行路径](../world.md)

可从这里导入：[@prism-shadow/EverMemoryArchive](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/index.ts#L1) · [@prism-shadow/EverMemoryArchive/world-sdk](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/world-sdk.ts#L1)

## 源码声明

```ts
export interface EmaInput {
  /** Unique message/event ID within the world */
  readonly id: Id;
  /** World identifier, e.g. "qqbot", "telegram", "channel" */
  readonly world: string;
  /** Specific part identifier within the world, e.g. "group:openid", "c2c:openid" */
  readonly partId: string;
  /** Sender metadata */
  readonly sender: EmaSender;
  /** Inbound text content */
  readonly content: string;
  /** Millisecond timestamp */
  readonly timestamp: number;
  /** Optional referenced/quoted message ID */
  readonly replyTo?: Id;
  /** Optional structured media attachments */
  readonly attachments?: ReadonlyArray<EmaAttachment>;
  /** Optional raw platform metadata */
  readonly metadata?: Record<string, unknown>;
}
```

## 相关契约

本册中引用它的声明：[EmaInputBatcher](EmaInputBatcher.md) · [WorldCalls](WorldCalls.md)

[接口索引](index.md)
