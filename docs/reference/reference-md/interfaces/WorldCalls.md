# WorldCalls

宿主调用 World 子进程，启动适配器、转交请求或操作现场。

[use-ema](../packages/use-ema.md) · [`WorldCalls`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/world-ipc.ts#L25) · [相关运行路径](../boot.md)

此类型供内部实现使用，包入口没有导出这个名称。

## 源码声明

```ts
export interface WorldCalls {
  boot(options: WorldBoot): {
    id: string; setup: boolean; binding: boolean; enrich: boolean; upgrade: boolean;
  }[];
  request(input: WireRequest): WireResponse;
  pull(id: number): Uint8Array | undefined;
  cancel(id: number): void;
  scene(id: number, command: object): { frame?: object; value?: unknown };
  inspect(id: string): SetupFacts | undefined;
  bind(id: string, personaId: string | null): void;
  enrich(id: string, batch: readonly EmaInput[]): { batch: EmaInput[]; links: [object, number][] };
  reality(installation: string, fields?: readonly string[]): AccessFrame;
  leaveRoom(): void;
  listAccess: WorldAccess["list"];
  decide: WorldAccess["decide"];
}
```

## 相关契约

声明中引用：[EmaInput](EmaInput.md)

[接口索引](index.md)
