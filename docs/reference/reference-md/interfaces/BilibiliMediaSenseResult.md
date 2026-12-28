# BilibiliMediaSenseResult

B 站视听请求的结果，含处理方式、成功状态和可用的观察内容。

[ema-world-bilibili](../packages/ema-world-bilibili.md) · [`BilibiliMediaSenseResult`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-bilibili/src/media-sense.ts#L58) · [相关运行路径](../world.md)

可从这里导入：[@penguinharness/ema-world-bilibili](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-bilibili/src/index.ts#L1)

## 源码声明

```ts
export interface BilibiliMediaSenseResult {
  success: boolean;
  authenticated: boolean;
  modality: EmaMediaModality;
  bvid: string;
  url: string;
  cached?: boolean;
  provider?: string;
  model?: string;
  audioSeconds?: number;
  frameCount?: number;
  promptTokens?: number;
  responseTokens?: number;
  costUsd?: number;
  metadata?: BilibiliVideoMetadata;
  observation?: string;
  honestyHint: string;
  message: string;
  captchaRequired?: boolean;
}
```

## 相关契约

[接口索引](index.md)
