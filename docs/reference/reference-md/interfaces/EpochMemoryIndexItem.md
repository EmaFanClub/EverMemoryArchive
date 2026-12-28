# EpochMemoryIndexItem

压缩索引时把多个场景归入一个时期，保存时期摘要和来源场景编号。

[ema](../packages/ema.md) · [`EpochMemoryIndexItem`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cognition/types.ts#L239) · [相关运行路径](../memory.md#后台整理与回忆索引)

可从这里导入：[@prism-shadow/EverMemoryArchive](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/index.ts#L1)

相关实现：[`EmaMicroDreamEngine.runCompressionDreamD1`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/dreaming/micro-dream.ts#L297)

## 源码声明

```ts
export interface EpochMemoryIndexItem {
  epochId: string;
  order: number;
  title: string;
  timeSpan: string;
  /** IDs of the Level-0 SceneMemoryIndexItems folded into this epoch digest */
  sourceSceneIds: string[];
  /** First-person macro-summary across the constituent scenes */
  summary: string;
  /** Relational and emotional evolution arc across the epoch */
  emotionalEvolutionArc: string;
  /** Deduplicated, long-term anchor facts retained from the constituent scenes */
  consolidatedKeyFacts: string[];
  /** Optional reconstructibility score (0-100) */
  reflectionScore?: number;
}
```

## 相关契约

本册中引用它的声明：[CompanionCognitiveState](CompanionCognitiveState.md)

[接口索引](index.md)
