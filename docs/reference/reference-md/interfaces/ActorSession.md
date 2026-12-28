# ActorSession

宿主按游标补入新消息和迟到的回执，记住本句柄已经取回的原文位置。句柄失效不改变角色的逻辑会话。

[ema](../packages/ema.md) · [`ActorSession`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cognition/actor-session.ts#L7) · [相关运行路径](../actor.md#游标与传输)

可从这里导入：[@prism-shadow/EverMemoryArchive](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/index.ts#L1)

相关实现：[`runActorSession`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cognition/actor-session.ts#L58)

## 源码声明

```ts
export interface ActorSession {
  /** Stable for the lifetime of this log. Only an explicit reset starts another. */
  id: string;
  /** Existing history is still readable, but must not be archived a second time. */
  start: number;
  handle?: string;
  transport: "penguin" | "host";
  binding: string;
  seen: number;
  /** Receipts that arrived during inference, before this turn was appended. */
  late?: [number, number];
  episodes?: string;
  /** Positions already brought back for this handle, not copies of the text. */
  recalled?: readonly number[];
}
```

## 相关契约

本册中引用它的声明：[ActorStoreMeta](ActorStoreMeta.md)

[接口索引](index.md)
