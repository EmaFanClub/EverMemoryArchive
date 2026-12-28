# ActorMessage

角色日志中的一条来信或发言。回想外部来信时，[`worldSpeaker`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/channel.ts#L20) 生成的署名与原话分开，不证明跨世界身份。私聊可提交空回复表示沉默；平台确认的主动发言可以单独入档。

[ema](../packages/ema.md) · [`ActorMessage`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cognition/actor-memory.ts#L20) · [相关运行路径](../memory.md#近期对话的选取)

可从这里导入：[@prism-shadow/EverMemoryArchive](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/index.ts#L1)

相关实现：[`actorHistory`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cognition/actor-memory.ts#L231) · [`committedActorTurns`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cognition/actor-memory.ts#L64) · [`recallMemory`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cognition/actor-memory.ts#L396)

## 源码声明

```ts
export interface ActorMessage {
  /** One-based start of the committed batch. An independent ACK has no pair. */
  actorTurn?: number;
  os?: string;
  role: "user" | "companion";
  speaker: string;
  world?: string;
  channel?: string;
  text: string;
  at: string;
  senderName?: string;
  senderId?: string;
}
```

## 相关契约

本册中引用它的声明：[ActorStoreMessage](ActorStoreMessage.md) · [PersonaChatMessage](PersonaChatMessage.md)

[接口索引](index.md)
