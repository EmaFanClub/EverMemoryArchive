# PenguinConfig

Penguin 向插件提供数据根目录、监听地址和实际端口。宿主据此为角色配置本机 MCP 入口。

[use-ema](../packages/use-ema.md) · [`PenguinConfig`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/index.ts#L60) · [相关运行路径](../boot.md)

可从这里导入：[@penguinharness/use-ema](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/index.ts#L1)

## 依赖注入

提供者：Penguin 宿主。使用方：[UseEmaPlugin](../modules/UseEmaPlugin.md)。

## 源码声明

```ts
@Interface()
export abstract class PenguinConfig {
  abstract root: string;
  abstract host: string;
  abstract port: number;
}
```

## 相关契约

[接口索引](index.md)
