# HostCalls

World 子进程回调宿主，报告现场变化、递交来信或核对回复条件。

[use-ema](../packages/use-ema.md) · [`HostCalls`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/world-ipc.ts#L42) · [相关运行路径](../boot.md)

此类型供内部实现使用，包入口没有导出这个名称。

## 源码声明

```ts
export interface HostCalls {
  physical(id: number, frame: object | null): void;
  dispatch(input: EmaWorldCompanionDispatchRequest): EmaWorldCompanionDispatchResult | null;
  media(input: EmaWorldMediaEnrichRequest): { updatedInPlace: boolean } | null;
  observe(id: string, ref: number, notice: ContextNotice): boolean;
  drop(ref: number, superseded: boolean): void;
  available(id: string, channel: string): boolean;
  prepare(id: string, channel: string, passive: boolean, via?: "phone" | "computer"): number;
  valid(ref: number): boolean;
  finish(ref: number, posted: boolean): void;
}
```

## 相关契约

声明中引用：[EmaWorldCompanionDispatchRequest](EmaWorldCompanionDispatchRequest.md) · [EmaWorldCompanionDispatchResult](EmaWorldCompanionDispatchResult.md) · [EmaWorldMediaEnrichRequest](EmaWorldMediaEnrichRequest.md)

[接口索引](index.md)
