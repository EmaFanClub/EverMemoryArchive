# MemoryItem

场景档案中的一轮记录。在线整理和训练共用这个结构，判断私有表达是否可信还要看来源。

[ema](../packages/ema.md) · [`MemoryItem`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cognition/types.ts#L162) · [相关运行路径](../memory.md#后台整理与回忆索引)

可从这里导入：[@prism-shadow/EverMemoryArchive](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/index.ts#L1)

相关实现：[`liveItem`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cognition/turn-evidence.ts#L82) · [`observedOS`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cognition/turn-evidence.ts#L103)

## 源码声明

```ts
export interface MemoryItem {
  turnId: string;
  sceneId: string;
  turnIndexInScene: number;
  inputText: string;
  /** Missing on legacy rows: their OS cannot be verified. */
  origin?: "live" | "training" | "counterfactual";
  speech?: SpeechSource;
  /** Adjacent live input from the same sender and channel, not proof of a reaction. */
  sameSourceAsPrevious?: true;
  /** Student's predicted or live latent OS_t */
  predictedOS: string;
  /** Teacher-verified or hindsight-calibrated latent OS_t^* stored in memory */
  committedOS: string;
  /** Student's predicted or live Action_t */
  predictedAction: string;
  /** Teacher-forced GT Action_t^* (or committed live Action_t / a_t^dream) */
  gtActionText: string;
  /** Whether predictedOS is logically & psychologically consistent with target Action */
  osConsistent: boolean | null;
  /** Teacher score (0-100) for OS consistency & depth */
  osScore: number | null;
  /** Final audited Action score (0-100) combining objective style checks and Teacher score */
  actionScore: number | null;
  /** Raw LLM Teacher Action score (0-100) prior to deterministic style audit */
  teacherActionScore?: number;
  /** Deterministic objective style score (0-100) */
  objectiveScore?: number;
  /** Objective flags detected by deterministic evaluator */
  objectiveFlags?: string[];
  /** Objective per-turn measurements */
  objectiveMetrics?: ObjectiveTurnMetrics;
  /** Unscored for raw observations; action alone when no OS was observed. */
  combinedScore: number | null;
  /** Brief diagnostic from Teacher explaining gaps or praising accuracy */
  diagnostic: string;
}
```

## 相关契约

[接口索引](index.md)
