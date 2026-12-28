# SceneMemoryIndexItem

后台把一段交谈整理成场景，保存摘要、关键事实和可选的原文位置。

[ema](../packages/ema.md) · [`SceneMemoryIndexItem`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cognition/types.ts#L212) · [相关运行路径](../memory.md#后台整理与回忆索引)

可从这里导入：[@prism-shadow/EverMemoryArchive](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/index.ts#L1)

相关实现：[`EmaMicroDreamEngine.runMicroDreamD0`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/dreaming/micro-dream.ts#L163)

## 源码声明

```ts
export interface SceneMemoryIndexItem {
  sceneId: string;
  order: number;
  chapter: string;
  title: string;
  setting: string;
  /** Concise first-person episodic summary from the companion's perspective */
  summary: string;
  /** Companion's latent inner feelings (<OS> trajectory) during this scene */
  innerOSArc: string;
  /** Key relational facts, lore, or promises to remember in future scenes */
  keyFacts: string[];
  /** Optional reflection score (0-100) measuring reconstructibility */
  reflectionScore?: number;
  /** Optional logical pointer to the persistent cold archive record (RFC-0006) */
  archiveRef?: string;
  /** Optional trusted origin scope (e.g. `qqbot:c2c:<id>`, `qqbot:group:<id>`) for cross-scope privacy isolation */
  scope?: string;
  /** Optional parent Level-1 epoch ID once rolled up into MemoryIndex_{1,y} (RFC-0006) */
  rolledUpIntoEpochId?: string;
}
```

## 相关契约

本册中引用它的声明：[CompanionCognitiveState](CompanionCognitiveState.md)

[接口索引](index.md)
