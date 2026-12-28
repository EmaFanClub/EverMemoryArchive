# MicroDreamCoordinatorStatus

本次运行的整理与压缩状态。Teacher 的记忆查询只返回部分统计和最近结果，不返回对话原文。

[ema](../packages/ema.md) · [`MicroDreamCoordinatorStatus`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/dreaming/micro-dream-coordinator.ts#L23) · [相关运行路径](../memory.md#回忆的验证)

可从这里导入：[@prism-shadow/EverMemoryArchive](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/index.ts#L1)

相关实现：[`EmaMicroDreamCoordinator.getStatus`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/dreaming/micro-dream-coordinator.ts#L232)

## 源码声明

```ts
export interface MicroDreamCoordinatorStatus {
  agentId: string;
  routeSessionId: string | null;
  running: boolean;
  pendingD0: boolean;
  indexBytes: number;
  maxIndexBytes: number;
  targetIndexBytes: number;
  activeL0Count: number;
  l1Count: number;
  archiveSceneCount: number;
  stateRevision: number;
  syncedRevision: number;
  agentsSyncPending: boolean;
  d0Runs: number;
  d1Runs: number;
  selectorId: string;
  teacherId: string;
  lastD0: {
    at: string;
    status: MicroDreamD0Result["status"];
    archivedTurnsCount: number;
    indexBytesAfter: number;
    d1Triggered: boolean;
  } | null;
  lastD1: {
    at: string;
    bytesBefore: number;
    bytesAfter: number;
    attemptsRun: number;
    accepted: boolean;
    rejectReason?: string;
    bestForgottenCount: number;
    bestAvgScore: number;
  } | null;
}
```

## 相关契约

[接口索引](index.md)
