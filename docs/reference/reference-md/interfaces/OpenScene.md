# OpenScene

打开居住场景，返回初始状态和用于发送请求、关闭场景的方法。

[use-ema](../packages/use-ema.md) · [`OpenScene`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/world-client.ts#L12) · [相关运行路径](../world.md)

此类型供内部实现使用，包入口没有导出这个名称。

## 源码声明

```ts
export type OpenScene = (
  home: string, saved: object | undefined, onFrame: (frame: object) => void, offline: () => void,
) => Promise<{
  frame: object;
  send(input: object): Promise<{ value?: unknown; frame?: object }>;
  close(): Promise<void>;
}>;
```

## 相关契约

[接口索引](index.md)
