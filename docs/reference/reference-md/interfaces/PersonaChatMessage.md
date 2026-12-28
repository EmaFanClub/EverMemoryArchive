# PersonaChatMessage

宿主使用的带编号消息。delivery 是旧气泡的回放语气，worldReceipt 是世界动作回执。外部发言逐条取得平台发送确认后，正文才入档。

[use-ema](../packages/use-ema.md) · [`PersonaChatMessage`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/chat-session.ts#L70) · [相关运行路径](../actor.md#提交与回执)

可从这里导入：[@penguinharness/use-ema](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/index.ts#L1) · [@penguinharness/use-ema/module](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/module.ts#L1)

相关实现：[`appendWorldPosts`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/chat-session.ts#L168) · [`prepareWorldDelivery`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/chat-session.ts#L181)

## 源码声明

```ts
export interface PersonaChatMessage extends ActorMessage {
  id: string;
  action?: string;
  delivery?: import("./delivery.js").Delivery;
  worldReceipt?: import("@prism-shadow/EverMemoryArchive").ActionReceipt & { label?: string };
}
```

## 相关契约

声明中引用：[ActorMessage](ActorMessage.md)

本册中引用它的声明：[PersonaChatSession](PersonaChatSession.md)

[接口索引](index.md)
