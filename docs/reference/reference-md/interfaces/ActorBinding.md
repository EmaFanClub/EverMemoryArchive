# ActorBinding

核对角色、项目和安装授权后取得的本地绑定。它决定可读的生活经历，不由来信指定。

[ema](../packages/ema.md) · [`ActorBinding`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cognition/actor-turn.ts#L22) · [相关运行路径](../actor.md#换了现场如何接续)

可从这里导入：[@prism-shadow/EverMemoryArchive](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/index.ts#L1)

相关实现：[`actorBinding`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cognition/actor-turn.ts#L50)

## 源码声明

```ts
export interface ActorBinding {
  directory: string;
  persona: string;
  space: string;
  key: string;
  source: string;
  project: string;
  privateDir: string;
}
```

## 相关契约

[接口索引](index.md)
