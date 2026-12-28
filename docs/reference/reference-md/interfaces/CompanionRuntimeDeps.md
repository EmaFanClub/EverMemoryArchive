# CompanionRuntimeDeps

创建托管服务所需的数据目录、配置、媒体暂存区和可选的角色与世界接口。

[use-ema](../packages/use-ema.md) · [`CompanionRuntimeDeps`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/companion-runtime.ts#L34) · [相关运行路径](../resources.md)

此类型供内部实现使用，包入口没有导出这个名称。

## 源码声明

```ts
export interface CompanionRuntimeDeps {
  actors?: import("./actor-host.js").Actors;
  dataRoot: string;
  emaConfig: EmaGlobalConfig;
  worldClient?: WorldClient;
  mediaScratchpad: EmaMediaScratchpad;
}
```

## 相关契约

[接口索引](index.md)
