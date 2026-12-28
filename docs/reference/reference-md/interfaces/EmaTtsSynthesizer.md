# EmaTtsSynthesizer

查询语音服务状态，或把文字合成为语音。

[ema](../packages/ema.md) · [`EmaTtsSynthesizer`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/senses/types.ts#L118) · [相关运行路径](../world.md)

可从这里导入：[@prism-shadow/EverMemoryArchive](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/index.ts#L1) · [@prism-shadow/EverMemoryArchive/world-sdk](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/world-sdk.ts#L1)

## 源码声明

```ts
export interface EmaTtsSynthesizer {
  readonly provider: string;
  readonly isConfigured: boolean;
  getPublicStatus(): EmaTtsPublicStatus;
  synthesize(req: EmaTtsSynthesizeRequest): Promise<EmaTtsSynthesizeResult>;
}
```

## 相关契约

本册中引用它的声明：[EmaWorldFactoryDeps](EmaWorldFactoryDeps.md)

[接口索引](index.md)
