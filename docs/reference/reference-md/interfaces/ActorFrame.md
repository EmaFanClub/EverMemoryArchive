# ActorFrame

宿主在本地汇集的对话、场景和生活经历。前台按本轮预算选取材料。

[ema](../packages/ema.md) · [`ActorFrame`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cognition/actor-turn.ts#L33) · [相关运行路径](../actor.md#换了现场如何接续)

可从这里导入：[@prism-shadow/EverMemoryArchive](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/index.ts#L1)

相关实现：[`actorFrame`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cognition/actor-turn.ts#L66) · [`actorProjection`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cognition/actor-turn.ts#L97)

## 源码声明

```ts
export interface ActorFrame {
  actor: string; space?: string;
  scenes: ActorScene[];
  dialogue: DialogueItem[];
  experience: Episode[];
  shared?: SharedRecall[];
  /** Never serialize this carrier: actor/source and evidence IDs stay local. */
  recorded?: ReturnType<typeof readEpisodeFeed>;
  current?: { at: number; place: string; activity: string; book?: string; page?: number };
}
```

## 相关契约

声明中引用：[ActorScene](ActorScene.md) · [DialogueItem](DialogueItem.md)

[接口索引](index.md)
