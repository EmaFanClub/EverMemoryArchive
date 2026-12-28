# @prism-shadow/EverMemoryArchive

处理角色的感知、注意力、会话与记忆，提供世界适配器开发接口、训练工具和命令行。

## 职责与边界

核心把现场变化整理成可供角色判断的观察，按已提交的记录重建会话上下文。平台插件通过世界开发接口（World SDK）接入，由 World 子进程加载。 [查看运行路径](../actor.md)

## 入口与导出

[package.json](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/package.json#L1)

| 导出路径 | 对应源码 | 构建产物 |
| --- | --- | --- |
| `.` | [src/index.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/index.ts#L1) | `./dist/index.js` |
| `./training` | [src/training/index.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/training/index.ts#L1) | `./dist/training/index.js` |
| `./expression` | [src/expression/index.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/expression/index.ts#L1) | `./dist/expression/index.js` |
| `./world-sdk` | [src/world-sdk.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/world-sdk.ts#L1) | `./dist/world-sdk.js` |
| `./prompts` | [src/prompts/index.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/prompts/index.ts#L1) | `./dist/prompts/index.js` |

## 相关接口

[EmaActor](../interfaces/EmaActor.md) · [EmaWorld](../interfaces/EmaWorld.md) · [EmaCtx](../interfaces/EmaCtx.md) · [EmaInput](../interfaces/EmaInput.md) · [EmaInputBatcher](../interfaces/EmaInputBatcher.md) · [EmaRouter](../interfaces/EmaRouter.md) · [Disposable](../interfaces/Disposable.md) · [EmaTtsSynthesizer](../interfaces/EmaTtsSynthesizer.md) · [WorldAccessPort](../interfaces/WorldAccessPort.md) · [SharedWorldHub](../interfaces/SharedWorldHub.md) · [AttentionState](../interfaces/AttentionState.md) · [VisibleChange](../interfaces/VisibleChange.md) · [AttentionEvidence](../interfaces/AttentionEvidence.md) · [AttentionSample](../interfaces/AttentionSample.md) · [AttentionOpportunity](../interfaces/AttentionOpportunity.md) · [ActorPort](../interfaces/ActorPort.md) · [WorldObservation](../interfaces/WorldObservation.md) · [WorldState](../interfaces/WorldState.md) · [ActorSession](../interfaces/ActorSession.md) · [ActorAudience](../interfaces/ActorAudience.md) · [ActorMessage](../interfaces/ActorMessage.md) · [ActorScene](../interfaces/ActorScene.md) · [DialogueItem](../interfaces/DialogueItem.md) · [MemoryReader](../interfaces/MemoryReader.md) · [MicroDream](../interfaces/MicroDream.md) · [ActorFrame](../interfaces/ActorFrame.md) · [ActorBinding](../interfaces/ActorBinding.md) · [LiveConversationTurn](../interfaces/LiveConversationTurn.md) · [MemoryItem](../interfaces/MemoryItem.md) · [SceneMemoryIndexItem](../interfaces/SceneMemoryIndexItem.md) · [EpochMemoryIndexItem](../interfaces/EpochMemoryIndexItem.md) · [CompanionCognitiveState](../interfaces/CompanionCognitiveState.md) · [MicroDreamCoordinatorStatus](../interfaces/MicroDreamCoordinatorStatus.md) · [ActorStoreMeta](../interfaces/ActorStoreMeta.md) · [ActorStoreMessage](../interfaces/ActorStoreMessage.md) · [ActorStoreChat](../interfaces/ActorStoreChat.md)

## 工作区关系

依赖：—

依赖本包的工作区包：[use-ema](use-ema.md) · [ema-world-qqbot](ema-world-qqbot.md) · [ema-world-bilibili](ema-world-bilibili.md) · [ema-world-web](ema-world-web.md) · [ema-real-world](ema-real-world.md)
