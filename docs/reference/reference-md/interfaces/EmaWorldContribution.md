# EmaWorldContribution

世界插件声明的标识、能力、配置项及可申请的跨世界操作。

[use-ema](../packages/use-ema.md) · [`EmaWorldContribution`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/world-contract.ts#L30) · [相关运行路径](../world.md)

可从这里导入：[@penguinharness/use-ema](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/index.ts#L1) · [@penguinharness/use-ema/world-contract](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/world-contract.ts#L1)

## 源码声明

```ts
export interface EmaWorldContribution {
  /** World identifier & route segment under `/world/<worldId>` (e.g. `"qqbot"`, `"telegram"`). */
  worldId: string;
  /** Human-readable display name shown in Studio Step 4 and CLI. */
  displayName: string;
  /** Short description of the platform connector. */
  description?: string;
  /** Optional npm package name contributing this world. */
  packageName?: string;
  /** Inter-world operations. Declaring an operation never grants it. */
  operations?: AccessOperation[];
  /** Optional capability flags for UI & routing. */
  capabilities?: {
    c2c?: boolean;
    groupMention?: boolean;
    media?: boolean;
    voice?: boolean;
    recall?: boolean;
    webhook?: boolean;
    websocket?: boolean;
  };
  /** Optional declarative config fields for Studio Step 4 dynamic rendering. */
  configFields?: EmaWorldConfigField[];
}
```

## 相关契约

本册中引用它的声明：[EmaWorldPluginRegistry](EmaWorldPluginRegistry.md) · [EmaWorldPluginRegistrySlots](EmaWorldPluginRegistrySlots.md)

[接口索引](index.md)
